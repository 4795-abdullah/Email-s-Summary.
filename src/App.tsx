import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  FolderOpen,
  Inbox,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Mic,
  PenSquare,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleSignInWithWorkspace,
  handleFirestoreError,
  initAuth,
  logoutWorkspace,
  OperationType,
  testFirestoreConnection,
} from './firebase';
import {
  AgentConfig,
  AuditLogEntry,
  DepartmentRule,
  EmailRecord,
  NotificationItem,
  PriorityLevel,
  UserRole,
  WebhookConfig,
  WorkflowRule,
  WorkspaceMember,
  WorkspaceSettings,
} from './types';
import { ensureWorkspaceInitialized } from './services/defaults';
import {
  appendAuditLog,
  makeSafeDocId,
  runInboxSyncPipeline,
  SyncRunSummary,
} from './services/workflowEngine';
import {
  createGmailDraft,
  ensureDriveFolderStructure,
  sendGmailMessage,
  uploadRecordToDrive,
} from './services/googleWorkspace';
import { SignInGate } from './components/SignInGate';
import { ConfirmActionModal } from './components/ConfirmActionModal';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { EmailDetailDrawer, formatInTimezone } from './components/EmailDetailDrawer';
import { ComposeEmailModal } from './components/ComposeEmailModal';
import { VoiceToEmailView } from './components/VoiceToEmailView';
import { CoordinatorChatView } from './components/CoordinatorChatView';
import { DriveAndReportsView } from './components/DriveAndReportsView';
import { AdminPanelView } from './components/AdminPanelView';

type NavTab = 'dashboard' | 'inbox' | 'voice' | 'coordinator' | 'drive' | 'admin';

interface PendingSendAction {
  to: string;
  subject: string;
  body: string;
  emailRecord?: EmailRecord;
}

interface DailySummaryPayload {
  overview: string;
  importantHighlights: string[];
  criticalAttention: string[];
  awaitingResponses: string[];
  managementDecisions: string[];
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);

  // Live Firestore state
  const [workspace, setWorkspace] = useState<WorkspaceSettings | null>(null);
  const [emails, setEmails] = useState<EmailRecord[]>([]);
  const [departments, setDepartments] = useState<DepartmentRule[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRule[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookConfig[]>([]);
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // UI state
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PriorityLevel>('ALL');
  const [inboxMode, setInboxMode] = useState<'all' | 'approvals'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  // Sync & AI summary state
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<SyncRunSummary | null>(null);
  const [dailySummary, setDailySummary] = useState<DailySummaryPayload | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Explicit human confirmation before sending email
  const [pendingSend, setPendingSend] = useState<PendingSendAction | null>(null);
  const [sendBusy, setSendBusy] = useState(false);

  // Boot connection check & Auth listener
  useEffect(() => {
    void testFirestoreConnection();
    const unsub = initAuth(async (firebaseUser, token) => {
      setUser(firebaseUser);
      setAccessToken(token);
      if (firebaseUser) {
        try {
          const { workspaceId: wsId } = await ensureWorkspaceInitialized(firebaseUser);
          setWorkspaceId(wsId);
          setAuthError(null);
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'Workspace initialization failed');
        }
      } else {
        setWorkspaceId(null);
        setWorkspace(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Derive current user RBAC role
  const userRole: UserRole = useMemo(() => {
    if (!user) return 'Viewer';
    if (user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) return 'Super Admin';
    const match = members.find((m) => m.uid === user.uid || m.email === user.email);
    if (match) return match.role;
    if (workspace && workspace.ownerId === user.uid) return 'Super Admin';
    return 'Employee';
  }, [user, members, workspace]);

  const isAdminUser = ['Super Admin', 'Administrator'].includes(userRole);

  // Subscribe to Workspace & subcollections
  useEffect(() => {
    if (!authReady || !user || !workspaceId) return;

    const unsubWs = onSnapshot(
      doc(db, 'workspaces', workspaceId),
      (snap) => {
        if (snap.exists()) {
          setWorkspace(snap.data() as WorkspaceSettings);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `workspaces/${workspaceId}`)
    );

    const emailsQ = query(
      collection(db, 'workspaces', workspaceId, 'emails'),
      orderBy('receivedAt', 'desc'),
      limit(120)
    );
    const unsubEmails = onSnapshot(
      emailsQ,
      (snap) => setEmails(snap.docs.map((d) => d.data() as EmailRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/emails`)
    );

    const deptsQ = query(
      collection(db, 'workspaces', workspaceId, 'departments'),
      limit(30)
    );
    const unsubDepts = onSnapshot(
      deptsQ,
      (snap) => setDepartments(snap.docs.map((d) => d.data() as DepartmentRule)),
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/departments`)
    );

    const wfQ = query(
      collection(db, 'workspaces', workspaceId, 'workflows'),
      limit(40)
    );
    const unsubWf = onSnapshot(
      wfQ,
      (snap) => setWorkflows(snap.docs.map((d) => d.data() as WorkflowRule)),
      (err) => handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/workflows`)
    );

    const agentsQ = query(
      collection(db, 'workspaces', workspaceId, 'agents'),
      limit(20)
    );
    const unsubAgents = onSnapshot(
      agentsQ,
      (snap) => setAgents(snap.docs.map((d) => d.data() as AgentConfig)),
      (err) => handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/agents`)
    );

    const membersQ = query(
      collection(db, 'workspaces', workspaceId, 'members'),
      limit(50)
    );
    const unsubMembers = onSnapshot(
      membersQ,
      (snap) => setMembers(snap.docs.map((d) => d.data() as WorkspaceMember)),
      (err) => handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/members`)
    );

    const notifsQ = query(
      collection(db, 'workspaces', workspaceId, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const unsubNotifs = onSnapshot(
      notifsQ,
      (snap) => setNotifications(snap.docs.map((d) => d.data() as NotificationItem)),
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/notifications`)
    );

    const logsQ = query(
      collection(db, 'workspaces', workspaceId, 'auditLogs'),
      orderBy('timestamp', 'desc'),
      limit(80)
    );
    const unsubLogs = onSnapshot(
      logsQ,
      (snap) => setAuditLogs(snap.docs.map((d) => d.data() as AuditLogEntry)),
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/auditLogs`)
    );

    return () => {
      unsubWs();
      unsubEmails();
      unsubDepts();
      unsubWf();
      unsubAgents();
      unsubMembers();
      unsubNotifs();
      unsubLogs();
    };
  }, [authReady, user, workspaceId]);

  // Webhooks subscription restricted to Admin roles per security rules
  useEffect(() => {
    if (!authReady || !user || !workspaceId || !isAdminUser) {
      setWebhooks([]);
      return;
    }
    const whQ = query(
      collection(db, 'workspaces', workspaceId, 'webhooks'),
      limit(30)
    );
    return onSnapshot(
      whQ,
      (snap) => setWebhooks(snap.docs.map((d) => d.data() as WebhookConfig)),
      (err) => handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/webhooks`)
    );
  }, [authReady, user, workspaceId, isAdminUser]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { user: signedInUser, accessToken: token } = await googleSignInWithWorkspace();
      setUser(signedInUser);
      setAccessToken(token);
      const { workspaceId: wsId } = await ensureWorkspaceInitialized(signedInUser);
      setWorkspaceId(wsId);
      setToastMsg('Connected to Gmail & Google Drive.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await logoutWorkspace();
    setAccessToken(null);
    setUser(null);
    setWorkspace(null);
    setWorkspaceId(null);
  };

  const handleSyncGmail = async () => {
    if (!accessToken || !workspace || !user || syncing) {
      if (!accessToken) {
        await handleGoogleSignIn();
      }
      return;
    }
    setSyncing(true);
    setSyncProgress('Connecting to Gmail...');
    try {
      const existingDedupKeys = new Set(notifications.map((n) => n.dedupKey));
      const summary = await runInboxSyncPipeline({
        accessToken,
        ownerUid: user.uid,
        workspace,
        existingEmails: emails,
        departments,
        workflows,
        webhooks,
        agents,
        existingNotifDedupKeys: existingDedupKeys,
        onProgress: (txt) => setSyncProgress(txt),
      });
      setLastSyncSummary(summary);
      setToastMsg(
        `Synced ${summary.fetchedCount} Gmail messages (${summary.newProcessedCount} newly processed, ${summary.skippedDuplicates} duplicates skipped).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail sync failed';
      setToastMsg(`Sync error: ${msg}`);
      if (msg.includes('401')) {
        setAccessToken(null);
      }
      await appendAuditLog({
        workspaceId: workspace.workspaceId,
        actionType: 'GMAIL_SYNC_ERROR',
        actorType: 'system',
        actorName: 'Inbox Scout',
        summary: `Gmail sync failed: ${msg.slice(0, 200)}`,
        status: 'failed',
      });
    } finally {
      setSyncing(false);
      setSyncProgress(null);
    }
  };

  const handleGenerateDailySummary = async () => {
    if (!workspace || summaryBusy) return;
    setSummaryBusy(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const todayEmails = emails.filter((e) => (e.receivedAt || '').startsWith(todayStr));
      const context = {
        date: todayStr,
        totalToday: todayEmails.length,
        totalTracked: emails.length,
        criticalCount: emails.filter((e) => e.priority === 'CRITICAL').length,
        pendingApprovalsCount: emails.filter((e) => e.approvalStatus === 'pending').length,
        emails: emails.slice(0, 25).map((e) => ({
          subject: e.subject,
          from: `${e.senderName} <${e.senderEmail}>`,
          priority: e.priority,
          department: e.assignedDepartment,
          summary: e.aiSummary,
          status: e.status,
          approvalStatus: e.approvalStatus,
        })),
      };
      const res = await fetch('/api/ai/daily-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Summary failed');
      setDailySummary(data as DailySummaryPayload);
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : 'Could not generate AI summary');
    } finally {
      setSummaryBusy(false);
    }
  };

  const handleRegenerateDraft = async (email: EmailRecord, guidance?: string) => {
    if (!workspace) return;
    const res = await fetch('/api/ai/draft-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: email.subject,
        senderName: email.senderName,
        senderEmail: email.senderEmail,
        bodyText: email.bodyText,
        companyName: workspace.companyName,
        guidance,
        requireHumanApproval: workspace.requireHumanApproval,
        autoSendEnabled: workspace.autoSendEnabled,
        emergencyStopActive: workspace.emergencyStopActive,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Draft regeneration failed');
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', email.emailId), {
      aiDraftSubject: data.subject,
      aiDraftBody: data.body,
      status: 'awaiting_approval',
      approvalStatus: 'pending',
      updatedAt: serverTimestamp(),
    });
  };

  const handleSaveGmailDraft = async (params: {
    to: string;
    subject: string;
    body: string;
    emailRecord?: EmailRecord;
  }) => {
    if (!accessToken || !workspace || !user) {
      throw new Error('Connect Google Workspace first.');
    }
    const { draftId } = await createGmailDraft(accessToken, {
      to: params.to,
      subject: params.subject,
      body: params.body,
      threadId: params.emailRecord?.threadId,
    });

    if (params.emailRecord) {
      await updateDoc(
        doc(db, 'workspaces', workspace.workspaceId, 'emails', params.emailRecord.emailId),
        {
          aiDraftSubject: params.subject.slice(0, 300),
          aiDraftBody: params.body.slice(0, 12000),
          gmailDraftId: draftId,
          status: 'awaiting_approval',
          approvalStatus: 'pending',
          updatedAt: serverTimestamp(),
        }
      );
    }

    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'GMAIL_DRAFT_SAVED',
      actorType: 'user',
      actorName: user.email || 'User',
      targetId: params.emailRecord?.emailId || draftId,
      summary: `Saved Gmail draft to ${params.to} ("${params.subject.slice(0, 60)}")`,
      status: 'success',
    });
    setToastMsg('Saved to Gmail Drafts.');
  };

  const handleExecuteConfirmedSend = async () => {
    if (!pendingSend || !accessToken || !workspace || !user) return;
    setSendBusy(true);
    try {
      const sent = await sendGmailMessage(accessToken, {
        to: pendingSend.to,
        subject: pendingSend.subject,
        body: pendingSend.body,
        threadId: pendingSend.emailRecord?.threadId,
      });

      const nowIso = new Date().toISOString();

      if (pendingSend.emailRecord) {
        const rec = pendingSend.emailRecord;
        const recvMs = rec.receivedAt ? new Date(rec.receivedAt).getTime() : Date.now();
        const respMins = Math.max(1, Math.round((Date.now() - recvMs) / 60000));

        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', rec.emailId), {
          aiDraftSubject: pendingSend.subject.slice(0, 300),
          aiDraftBody: pendingSend.body.slice(0, 12000),
          status: 'sent',
          approvalStatus: 'approved',
          approvedBy: user.email || 'Manager',
          sentAt: nowIso,
          responseTimeMinutes: respMins,
          updatedAt: serverTimestamp(),
        });
      } else {
        // Log standalone outgoing compose / voice email
        const outDocId = makeSafeDocId('em', sent.messageId);
        await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', outDocId), {
          emailId: outDocId,
          workspaceId: workspace.workspaceId,
          gmailMessageId: sent.messageId,
          threadId: sent.threadId || sent.messageId,
          direction: 'outgoing',
          senderName: user.displayName || workspace.companyName,
          senderEmail: user.email || workspace.companyEmail,
          recipientEmail: pendingSend.to,
          subject: pendingSend.subject.slice(0, 300),
          snippet: pendingSend.body.slice(0, 200),
          bodyText: pendingSend.body.slice(0, 12000),
          receivedAt: nowIso,
          isUnread: false,
          priority: 'LOW',
          priorityReason: 'Approved outgoing email.',
          aiSummary: `Sent email to ${pendingSend.to}: ${pendingSend.subject}`,
          assignedDepartment: 'General',
          assignedPersonEmail: user.email || workspace.companyEmail,
          status: 'sent',
          approvalStatus: 'approved',
          approvedBy: user.email || 'Manager',
          sentAt: nowIso,
          driveSyncStatus: 'pending',
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await appendAuditLog({
        workspaceId: workspace.workspaceId,
        actionType: 'EMAIL_APPROVED_AND_SENT',
        actorType: 'user',
        actorName: user.email || 'Manager',
        targetId: pendingSend.emailRecord?.emailId || sent.messageId,
        summary: `Approved and sent email to ${pendingSend.to} ("${pendingSend.subject.slice(0, 60)}")`,
        reason: 'Explicit human confirmation granted.',
        status: 'success',
      });

      setToastMsg(`Email sent to ${pendingSend.to} via Gmail.`);
      setPendingSend(null);
      setComposeOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Send failed';
      setToastMsg(`Send failed: ${msg}`);
      await appendAuditLog({
        workspaceId: workspace.workspaceId,
        actionType: 'EMAIL_SEND_FAILED',
        actorType: 'user',
        actorName: user.email || 'Manager',
        summary: `Failed to send email to ${pendingSend.to}: ${msg.slice(0, 200)}`,
        status: 'failed',
      });
    } finally {
      setSendBusy(false);
    }
  };

  const handleRejectDraft = async (email: EmailRecord, reason: string) => {
    if (!workspace || !user) return;
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', email.emailId), {
      status: 'rejected',
      approvalStatus: 'rejected',
      rejectionReason: reason.slice(0, 400),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'DRAFT_REJECTED',
      actorType: 'user',
      actorName: user.email || 'Reviewer',
      targetId: email.emailId,
      summary: `Rejected AI draft for "${email.subject.slice(0, 70)}"`,
      reason,
      status: 'blocked',
    });
  };

  const handleMarkRead = async (email: EmailRecord) => {
    if (!workspace) return;
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', email.emailId), {
      isUnread: false,
      updatedAt: serverTimestamp(),
    });
  };

  const handleToggleKillSwitch = async () => {
    if (!workspace || !user || !isAdminUser) return;
    const nextState = !workspace.emergencyStopActive;
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
      emergencyStopActive: nextState,
      ...(nextState ? { autoSendEnabled: false } : {}),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: nextState ? 'EMERGENCY_STOP_ACTIVATED' : 'EMERGENCY_STOP_RESUMED',
      actorType: 'user',
      actorName: user.email || 'Admin',
      summary: nextState
        ? 'Activated Emergency Stop Kill Switch: all automatic sending halted.'
        : 'Cleared Emergency Stop Kill Switch.',
      status: nextState ? 'blocked' : 'success',
    });
    setToastMsg(
      nextState ? 'Emergency Stop activated: automatic sending blocked.' : 'Normal operations resumed.'
    );
  };

  const handleRetryFailedDriveSyncs = async () => {
    if (!accessToken || !workspace) throw new Error('Connect Google Workspace first.');
    const folders = await ensureDriveFolderStructure(accessToken);
    const failed = emails.filter((e) => e.driveSyncStatus === 'failed' || e.driveSyncStatus === 'pending');
    let synced = 0;
    let remainingFailed = 0;

    for (const em of failed) {
      try {
        const folderId =
          em.direction === 'outgoing'
            ? folders.outgoingId
            : em.priority === 'CRITICAL'
            ? folders.criticalId
            : em.priority === 'HIGH'
            ? folders.highId
            : em.priority === 'MEDIUM'
            ? folders.mediumId
            : folders.lowId;
        const uploaded = await uploadRecordToDrive(
          accessToken,
          folderId,
          `${em.priority}_${em.emailId}.json`,
          {
            emailId: em.emailId,
            sender: em.senderEmail,
            recipient: em.recipientEmail,
            subject: em.subject,
            priority: em.priority,
            summary: em.aiSummary,
            assignedPerson: em.assignedPersonEmail,
            status: em.status,
            approvalStatus: em.approvalStatus,
            timestamp: em.receivedAt,
          }
        );
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', em.emailId), {
          driveFileId: uploaded.fileId,
          driveSyncStatus: 'synced',
          driveSyncError: '',
          updatedAt: serverTimestamp(),
        });
        synced++;
      } catch (err) {
        remainingFailed++;
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'emails', em.emailId), {
          driveSyncStatus: 'failed',
          driveSyncError: (err instanceof Error ? err.message : 'Retry failed').slice(0, 400),
          updatedAt: serverTimestamp(),
        });
      }
    }
    return { synced, failed: remainingFailed };
  };

  const handleExportReportToDrive = async (type: 'daily' | 'weekly') => {
    if (!accessToken || !workspace) throw new Error('Connect Google Workspace first.');
    const folders = await ensureDriveFolderStructure(accessToken);
    const targetFolder = type === 'daily' ? folders.dailyReportsId : folders.weeklyReportsId;
    const dateTag = new Date().toISOString().slice(0, 10);
    const { fileId } = await uploadRecordToDrive(
      accessToken,
      targetFolder,
      `${type}_email_report_${dateTag}.json`,
      {
        reportType: type,
        generatedAt: new Date().toISOString(),
        companyName: workspace.companyName,
        stats,
        criticalEmails: emails.filter((e) => e.priority === 'CRITICAL').slice(0, 20),
        pendingApprovals: emails.filter((e) => e.approvalStatus === 'pending').slice(0, 20),
      }
    );
    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'DRIVE_REPORT_EXPORTED',
      actorType: 'agent',
      actorName: 'Journal Agent',
      targetId: fileId,
      summary: `Exported ${type} report to Google Drive`,
      status: 'success',
    });
    return fileId;
  };

  // Dashboard Statistics derived strictly from real Firestore records
  const stats = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const receivedToday = emails.filter(
      (e) => e.direction === 'incoming' && (e.receivedAt || '').startsWith(todayPrefix)
    ).length;
    const sentToday = emails.filter(
      (e) =>
        (e.direction === 'outgoing' || e.status === 'sent') &&
        ((e.sentAt || e.receivedAt || '').startsWith(todayPrefix))
    ).length;
    const unread = emails.filter((e) => e.isUnread).length;
    const critical = emails.filter((e) => e.priority === 'CRITICAL').length;
    const high = emails.filter((e) => e.priority === 'HIGH').length;
    const medium = emails.filter((e) => e.priority === 'MEDIUM').length;
    const low = emails.filter((e) => e.priority === 'LOW').length;
    const pendingApprovals = emails.filter(
      (e) => e.approvalStatus === 'pending' || e.status === 'awaiting_approval'
    ).length;
    const awaitingResponse = emails.filter(
      (e) => e.direction === 'incoming' && e.status !== 'sent' && e.status !== 'completed'
    ).length;

    return {
      receivedToday,
      sentToday,
      unread,
      critical,
      high,
      medium,
      low,
      pendingApprovals,
      awaitingResponse,
    };
  }, [emails]);

  const filteredEmails = useMemo(() => {
    return emails.filter((e) => {
      if (activeTab === 'inbox' && inboxMode === 'approvals') {
        if (e.approvalStatus !== 'pending' && e.status !== 'awaiting_approval') return false;
      }
      if (priorityFilter !== 'ALL' && e.priority !== priorityFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${e.subject} ${e.senderName} ${e.senderEmail} ${e.aiSummary || ''} ${
          e.assignedDepartment || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [emails, activeTab, inboxMode, priorityFilter, searchQuery]);

  const selectedEmail = useMemo(
    () => emails.find((e) => e.emailId === selectedEmailId) || null,
    [emails, selectedEmailId]
  );

  const unreadNotifsCount = notifications.filter((n) => !n.read).length;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Initializing RelayDesk AI...
      </div>
    );
  }

  if (!user) {
    return <SignInGate onSignIn={handleGoogleSignIn} loading={authLoading} error={authError} />;
  }

  if (!workspace) {
    if (authError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5 text-red-700">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="font-display font-semibold text-base text-slate-900">
                Workspace Setup Failed
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed break-words">{authError}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  setAuthLoading(true);
                  setAuthError(null);
                  try {
                    const { workspaceId: wsId } = await ensureWorkspaceInitialized(user);
                    setWorkspaceId(wsId);
                  } catch (err) {
                    setAuthError(
                      err instanceof Error ? err.message : 'Workspace initialization failed'
                    );
                  } finally {
                    setAuthLoading(false);
                  }
                }}
                disabled={authLoading}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {authLoading ? 'Retrying...' : 'Retry Setup'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading company workspace...
      </div>
    );
  }

  const navLinks: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'inbox', label: 'Inbox & Approvals', icon: <Inbox className="w-4 h-4" /> },
    { id: 'voice', label: 'Voice-to-Email', icon: <Mic className="w-4 h-4" /> },
    { id: 'coordinator', label: 'AI Coordinator', icon: <Bot className="w-4 h-4" /> },
    { id: 'drive', label: 'Drive & Reports', icon: <FolderOpen className="w-4 h-4" /> },
    { id: 'admin', label: 'Admin Panel', icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-white border-r border-slate-200 shrink-0">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-display font-bold text-sm">
            R
          </div>
          <span className="font-display font-bold text-base text-slate-900 whitespace-nowrap">
            RelayDesk AI
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navLinks.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === item.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.id === 'inbox' && stats.pendingApprovals > 0 && (
                <span className="font-mono text-[11px] tabular-nums opacity-85">
                  {stats.pendingApprovals}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="truncate">
              {workspace.emergencyStopActive
                ? 'Emergency Stop Active'
                : workspace.requireHumanApproval
                ? 'Human Approval Active'
                : 'Custom Approval Policy'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 truncate">
            {user.email} · {userRole}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-200 hover:bg-slate-100 rounded-lg text-slate-700 font-medium cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-slate-900/40 flex">
          <div className="w-64 bg-white h-full p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <span className="font-display font-bold text-base">RelayDesk AI</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 text-slate-500"
                  aria-label="Close navigation"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1">
                {navLinks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium rounded-lg ${
                      activeTab === item.id ? 'bg-slate-900 text-white' : 'text-slate-700'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (3-zone contract) */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-semibold text-slate-900 truncate">
              {workspace.companyName} /{' '}
              <span className="text-slate-500 font-normal">
                {navLinks.find((n) => n.id === activeTab)?.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Live Notifications Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative p-2 text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="Live Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifsCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 bg-red-600 text-white text-[10px] font-mono rounded-full px-1.5 py-0.2 tabular-nums">
                    {unreadNotifsCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Live Notifications
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {unreadNotifsCount} unread
                    </span>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">
                        No live notifications yet.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.notifId}
                          type="button"
                          onClick={async () => {
                            if (!n.read) {
                              await updateDoc(
                                doc(db, 'workspaces', workspace.workspaceId, 'notifications', n.notifId),
                                { read: true }
                              );
                            }
                            if (n.emailDocId) {
                              setSelectedEmailId(n.emailDocId);
                              setNotifOpen(false);
                            }
                          }}
                          className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors cursor-pointer ${
                            !n.read ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                n.severity === 'critical' || n.severity === 'error'
                                  ? 'text-red-700'
                                  : n.severity === 'high'
                                  ? 'text-amber-700'
                                  : 'text-slate-900'
                              }`}
                            >
                              {n.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {isAdminUser && (
              <button
                type="button"
                onClick={handleToggleKillSwitch}
                className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                  workspace.emergencyStopActive
                    ? 'bg-red-600 text-white'
                    : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>{workspace.emergencyStopActive ? 'Stop Active' : 'Emergency Stop'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSyncGmail()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{accessToken ? (syncing ? 'Syncing...' : 'Sync Gmail') : 'Reconnect Google'}</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* Reauth notice if session restarted without in-memory token */}
          {!accessToken && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-amber-900">
              <div>
                <span className="font-semibold">Google Workspace Session Required: </span>
                For security, Gmail and Google Drive access tokens stay in memory only. Reconnect your Google account to sync new emails, create drafts, or send approved replies.
              </div>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="px-4 py-2 bg-slate-900 text-white font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Reconnect Gmail & Drive
              </button>
            </div>
          )}

          {/* Sync progress or Toast */}
          {(syncProgress || toastMsg) && (
            <div className="p-3.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-3 text-xs text-slate-700">
              <span>{syncProgress || toastMsg}</span>
              {!syncProgress && (
                <button
                  type="button"
                  onClick={() => setToastMsg(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}

          {/* Last Sync Summary Banner */}
          {lastSyncSummary && lastSyncSummary.errors.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div className="font-semibold">Partial Sync Warnings (Non-blocking):</div>
              {lastSyncSummary.errors.map((e, i) => (
                <div key={i}>{e}</div>
              ))}
            </div>
          )}

          {/* VIEW 1: DASHBOARD */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {/* Critical Alert Banner */}
              {stats.critical > 0 && (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">
                        {stats.critical} Critical Email{stats.critical > 1 ? 's' : ''} Detected:
                      </span>{' '}
                      Immediate executive or department attention required.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPriorityFilter('CRITICAL');
                      setActiveTab('inbox');
                    }}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Inspect Critical Emails
                  </button>
                </div>
              )}

              {/* Quick Actions */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                >
                  <PenSquare className="w-3.5 h-3.5" />
                  <span>Compose Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('voice')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Voice-to-Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInboxMode('all');
                    setPriorityFilter('ALL');
                    setActiveTab('inbox');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>View Inbox</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPriorityFilter('CRITICAL');
                    setInboxMode('all');
                    setActiveTab('inbox');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>View Critical ({stats.critical})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInboxMode('approvals');
                    setPriorityFilter('ALL');
                    setActiveTab('inbox');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-amber-800 bg-white border border-amber-200 hover:bg-amber-50 rounded-lg cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Pending Approvals ({stats.pendingApprovals})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('drive')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>View Reports</span>
                </button>
              </div>

              {/* 9-Metric Email Statistics Grid */}
              <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-3">
                {[
                  ['Received Today', stats.receivedToday, 'text-slate-900'],
                  ['Sent Today', stats.sentToday, 'text-emerald-700'],
                  ['Unread', stats.unread, 'text-blue-700'],
                  ['Critical', stats.critical, 'text-red-700'],
                  ['High Priority', stats.high, 'text-amber-700'],
                  ['Medium', stats.medium, 'text-slate-800'],
                  ['Low', stats.low, 'text-slate-500'],
                  ['Pending Approvals', stats.pendingApprovals, 'text-amber-700'],
                  ['Awaiting Reply', stats.awaitingResponse, 'text-slate-900'],
                ].map(([label, val, color]) => (
                  <div
                    key={String(label)}
                    className="bg-white border border-slate-200 rounded-xl p-4"
                  >
                    <div className="text-[11px] font-medium text-slate-500 truncate">{label}</div>
                    <div className={`font-mono text-2xl font-semibold tabular-nums mt-1 ${color}`}>
                      {val}
                    </div>
                  </div>
                ))}
              </section>

              {/* AI Daily Summary */}
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      AI Daily Summary
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Executive briefing generated from actual synced inbox activity
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleGenerateDailySummary()}
                    disabled={summaryBusy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{summaryBusy ? 'Summarizing...' : 'Refresh AI Summary'}</span>
                  </button>
                </div>

                {dailySummary ? (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs pt-2 border-t border-slate-100">
                    <div className="lg:col-span-12 text-sm text-slate-700 leading-relaxed">
                      {dailySummary.overview}
                    </div>
                    <div className="lg:col-span-4 space-y-1.5">
                      <div className="font-semibold text-slate-900">Important Incoming</div>
                      <ul className="list-disc pl-4 space-y-1 text-slate-600">
                        {dailySummary.importantHighlights.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="lg:col-span-4 space-y-1.5">
                      <div className="font-semibold text-red-700">Critical Attention</div>
                      <ul className="list-disc pl-4 space-y-1 text-slate-600">
                        {dailySummary.criticalAttention.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="lg:col-span-4 space-y-1.5">
                      <div className="font-semibold text-slate-900">Management Decisions</div>
                      <ul className="list-disc pl-4 space-y-1 text-slate-600">
                        {dailySummary.managementDecisions.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    {emails.length === 0
                      ? 'Sync your Gmail inbox to analyze today’s emails and generate your AI Daily Summary.'
                      : `You have ${emails.length} synced emails (${stats.critical} critical, ${stats.pendingApprovals} awaiting approval). Click "Refresh AI Summary" for an executive briefing.`}
                  </p>
                )}
              </section>

              {/* Live Email Activity with Priority Filter */}
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Live Email Activity
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Click any message to inspect AI reasoning, workflow steps, and approve replies
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setPriorityFilter(lvl)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                            priorityFilter === lvl
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {lvl === 'ALL' ? 'All' : lvl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {filteredEmails.length === 0 ? (
                  <div className="py-12 text-center border border-dashed border-slate-200 rounded-lg space-y-3">
                    <p className="text-sm text-slate-600">
                      {emails.length === 0
                        ? 'No emails synced yet from your Gmail inbox.'
                        : 'No emails match the current priority filter.'}
                    </p>
                    {emails.length === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleSyncGmail()}
                        disabled={syncing}
                        className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                      >
                        Sync Gmail Inbox Now
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredEmails.slice(0, 12).map((em) => (
                      <button
                        key={em.emailId}
                        type="button"
                        onClick={() => setSelectedEmailId(em.emailId)}
                        className={`w-full text-left py-3.5 px-3 -mx-3 rounded-lg hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 cursor-pointer ${
                          em.priority === 'CRITICAL' ? 'bg-red-50/50' : ''
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                em.priority === 'CRITICAL'
                                  ? 'text-red-700'
                                  : em.priority === 'HIGH'
                                  ? 'text-amber-700'
                                  : em.priority === 'MEDIUM'
                                  ? 'text-blue-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {em.priority}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-900 truncate">
                              {em.senderName}
                            </span>
                            <span className="text-slate-400 truncate hidden sm:inline">
                              &lt;{em.senderEmail}&gt;
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600">{em.assignedDepartment || 'General'}</span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {em.subject}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {em.aiSummary || em.snippet}
                          </div>
                        </div>

                        <div className="flex sm:flex-col sm:items-end justify-between gap-1 shrink-0 text-xs">
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatInTimezone(em.receivedAt, workspace.timezone)}
                          </span>
                          <span className="text-[11px] font-medium text-slate-700">
                            {em.approvalStatus === 'pending'
                              ? 'Awaiting Approval'
                              : em.status}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* Daily Email Analytics */}
              <AnalyticsCharts
                emails={emails}
                departments={departments.map((d) => d.name)}
              />
            </div>
          )}

          {/* VIEW 2: INBOX & APPROVALS */}
          {activeTab === 'inbox' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div>
                  <h1 className="font-display text-xl font-bold text-slate-900">
                    {inboxMode === 'approvals' ? 'Pending Email Approvals' : 'Shared Company Inbox'}
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Every outgoing AI reply requires human verification before Gmail delivery.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setInboxMode('all')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                        inboxMode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      All Mail ({emails.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInboxMode('approvals')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                        inboxMode === 'approvals'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Pending Approvals ({stats.pendingApprovals})
                    </button>
                  </div>

                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search sender, subject, department..."
                    className="text-xs border border-slate-200 rounded-lg px-3 py-2 w-60"
                  />

                  <button
                    type="button"
                    onClick={() => setComposeOpen(true)}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    Compose
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setPriorityFilter(lvl)}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      priorityFilter === lvl ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {lvl === 'ALL' ? 'All Priorities' : lvl}
                  </button>
                ))}
              </div>

              {filteredEmails.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No emails found for this filter.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2.5 pr-3 font-semibold">Priority</th>
                        <th className="py-2.5 px-3 font-semibold">Sender</th>
                        <th className="py-2.5 px-3 font-semibold">Subject & AI Summary</th>
                        <th className="py-2.5 px-3 font-semibold">Department</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 pl-3 font-semibold text-right">Received</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredEmails.map((em) => (
                        <tr
                          key={em.emailId}
                          onClick={() => setSelectedEmailId(em.emailId)}
                          className={`hover:bg-slate-50 cursor-pointer ${
                            em.priority === 'CRITICAL' ? 'bg-red-50/40' : ''
                          }`}
                        >
                          <td className="py-3 pr-3 font-semibold whitespace-nowrap">
                            <span
                              className={
                                em.priority === 'CRITICAL'
                                  ? 'text-red-700'
                                  : em.priority === 'HIGH'
                                  ? 'text-amber-700'
                                  : em.priority === 'MEDIUM'
                                  ? 'text-blue-700'
                                  : 'text-slate-500'
                              }
                            >
                              {em.priority}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-medium text-slate-900">{em.senderName}</div>
                            <div className="text-[11px] text-slate-500">{em.senderEmail}</div>
                          </td>
                          <td className="py-3 px-3 max-w-md">
                            <div className="font-semibold text-slate-900 truncate">{em.subject}</div>
                            <div className="text-slate-500 truncate">{em.aiSummary || em.snippet}</div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap text-slate-700">
                            {em.assignedDepartment || 'General'}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap font-medium text-slate-700">
                            {em.approvalStatus === 'pending' ? 'Awaiting Approval' : em.status}
                          </td>
                          <td className="py-3 pl-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatInTimezone(em.receivedAt, workspace.timezone)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* VIEW 3: VOICE-TO-EMAIL */}
          {activeTab === 'voice' && (
            <VoiceToEmailView
              companyName={workspace.companyName}
              defaultLanguage={workspace.transcriptionLanguage || 'English'}
              userRole={userRole}
              accessToken={accessToken}
              onSaveDraft={async ({ to, subject, body }) =>
                handleSaveGmailDraft({ to, subject, body })
              }
              onRequestSend={({ to, subject, body }) =>
                setPendingSend({ to, subject, body })
              }
            />
          )}

          {/* VIEW 4: AI COORDINATOR */}
          {activeTab === 'coordinator' && (
            <CoordinatorChatView
              workspace={workspace}
              emails={emails}
              agents={agents}
              auditLogs={auditLogs}
              onSelectEmail={(em) => setSelectedEmailId(em.emailId)}
            />
          )}

          {/* VIEW 5: GOOGLE DRIVE & REPORTS */}
          {activeTab === 'drive' && (
            <DriveAndReportsView
              workspace={workspace}
              emails={emails}
              auditLogs={auditLogs}
              accessToken={accessToken}
              onRetryFailedDriveSyncs={handleRetryFailedDriveSyncs}
              onExportReportToDrive={handleExportReportToDrive}
            />
          )}

          {/* VIEW 6: ADMIN PANEL */}
          {activeTab === 'admin' && (
            <AdminPanelView
              workspace={workspace}
              userRole={userRole}
              userEmail={user.email || ''}
              accessToken={accessToken}
              emails={emails}
              departments={departments}
              workflows={workflows}
              webhooks={webhooks}
              agents={agents}
              members={members}
              auditLogs={auditLogs}
              onReauthorizeGoogle={handleGoogleSignIn}
              onDisconnectGoogle={handleLogout}
              onToggleKillSwitch={handleToggleKillSwitch}
            />
          )}
        </main>
      </div>

      {/* Email Detail Drawer */}
      <EmailDetailDrawer
        email={selectedEmail}
        workspace={workspace}
        userRole={userRole}
        accessToken={accessToken}
        onClose={() => setSelectedEmailId(null)}
        onRegenerateDraft={handleRegenerateDraft}
        onSaveGmailDraft={(em, subject, body) =>
          handleSaveGmailDraft({ to: em.senderEmail, subject, body, emailRecord: em })
        }
        onRequestSendApproval={(em, subject, body) =>
          setPendingSend({ to: em.senderEmail, subject, body, emailRecord: em })
        }
        onRejectDraft={handleRejectDraft}
        onMarkRead={handleMarkRead}
      />

      {/* Compose Email Modal */}
      <ComposeEmailModal
        open={composeOpen}
        userRole={userRole}
        accessToken={accessToken}
        companyName={workspace.companyName}
        onClose={() => setComposeOpen(false)}
        onSaveDraft={async ({ to, subject, body }) =>
          handleSaveGmailDraft({ to, subject, body })
        }
        onRequestSend={({ to, subject, body }) =>
          setPendingSend({ to, subject, body })
        }
      />

      {/* Mandatory Human Confirmation Modal Before Any Email Send */}
      <ConfirmActionModal
        open={Boolean(pendingSend)}
        title="Confirm Outgoing Gmail Dispatch"
        description="Shield verified your permission. Please confirm the exact recipient and subject before this email is sent from your company Gmail account."
        details={
          pendingSend
            ? [
                { label: 'Recipient (To)', value: pendingSend.to },
                { label: 'Subject', value: pendingSend.subject },
                { label: 'Approval Policy', value: 'Human Confirmed' },
                {
                  label: 'Body Preview',
                  value: pendingSend.body.slice(0, 140) + (pendingSend.body.length > 140 ? '...' : ''),
                },
              ]
            : []
        }
        confirmLabel="Approve & Send Email"
        busy={sendBusy}
        onCancel={() => setPendingSend(null)}
        onConfirm={() => void handleExecuteConfirmedSend()}
      />
    </div>
  );
}
