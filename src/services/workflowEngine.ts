import {
  collection,
  doc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AgentConfig,
  ClassificationResult,
  DepartmentRule,
  DraftReplyResult,
  EmailRecord,
  WebhookConfig,
  WorkflowRule,
  WorkflowStepRecord,
  WorkspaceSettings,
} from '../types';
import {
  createGmailDraft,
  ensureDriveFolderStructure,
  fetchGmailMessages,
  ParsedGmailMessage,
  uploadRecordToDrive,
} from './googleWorkspace';

export function makeSafeDocId(prefix: string, raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return `${prefix}_${clean || Date.now()}`;
}

export async function appendAuditLog(params: {
  workspaceId: string;
  actionType: string;
  actorType: 'user' | 'agent' | 'system';
  actorName: string;
  targetId?: string;
  summary: string;
  reason?: string;
  status: 'success' | 'blocked' | 'failed';
}) {
  const colPath = `workspaces/${params.workspaceId}/auditLogs`;
  try {
    const logRef = doc(collection(db, 'workspaces', params.workspaceId, 'auditLogs'));
    await setDoc(logRef, {
      logId: logRef.id,
      workspaceId: params.workspaceId,
      actionType: params.actionType.slice(0, 80),
      actorType: params.actorType,
      actorName: params.actorName.slice(0, 120),
      ...(params.targetId ? { targetId: params.targetId.slice(0, 128) } : {}),
      summary: params.summary.slice(0, 400),
      ...(params.reason ? { reason: params.reason.slice(0, 400) } : {}),
      status: params.status,
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, colPath);
  }
}

export async function createDeduplicatedNotification(params: {
  workspaceId: string;
  dedupKey: string;
  title: string;
  message: string;
  severity: 'critical' | 'high' | 'info' | 'error';
  emailDocId?: string;
  targetDepartment?: string;
  existingDedupKeys: Set<string>;
}) {
  if (params.existingDedupKeys.has(params.dedupKey)) {
    return;
  }
  const notifId = makeSafeDocId('notif', params.dedupKey).slice(0, 120);
  const path = `workspaces/${params.workspaceId}/notifications/${notifId}`;
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'notifications', notifId), {
      notifId,
      workspaceId: params.workspaceId,
      title: params.title.slice(0, 160),
      message: params.message.slice(0, 500),
      severity: params.severity,
      ...(params.emailDocId ? { emailDocId: params.emailDocId } : {}),
      ...(params.targetDepartment ? { targetDepartment: params.targetDepartment } : {}),
      read: false,
      dedupKey: params.dedupKey.slice(0, 160),
      createdAt: serverTimestamp(),
    });
    params.existingDedupKeys.add(params.dedupKey);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function fireMatchingWebhooks(params: {
  workspaceId: string;
  event: WebhookConfig['triggerEvent'];
  webhooks: WebhookConfig[];
  payload: Record<string, unknown>;
}) {
  const activeHooks = params.webhooks.filter(
    (w) => w.enabled && w.triggerEvent === params.event
  );
  for (const hook of activeHooks) {
    try {
      const resp = await fetch('/api/webhooks/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: hook.endpointUrl,
          event: params.event,
          payload: params.payload,
        }),
      });
      const result = await resp.json();
      await updateDoc(doc(db, 'workspaces', params.workspaceId, 'webhooks', hook.webhookId), {
        lastExecutionAt: new Date().toISOString(),
        lastStatus: result.ok ? 'success' : 'failed',
        lastError: result.ok ? '' : (result.error || `HTTP ${result.status}`).slice(0, 400),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Webhook call failed';
      await updateDoc(doc(db, 'workspaces', params.workspaceId, 'webhooks', hook.webhookId), {
        lastExecutionAt: new Date().toISOString(),
        lastStatus: 'failed',
        lastError: msg.slice(0, 400),
        updatedAt: serverTimestamp(),
      });
    }
  }
}

function matchWorkflows(
  email: ParsedGmailMessage,
  classification: ClassificationResult,
  workflows: WorkflowRule[]
): WorkflowRule[] {
  const hay = `${email.subject} ${email.bodyText}`.toLowerCase();
  const matched: WorkflowRule[] = [];

  for (const wf of workflows) {
    if (!wf.enabled) continue;
    const val = (wf.conditionValue || '').toLowerCase().trim();
    let triggerOk = true;
    if (wf.trigger === 'critical_detected') {
      triggerOk = classification.priority === 'CRITICAL';
    } else if (wf.trigger === 'invoice_detected') {
      triggerOk = hay.includes('invoice') || hay.includes('payment') || hay.includes('billing');
    } else if (wf.trigger === 'reply_needed') {
      triggerOk = classification.needsReply;
    }

    if (!triggerOk) continue;

    let condOk = true;
    if (wf.conditionField === 'subject_or_body' && val) {
      condOk = hay.includes(val);
    } else if (wf.conditionField === 'sender' && val) {
      condOk = email.senderEmail.toLowerCase().includes(val);
    } else if (wf.conditionField === 'priority' && val) {
      condOk = classification.priority.toLowerCase() === val;
    }

    if (condOk) matched.push(wf);
  }

  return matched;
}

export interface SyncRunSummary {
  fetchedCount: number;
  newProcessedCount: number;
  skippedDuplicates: number;
  criticalCount: number;
  driveSyncedCount: number;
  driveFailedCount: number;
  errors: string[];
}

export async function runInboxSyncPipeline(params: {
  accessToken: string;
  ownerUid: string;
  workspace: WorkspaceSettings;
  existingEmails: EmailRecord[];
  departments: DepartmentRule[];
  workflows: WorkflowRule[];
  webhooks: WebhookConfig[];
  agents: AgentConfig[];
  existingNotifDedupKeys: Set<string>;
  onProgress?: (statusText: string) => void;
}): Promise<SyncRunSummary> {
  const {
    accessToken,
    ownerUid,
    workspace,
    existingEmails,
    departments,
    workflows,
    webhooks,
    agents,
    existingNotifDedupKeys,
    onProgress,
  } = params;

  const summary: SyncRunSummary = {
    fetchedCount: 0,
    newProcessedCount: 0,
    skippedDuplicates: 0,
    criticalCount: 0,
    driveSyncedCount: 0,
    driveFailedCount: 0,
    errors: [],
  };

  const knownMessageIds = new Set(existingEmails.map((e) => e.gmailMessageId));
  const priorityAgent = agents.find((a) => a.agentKey === 'priority_agent');
  const responseAgent = agents.find((a) => a.agentKey === 'response_agent');
  const journalAgent = agents.find((a) => a.agentKey === 'journal_agent');

  onProgress?.('Inbox Scout: Scanning Gmail shared mailbox...');
  const messages = await fetchGmailMessages(accessToken, workspace.companyEmail, 10);
  summary.fetchedCount = messages.length;

  let driveFolders = null as Awaited<ReturnType<typeof ensureDriveFolderStructure>> | null;
  if (workspace.driveSyncEnabled !== false) {
    try {
      onProgress?.('Journal Agent: Verifying Google Drive folder hierarchy...');
      driveFolders = await ensureDriveFolderStructure(accessToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive temporarily unavailable';
      summary.errors.push(`Drive setup deferred: ${msg}`);
    }
  }

  for (const msg of messages) {
    // Step 1: Deduplication
    if (knownMessageIds.has(msg.gmailMessageId)) {
      summary.skippedDuplicates++;
      continue;
    }

    const steps: WorkflowStepRecord[] = [];
    const nowIso = () => new Date().toISOString();
    const emailDocId = makeSafeDocId('em', msg.gmailMessageId);

    steps.push({
      step: '1. Receive & Deduplicate',
      status: 'completed',
      timestamp: nowIso(),
      detail: `Captured ${msg.direction} Gmail ID ${msg.gmailMessageId}`,
    });
    steps.push({
      step: '2. Read & Sanitize',
      status: 'completed',
      timestamp: nowIso(),
      detail: `Extracted sender ${msg.senderEmail} & thread ${msg.threadId}`,
    });

    // Step 3 & 4: Priority Agent Classification + Summary
    onProgress?.(`Priority Agent: Classifying "${msg.subject.slice(0, 42)}"...`);
    let classification: ClassificationResult = {
      priority: 'MEDIUM',
      reason: 'Default classification pending review.',
      summary: msg.snippet || msg.subject,
      requiredAction: 'Review incoming message.',
      suggestedDepartment: 'General',
      suggestedDeadline: 'Within 24 hours',
      confidenceScore: 0.5,
      promptInjectionDetected: false,
      sensitiveContentDetected: false,
      needsReply: msg.direction === 'incoming',
    };

    if (priorityAgent?.enabled !== false && msg.direction === 'incoming') {
      try {
        const clsRes = await fetch('/api/ai/classify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: msg.subject,
            senderName: msg.senderName,
            senderEmail: msg.senderEmail,
            bodyText: msg.bodyText,
            departments: departments.map((d) => d.name),
            agentInstructions: priorityAgent?.instructions,
            model: priorityAgent?.model || workspace.aiModel,
          }),
        });
        if (!clsRes.ok) {
          throw new Error(`AI classify returned HTTP ${clsRes.status}`);
        }
        classification = (await clsRes.json()) as ClassificationResult;
        steps.push({
          step: '3. Classify Priority',
          status: 'completed',
          timestamp: nowIso(),
          detail: `${classification.priority} (${Math.round(
            classification.confidenceScore * 100
          )}% confidence)`,
        });
        steps.push({
          step: '4. AI Summary',
          status: 'completed',
          timestamp: nowIso(),
          detail: 'Summary & required action generated.',
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'AI timeout';
        summary.errors.push(`Classification fallback on ${msg.subject}: ${errMsg}`);
        steps.push({
          step: '3. Classify Priority',
          status: 'failed',
          timestamp: nowIso(),
          detail: `Fallback to Medium for human review (${errMsg})`,
        });
        classification.confidenceScore = 0.35;
      }
    } else if (msg.direction === 'outgoing') {
      classification.priority = 'LOW';
      classification.reason = 'Outgoing company email record.';
      classification.needsReply = false;
      classification.confidenceScore = 1;
      steps.push({
        step: '3. Classify Priority',
        status: 'completed',
        timestamp: nowIso(),
        detail: 'Outgoing message logged.',
      });
    }

    // Step 5: Match Department & Visual Workflows
    const matchedWorkflows =
      msg.direction === 'incoming' ? matchWorkflows(msg, classification, workflows) : [];

    let finalPriority = classification.priority;
    let assignedDeptName = classification.suggestedDepartment || 'General';
    let shouldPrepareDraft = classification.needsReply && msg.direction === 'incoming';
    let shouldSaveToDrive = workspace.driveSyncEnabled !== false;

    for (const wf of matchedWorkflows) {
      if (wf.actionPriority && wf.actionPriority !== 'AUTO') {
        finalPriority = wf.actionPriority;
      }
      if (wf.actionDepartment) {
        assignedDeptName = wf.actionDepartment;
      }
      if (wf.actionPrepareDraft) shouldPrepareDraft = true;
      if (wf.actionSaveToDrive === false) shouldSaveToDrive = false;

      await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'workflows', wf.workflowId), {
        executionCount: increment(1),
        lastExecutedAt: nowIso(),
        lastStatus: 'success',
        updatedAt: serverTimestamp(),
      });
    }

    const deptMatch =
      departments.find((d) => d.name.toLowerCase() === assignedDeptName.toLowerCase()) ||
      departments.find((d) => d.name === 'General') ||
      departments[0];

    const assignedPersonEmail = deptMatch?.leadEmail || workspace.companyEmail;
    steps.push({
      step: '5. Assign & Route',
      status: 'completed',
      timestamp: nowIso(),
      detail: `Assigned to ${deptMatch?.name || assignedDeptName} (${assignedPersonEmail})`,
    });

    // Step 6: Notification Agent
    if (msg.direction === 'incoming' && workspace.notificationsEnabled !== false) {
      if (finalPriority === 'CRITICAL') {
        summary.criticalCount++;
        await createDeduplicatedNotification({
          workspaceId: workspace.workspaceId,
          dedupKey: `crit_${msg.gmailMessageId}`,
          title: `CRITICAL Email: ${msg.subject.slice(0, 80)}`,
          message: `${msg.senderName} (${msg.senderEmail}) — ${classification.reason}`,
          severity: 'critical',
          emailDocId,
          targetDepartment: deptMatch?.name || assignedDeptName,
          existingDedupKeys: existingNotifDedupKeys,
        });
        await fireMatchingWebhooks({
          workspaceId: workspace.workspaceId,
          event: 'critical_email',
          webhooks,
          payload: {
            emailDocId,
            subject: msg.subject,
            senderEmail: msg.senderEmail,
            department: deptMatch?.name || assignedDeptName,
            summary: classification.summary,
          },
        });
      } else if (finalPriority === 'HIGH') {
        await createDeduplicatedNotification({
          workspaceId: workspace.workspaceId,
          dedupKey: `high_${msg.gmailMessageId}`,
          title: `High Priority: ${msg.subject.slice(0, 80)}`,
          message: `Routed to ${deptMatch?.name || assignedDeptName}: ${classification.summary}`,
          severity: 'high',
          emailDocId,
          targetDepartment: deptMatch?.name || assignedDeptName,
          existingDedupKeys: existingNotifDedupKeys,
        });
      }

      if (classification.promptInjectionDetected) {
        await createDeduplicatedNotification({
          workspaceId: workspace.workspaceId,
          dedupKey: `shield_inj_${msg.gmailMessageId}`,
          title: 'Shield Blocked Suspicious Email Instruction',
          message: `Prompt injection detected in "${msg.subject}". Flagged for human review.`,
          severity: 'error',
          emailDocId,
          existingDedupKeys: existingNotifDedupKeys,
        });
      }
    }

    steps.push({
      step: '6. Notify',
      status: 'completed',
      timestamp: nowIso(),
      detail:
        finalPriority === 'CRITICAL' || finalPriority === 'HIGH'
          ? `Alerted ${deptMatch?.name || assignedDeptName} lead`
          : 'Standard inbox notification logged',
    });

    // Step 7: Response Agent + Shield Agent (Always requires human approval by default!)
    let aiDraftSubject = '';
    let aiDraftBody = '';
    let gmailDraftId = '';
    let status: EmailRecord['status'] =
      msg.direction === 'outgoing' ? 'sent' : 'classified';
    let approvalStatus: EmailRecord['approvalStatus'] =
      msg.direction === 'outgoing' ? 'not_required' : 'not_required';

    if (shouldPrepareDraft && responseAgent?.enabled !== false) {
      onProgress?.(`Response Agent: Drafting safe reply for "${msg.subject.slice(0, 38)}"...`);
      try {
        const draftRes = await fetch('/api/ai/draft-reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: msg.subject,
            senderName: msg.senderName,
            senderEmail: msg.senderEmail,
            bodyText: msg.bodyText,
            companyName: workspace.companyName,
            agentInstructions: responseAgent?.instructions,
            requireHumanApproval: workspace.requireHumanApproval,
            autoSendEnabled: workspace.autoSendEnabled,
            emergencyStopActive: workspace.emergencyStopActive,
            model: responseAgent?.model || workspace.aiModel,
          }),
        });
        if (draftRes.ok) {
          const draftData = (await draftRes.json()) as DraftReplyResult;
          aiDraftSubject = draftData.subject.slice(0, 290);
          aiDraftBody = draftData.body.slice(0, 11500);
          status = 'awaiting_approval';
          approvalStatus = 'pending';

          // Save draft in Gmail Drafts (never auto-sends)
          try {
            const gmailDraft = await createGmailDraft(accessToken, {
              to: msg.senderEmail,
              subject: aiDraftSubject,
              body: aiDraftBody,
              threadId: msg.threadId,
            });
            gmailDraftId = gmailDraft.draftId;
          } catch {
            // Non-blocking if draft API rate-limited
          }

          await createDeduplicatedNotification({
            workspaceId: workspace.workspaceId,
            dedupKey: `approval_${msg.gmailMessageId}`,
            title: 'Reply Draft Awaiting Approval',
            message: `Draft prepared for ${msg.senderEmail} (${msg.subject.slice(0, 60)})`,
            severity: 'info',
            emailDocId,
            targetDepartment: deptMatch?.name || assignedDeptName,
            existingDedupKeys: existingNotifDedupKeys,
          });
        }
        steps.push({
          step: '7. Response & Shield Check',
          status: 'completed',
          timestamp: nowIso(),
          detail: 'Draft saved; Shield enforces human approval before sending.',
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Draft failed';
        steps.push({
          step: '7. Response & Shield Check',
          status: 'failed',
          timestamp: nowIso(),
          detail: errMsg,
        });
      }
    } else {
      steps.push({
        step: '7. Response & Shield Check',
        status: 'skipped',
        timestamp: nowIso(),
        detail:
          msg.direction === 'outgoing'
            ? 'Outgoing email already dispatched'
            : 'No reply required per classification',
      });
    }

    // Step 8: Record to Google Drive & Firestore
    let driveFileId = '';
    let driveSyncStatus: EmailRecord['driveSyncStatus'] = 'disabled';
    let driveSyncError = '';

    if (shouldSaveToDrive && journalAgent?.enabled !== false) {
      if (driveFolders) {
        try {
          const targetFolderId =
            msg.direction === 'outgoing'
              ? driveFolders.outgoingId
              : finalPriority === 'CRITICAL'
              ? driveFolders.criticalId
              : finalPriority === 'HIGH'
              ? driveFolders.highId
              : finalPriority === 'MEDIUM'
              ? driveFolders.mediumId
              : driveFolders.lowId;

          const safeFileTitle = msg.subject
            .replace(/[^a-zA-Z0-9_-]+/g, '_')
            .slice(0, 40);
          const uploaded = await uploadRecordToDrive(
            accessToken,
            targetFolderId,
            `${finalPriority}_${safeFileTitle}_${msg.gmailMessageId.slice(-6)}.json`,
            {
              emailId: emailDocId,
              gmailMessageId: msg.gmailMessageId,
              sender: `${msg.senderName} <${msg.senderEmail}>`,
              recipient: msg.recipientEmail,
              subject: msg.subject,
              priority: finalPriority,
              summary: classification.summary,
              assignedPerson: assignedPersonEmail,
              assignedDepartment: deptMatch?.name || assignedDeptName,
              processingStatus: status,
              approvalStatus,
              timestamp: msg.receivedAt,
            }
          );
          driveFileId = uploaded.fileId;
          driveSyncStatus = 'synced';
          summary.driveSyncedCount++;
        } catch (err) {
          driveSyncStatus = 'failed';
          driveSyncError = err instanceof Error ? err.message : 'Drive upload failed';
          summary.driveFailedCount++;
        }
      } else {
        driveSyncStatus = 'failed';
        driveSyncError = 'Google Drive folder initialization unavailable; queued for retry.';
        summary.driveFailedCount++;
      }
    }

    steps.push({
      step: '8. Record & Drive Sync',
      status: driveSyncStatus === 'failed' ? 'failed' : 'completed',
      timestamp: nowIso(),
      detail:
        driveSyncStatus === 'synced'
          ? `Archived in Drive (${finalPriority})`
          : driveSyncStatus === 'failed'
          ? `Saved in Firestore; Drive retry queued (${driveSyncError.slice(0, 60)})`
          : 'Saved in Firestore database',
    });

    steps.push({
      step: '9. Dashboard Report',
      status: 'completed',
      timestamp: nowIso(),
      detail: 'Statistics and live feed updated.',
    });

    const threshold = workspace.confidenceThreshold ?? 0.72;
    const flaggedForReview =
      classification.confidenceScore < threshold ||
      classification.promptInjectionDetected ||
      classification.sensitiveContentDetected;

    const emailPath = `workspaces/${workspace.workspaceId}/emails/${emailDocId}`;
    try {
      await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', emailDocId), {
        emailId: emailDocId,
        workspaceId: workspace.workspaceId,
        gmailMessageId: msg.gmailMessageId,
        threadId: msg.threadId,
        direction: msg.direction,
        senderName: msg.senderName.slice(0, 160),
        senderEmail: msg.senderEmail.slice(0, 254),
        recipientEmail: msg.recipientEmail.slice(0, 254),
        subject: msg.subject.slice(0, 300),
        snippet: msg.snippet.slice(0, 600),
        bodyText: msg.bodyText.slice(0, 12000),
        receivedAt: msg.receivedAt,
        isUnread: msg.isUnread,
        priority: finalPriority,
        priorityReason: classification.reason.slice(0, 600),
        aiSummary: classification.summary.slice(0, 1200),
        requiredAction: classification.requiredAction.slice(0, 500),
        assignedDepartment: (deptMatch?.name || assignedDeptName).slice(0, 80),
        assignedPersonEmail: assignedPersonEmail.slice(0, 254),
        suggestedDeadline: classification.suggestedDeadline.slice(0, 120),
        confidenceScore: classification.confidenceScore,
        flaggedForReview,
        promptInjectionDetected: classification.promptInjectionDetected,
        sensitiveContentDetected: classification.sensitiveContentDetected,
        status,
        approvalStatus,
        aiDraftSubject,
        aiDraftBody,
        gmailDraftId,
        driveFileId,
        driveSyncStatus,
        driveSyncError: driveSyncError.slice(0, 400),
        workflowSteps: steps,
        ownerId: ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, emailPath);
    }

    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'EMAIL_PROCESSED',
      actorType: 'agent',
      actorName: 'AI Coordinator',
      targetId: emailDocId,
      summary: `Processed ${msg.direction} email "${msg.subject.slice(0, 90)}" -> ${finalPriority} (${deptMatch?.name || assignedDeptName}).`,
      reason: classification.reason,
      status: 'success',
    });

    knownMessageIds.add(msg.gmailMessageId);
    summary.newProcessedCount++;
  }

  // Update workspace sync timestamp & agent execution counters
  await updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
    lastSyncAt: new Date().toISOString(),
    ...(driveFolders?.rootId ? { driveRootFolderId: driveFolders.rootId } : {}),
    updatedAt: serverTimestamp(),
  });

  if (summary.newProcessedCount > 0) {
    const keysToBump = ['inbox_scout', 'priority_agent', 'journal_agent', 'coordinator', 'shield_agent'];
    for (const key of keysToBump) {
      const ag = agents.find((a) => a.agentKey === key);
      if (ag) {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'agents', ag.agentId), {
          executionsCount: increment(summary.newProcessedCount),
          lastRunAt: new Date().toISOString(),
          lastStatus: 'active',
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  return summary;
}
