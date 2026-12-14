import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Send,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { EmailRecord, UserRole, WorkspaceSettings } from '../types';

interface EmailDetailDrawerProps {
  email: EmailRecord | null;
  workspace: WorkspaceSettings;
  userRole: UserRole;
  accessToken: string | null;
  onClose: () => void;
  onRegenerateDraft: (email: EmailRecord, guidance?: string) => Promise<void>;
  onSaveGmailDraft: (email: EmailRecord, subject: string, body: string) => Promise<void>;
  onRequestSendApproval: (email: EmailRecord, subject: string, body: string) => void;
  onRejectDraft: (email: EmailRecord, reason: string) => Promise<void>;
  onMarkRead: (email: EmailRecord) => Promise<void>;
}

export function formatInTimezone(iso?: string, timezone?: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone || 'UTC',
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export const EmailDetailDrawer: React.FC<EmailDetailDrawerProps> = ({
  email,
  workspace,
  userRole,
  accessToken,
  onClose,
  onRegenerateDraft,
  onSaveGmailDraft,
  onRequestSendApproval,
  onRejectDraft,
  onMarkRead,
}) => {
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [guidance, setGuidance] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (email) {
      setDraftSubject(
        email.aiDraftSubject ||
          (email.subject.startsWith('Re:') ? email.subject : `Re: ${email.subject}`)
      );
      setDraftBody(email.aiDraftBody || '');
      setGuidance('');
      setRejectReason('');
      setShowRejectBox(false);
      setFeedback(null);
      if (email.isUnread && userRole !== 'Viewer') {
        void onMarkRead(email);
      }
    }
  }, [email?.emailId]);

  if (!email) return null;

  const canApproveAndSend = ['Super Admin', 'Administrator', 'Manager'].includes(userRole);
  const canEditDraft = userRole !== 'Viewer';
  const isTerminalSent = email.status === 'sent';

  const handleGenerate = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onRegenerateDraft(email, guidance);
      setFeedback('AI draft updated by Response Agent.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Draft generation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraft = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onSaveGmailDraft(email, draftSubject, draftBody);
      setFeedback('Draft saved in Gmail Drafts & Firestore.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not save draft');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!rejectReason.trim()) {
      setFeedback('Please enter a reason before rejecting this draft.');
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await onRejectDraft(email, rejectReason.trim());
      setShowRejectBox(false);
      setFeedback('Draft rejected and logged in Audit Trail.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Rejection failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/40 flex justify-end">
      <div className="bg-white w-full max-w-2xl h-full overflow-y-auto border-l border-slate-200 flex flex-col">
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span
                className={`font-semibold ${
                  email.priority === 'CRITICAL'
                    ? 'text-red-700'
                    : email.priority === 'HIGH'
                    ? 'text-amber-700'
                    : email.priority === 'MEDIUM'
                    ? 'text-blue-700'
                    : 'text-slate-600'
                }`}
              >
                {email.priority}
              </span>
              <span aria-hidden="true">·</span>
              <span>{email.assignedDepartment || 'General'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatInTimezone(email.receivedAt, workspace.timezone)}
              </span>
            </div>
            <h2 className="font-display font-semibold text-base text-slate-900 truncate mt-0.5">
              {email.subject}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
            aria-label="Close email details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 flex-1">
          {/* Shield Security Alerts */}
          {(email.promptInjectionDetected || email.sensitiveContentDetected || email.flaggedForReview) && (
            <div className="p-4 rounded-lg bg-red-50 border border-red-200 space-y-1.5 text-xs text-red-800">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                <span>Shield Security Notice</span>
              </div>
              {email.promptInjectionDetected && (
                <p>Suspicious instruction detected inside incoming email content. Treated strictly as untrusted data.</p>
              )}
              {email.sensitiveContentDetected && (
                <p>Contains financial, legal, or confidential content. Automatic sending is blocked; human approval required.</p>
              )}
              {email.flaggedForReview && (
                <p>Flagged for human verification due to confidence score or policy rules.</p>
              )}
            </div>
          )}

          {/* Metadata Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
            <div>
              <span className="text-slate-500 block">From</span>
              <span className="font-semibold text-slate-900">
                {email.senderName} &lt;{email.senderEmail}&gt;
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">To</span>
              <span className="font-medium text-slate-900">{email.recipientEmail}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Assigned Person</span>
              <span className="font-medium text-slate-900">
                {email.assignedPersonEmail || 'Unassigned'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Suggested Deadline & Confidence</span>
              <span className="font-medium text-slate-900 tabular-nums">
                {email.suggestedDeadline || '24 hours'} ·{' '}
                {Math.round((email.confidenceScore ?? 0.8) * 100)}%
              </span>
            </div>
          </div>

          {/* AI Summary & Reason */}
          <div className="space-y-3 border-b border-slate-100 pb-5">
            <h3 className="text-xs font-semibold text-slate-800">AI Classification & Summary</h3>
            <p className="text-sm text-slate-700 leading-relaxed">
              {email.aiSummary || email.snippet}
            </p>
            <div className="text-xs text-slate-600 space-y-1">
              <div>
                <span className="font-semibold text-slate-800">Reason: </span>
                {email.priorityReason || 'Standard business routing'}
              </div>
              <div>
                <span className="font-semibold text-slate-800">Required Action: </span>
                {email.requiredAction || 'Review and reply if needed'}
              </div>
            </div>
          </div>

          {/* Original Message Body */}
          <div className="space-y-2 border-b border-slate-100 pb-5">
            <h3 className="text-xs font-semibold text-slate-800">Original Email Content</h3>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-700 whitespace-pre-wrap max-h-60 overflow-y-auto leading-relaxed">
              {email.bodyText || email.snippet || 'No message body text.'}
            </div>
          </div>

          {/* 9-Step Workflow History */}
          {email.workflowSteps && email.workflowSteps.length > 0 && (
            <div className="space-y-2.5 border-b border-slate-100 pb-5">
              <h3 className="text-xs font-semibold text-slate-800">Workflow Execution Log</h3>
              <div className="space-y-2">
                {email.workflowSteps.map((s, idx) => (
                  <div key={idx} className="flex items-start justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2 min-w-0">
                      {s.status === 'completed' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : s.status === 'failed' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <span className="font-medium text-slate-900">{s.step}</span>
                        <span className="text-slate-500 ml-2">{s.detail}</span>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                      {formatInTimezone(s.timestamp, workspace.timezone)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Reply Draft & Approval Controls */}
          {email.direction === 'incoming' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-800">
                  Response Agent Draft & Human Approval
                </h3>
                <span className="text-xs font-mono text-slate-500">
                  Status: {email.status} · Approval: {email.approvalStatus}
                </span>
              </div>

              {isTerminalSent ? (
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Reply approved by {email.approvedBy || 'Manager'} and sent on{' '}
                    {formatInTimezone(email.sentAt, workspace.timezone)}.
                  </span>
                </div>
              ) : (
                <>
                  {canEditDraft && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={guidance}
                        onChange={(e) => setGuidance(e.target.value)}
                        placeholder="Optional instruction for Response Agent (e.g., ask for updated delivery date)..."
                        className="flex-1 text-xs border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={handleGenerate}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{draftBody ? 'Regenerate AI Draft' : 'Generate AI Draft'}</span>
                      </button>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <input
                      type="text"
                      value={draftSubject}
                      onChange={(e) => setDraftSubject(e.target.value)}
                      disabled={!canEditDraft}
                      placeholder="Reply Subject"
                      className="w-full text-xs font-medium border border-slate-200 rounded-lg px-3 py-2 disabled:bg-slate-50"
                    />
                    <textarea
                      value={draftBody}
                      onChange={(e) => setDraftBody(e.target.value)}
                      disabled={!canEditDraft}
                      rows={7}
                      placeholder="AI-generated or manual reply draft..."
                      className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2.5 leading-relaxed disabled:bg-slate-50"
                    />
                  </div>

                  {feedback && (
                    <p className="text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                      {feedback}
                    </p>
                  )}

                  {showRejectBox && (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Reason for rejecting AI draft
                      </label>
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="e.g., Incorrect delivery commitment"
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowRejectBox(false)}
                          className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleReject}
                          disabled={busy}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                        >
                          Confirm Rejection
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <div className="flex items-center gap-2">
                      {canEditDraft && (
                        <button
                          type="button"
                          onClick={handleSaveDraft}
                          disabled={busy || !draftBody.trim() || !accessToken}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Save Draft</span>
                        </button>
                      )}
                      {canApproveAndSend && (
                        <button
                          type="button"
                          onClick={() => setShowRejectBox(true)}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject Draft</span>
                        </button>
                      )}
                    </div>

                    {canApproveAndSend ? (
                      <button
                        type="button"
                        onClick={() => onRequestSendApproval(email, draftSubject, draftBody)}
                        disabled={busy || !draftBody.trim() || !accessToken}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Approve & Send via Gmail</span>
                      </button>
                    ) : (
                      <span className="text-xs text-slate-500">
                        Only Managers or Admins can approve and send emails.
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
