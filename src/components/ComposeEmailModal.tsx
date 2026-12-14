import React, { useState } from 'react';
import { FileText, Send, Sparkles, X } from 'lucide-react';
import { UserRole } from '../types';

interface ComposeEmailModalProps {
  open: boolean;
  userRole: UserRole;
  accessToken: string | null;
  companyName: string;
  onClose: () => void;
  onSaveDraft: (params: { to: string; subject: string; body: string }) => Promise<void>;
  onRequestSend: (params: { to: string; subject: string; body: string }) => void;
}

export const ComposeEmailModal: React.FC<ComposeEmailModalProps> = ({
  open,
  userRole,
  accessToken,
  companyName,
  onClose,
  onSaveDraft,
  onRequestSend,
}) => {
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [aiNote, setAiNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  if (!open) return null;

  const canSend = ['Super Admin', 'Administrator', 'Manager'].includes(userRole);

  const handleAiAssist = async () => {
    if (!aiNote.trim() && !body.trim()) {
      setStatusMsg('Enter a short note or rough draft first for AI refinement.');
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/ai/voice-to-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: aiNote.trim() || body.trim(),
          recipientEmail: to.trim(),
          companyName,
          language: 'English',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI assist failed');
      if (!subject.trim()) setSubject(data.subject || '');
      setBody(data.body || '');
      setStatusMsg('Draft polished by Response Agent. Review carefully before saving or sending.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'AI assist failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!to.trim() || !subject.trim() || !body.trim()) {
      setStatusMsg('Recipient, subject, and message body are required.');
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      await onSaveDraft({ to: to.trim(), subject: subject.trim(), body: body.trim() });
      setStatusMsg('Saved to Gmail Drafts and logged.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save draft');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-display font-semibold text-base text-slate-900">Compose Company Email</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
            aria-label="Close compose"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Recipient Email</label>
            <input
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="supplier@vendor.com"
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject line"
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={aiNote}
              onChange={(e) => setAiNote(e.target.value)}
              placeholder="Optional: tell AI what to write (e.g., ask supplier for Q4 invoice status)..."
              className="flex-1 text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
            />
            <button
              type="button"
              onClick={handleAiAssist}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Write</span>
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Message</label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={8}
              placeholder="Write your message..."
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2.5 leading-relaxed"
            />
          </div>

          {statusMsg && (
            <p className="text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
              {statusMsg}
            </p>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
          <button
            type="button"
            onClick={handleSave}
            disabled={busy || !accessToken}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Save as Gmail Draft</span>
          </button>

          {canSend ? (
            <button
              type="button"
              onClick={() => onRequestSend({ to: to.trim(), subject: subject.trim(), body: body.trim() })}
              disabled={busy || !to.trim() || !subject.trim() || !body.trim() || !accessToken}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Review & Send</span>
            </button>
          ) : (
            <span className="text-xs text-slate-500">
              Your role can save drafts; Manager/Admin approval is required to send.
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
