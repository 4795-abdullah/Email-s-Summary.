import React, { useState } from 'react';
import { Bot, SendHorizontal, ShieldCheck } from 'lucide-react';
import { AgentConfig, AuditLogEntry, EmailRecord, WorkspaceSettings } from '../types';

interface CoordinatorChatViewProps {
  workspace: WorkspaceSettings;
  emails: EmailRecord[];
  agents: AgentConfig[];
  auditLogs: AuditLogEntry[];
  onSelectEmail: (email: EmailRecord) => void;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'coordinator';
  text: string;
  timestamp: string;
}

const SAMPLE_PROMPTS = [
  'How many emails did we receive today?',
  'Show me all critical emails.',
  'Which emails are waiting for management approval?',
  "Summarize today's incoming emails.",
  'Did the Accounts Department receive any invoices?',
  'Show me all emails that have not received a response.',
  'Prepare a reply to the latest supplier email.',
];

export const CoordinatorChatView: React.FC<CoordinatorChatViewProps> = ({
  workspace,
  emails,
  agents,
  auditLogs,
  onSelectEmail,
}) => {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: 'welcome',
      role: 'coordinator',
      text: `I am the AI Coordinator for ${workspace.companyName}. Ask me anything about today's incoming emails, critical alerts, pending approvals, department workload, or draft preparation—every answer is grounded strictly in your actual synced records.`,
      timestamp: new Date().toLocaleTimeString(),
    },
  ]);

  const buildRecordsSnapshot = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayEmails = emails.filter((e) => (e.receivedAt || '').startsWith(todayStr));
    return {
      companyName: workspace.companyName,
      timezone: workspace.timezone,
      autoSendEnabled: workspace.autoSendEnabled,
      requireHumanApproval: workspace.requireHumanApproval,
      emergencyStopActive: workspace.emergencyStopActive,
      totalRecordsCount: emails.length,
      todayReceivedCount: todayEmails.filter((e) => e.direction === 'incoming').length,
      todaySentCount: todayEmails.filter((e) => e.direction === 'outgoing' || e.status === 'sent').length,
      criticalEmails: emails
        .filter((e) => e.priority === 'CRITICAL')
        .slice(0, 15)
        .map((e) => ({
          subject: e.subject,
          from: `${e.senderName} <${e.senderEmail}>`,
          receivedAt: e.receivedAt,
          department: e.assignedDepartment,
          summary: e.aiSummary,
          status: e.status,
        })),
      pendingApprovals: emails
        .filter((e) => e.approvalStatus === 'pending' || e.status === 'awaiting_approval')
        .slice(0, 15)
        .map((e) => ({
          subject: e.subject,
          from: e.senderEmail,
          department: e.assignedDepartment,
          draftSubject: e.aiDraftSubject,
        })),
      unansweredEmails: emails
        .filter((e) => e.direction === 'incoming' && e.status !== 'sent' && e.status !== 'completed')
        .slice(0, 20)
        .map((e) => ({
          subject: e.subject,
          from: e.senderEmail,
          priority: e.priority,
          department: e.assignedDepartment,
          receivedAt: e.receivedAt,
        })),
      recentEmails: emails.slice(0, 25).map((e) => ({
        subject: e.subject,
        senderName: e.senderName,
        senderEmail: e.senderEmail,
        direction: e.direction,
        priority: e.priority,
        department: e.assignedDepartment,
        summary: e.aiSummary,
        status: e.status,
        receivedAt: e.receivedAt,
      })),
      recentErrors: auditLogs
        .filter((l) => l.status === 'failed' || l.status === 'blocked')
        .slice(0, 10)
        .map((l) => ({ action: l.actionType, summary: l.summary, status: l.status })),
    };
  };

  const askCoordinator = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || busy) return;

    const userTurn: ChatTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toLocaleTimeString(),
    };
    setTurns((prev) => [...prev, userTurn]);
    setQuestion('');
    setBusy(true);

    try {
      const res = await fetch('/api/ai/coordinator', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          recordsContext: buildRecordsSnapshot(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Coordinator error');

      setTurns((prev) => [
        ...prev,
        {
          id: `c_${Date.now()}`,
          role: 'coordinator',
          text: data.answer,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
    } catch (err) {
      setTurns((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'coordinator',
          text: `Error reaching AI Coordinator: ${
            err instanceof Error ? err.message : 'Unknown error'
          }`,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const criticalEmails = emails.filter((e) => e.priority === 'CRITICAL').slice(0, 4);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl flex flex-col h-[680px] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Bot className="w-5 h-5 text-blue-600" />
            <div>
              <h1 className="font-display font-semibold text-base text-slate-900">
                AI Coordinator Assistant
              </h1>
              <p className="text-xs text-slate-500">
                Grounded strictly in {emails.length} synced email records
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-emerald-700">
            <ShieldCheck className="w-4 h-4" />
            <span>Read-only · Zero auto-send</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {turns.map((t) => (
            <div
              key={t.id}
              className={`flex flex-col ${t.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  t.role === 'user'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-800'
                }`}
              >
                {t.text}
              </div>
              <span className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                {t.role === 'user' ? 'You' : 'AI Coordinator'} · {t.timestamp}
              </span>
            </div>
          ))}
          {busy && (
            <div className="text-xs text-slate-500 italic">
              Coordinator is querying synced mailbox records...
            </div>
          )}
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => void askCoordinator(p)}
                disabled={busy}
                className="text-xs px-2.5 py-1 bg-white border border-slate-200 hover:border-slate-300 rounded-md text-slate-700 transition-colors cursor-pointer"
              >
                {p}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askCoordinator(question);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask the AI Coordinator about emails, approvals, invoices, or drafts..."
              className="flex-1 text-sm bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={busy || !question.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <SendHorizontal className="w-4 h-4" />
              <span>Ask</span>
            </button>
          </form>
        </div>
      </div>

      {/* Right Rail: Agent Status & Quick Critical Jumps */}
      <div className="lg:col-span-4 space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-900 mb-3">
            Specialized Agent Team ({agents.filter((a) => a.enabled).length}/{agents.length} Active)
          </h2>
          <div className="divide-y divide-slate-100">
            {agents.map((ag) => (
              <div key={ag.agentId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{ag.name}</div>
                  <div className="text-slate-500 truncate">{ag.roleTitle}</div>
                </div>
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    ag.enabled ? 'text-emerald-700' : 'text-slate-400'
                  }`}
                >
                  {ag.enabled ? `${ag.executionsCount ?? 0} runs` : 'Disabled'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-900 mb-3">
            Critical Items Needing Attention
          </h2>
          {criticalEmails.length === 0 ? (
            <p className="text-xs text-slate-500">No critical emails recorded.</p>
          ) : (
            <div className="space-y-2.5">
              {criticalEmails.map((em) => (
                <button
                  key={em.emailId}
                  type="button"
                  onClick={() => onSelectEmail(em)}
                  className="w-full text-left p-3 rounded-lg bg-red-50 border border-red-200 hover:bg-red-100/70 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-red-900 truncate">{em.subject}</div>
                  <div className="text-[11px] text-red-700 mt-0.5 truncate">
                    {em.senderName} · {em.assignedDepartment}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
