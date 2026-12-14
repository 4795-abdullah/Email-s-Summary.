import React from 'react';
import { ShieldCheck, Mail, FolderCheck, Mic, AlertCircle } from 'lucide-react';

interface SignInGateProps {
  onSignIn: () => void;
  loading: boolean;
  error: string | null;
}

export const SignInGate: React.FC<SignInGateProps> = ({ onSignIn, loading, error }) => {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-6 py-12">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-7 p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-6">
              <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center font-display font-bold text-base">
                R
              </div>
              <span className="font-display font-bold text-lg text-slate-900 tracking-tight">
                RelayDesk AI
              </span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-tight text-balance mb-3">
              Company Email Management & AI Operations Console
            </h1>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed mb-8">
              Connect your company Gmail inbox and Google Drive to automatically classify priority emails, draft safe replies for human approval, compose via voice, and maintain complete audit records.
            </p>

            <div className="space-y-4 mb-8">
              <div className="flex items-start gap-3">
                <Mail className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Shared Gmail Monitoring & Triage</p>
                  <p className="text-xs text-slate-500">Reads incoming messages, assigns Critical/High/Medium/Low priority, and routes to departments.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Shield Approval Gate & Kill Switch</p>
                  <p className="text-xs text-slate-500">Automatic sending stays off by default. Every outgoing reply requires human confirmation.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Mic className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Voice-to-Email & Google Drive Archival</p>
                  <p className="text-xs text-slate-500">Dictate emails hands-free and store organized records in your Company Email Management Drive folders.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100">
            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              onClick={onSignIn}
              disabled={loading}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-3 px-5 py-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-5 h-5 block shrink-0"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{loading ? 'Connecting Google Workspace...' : 'Sign in with Google'}</span>
            </button>

            <p className="mt-3 text-xs text-slate-500">
              Requests permission for Gmail read/compose/send and app-created Google Drive folders only.
            </p>
          </div>
        </div>

        <div className="lg:col-span-5 bg-slate-900 text-slate-100 p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-400 mb-4">Protected Multi-Agent Architecture</p>
            <div className="space-y-3 text-xs">
              {[
                ['Inbox Scout', 'Detects & deduplicates company mail'],
                ['Priority Agent', 'Scores urgency & routes to departments'],
                ['Response Agent', 'Drafts replies without unsafe promises'],
                ['Voice Agent', 'Turns speech into professional drafts'],
                ['Journal Agent', 'Logs metrics & syncs to Google Drive'],
                ['Notification Agent', 'Live alerts for Critical & approvals'],
                ['Shield Agent', 'Blocks unapproved & risky actions'],
                ['AI Coordinator', 'Central manager & Q&A assistant'],
              ].map(([name, desc]) => (
                <div key={name} className="pb-2.5 border-b border-slate-800 last:border-0">
                  <div className="font-semibold text-white">{name}</div>
                  <div className="text-slate-400 mt-0.5">{desc}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-slate-800 flex items-center gap-2 text-xs text-slate-400">
            <FolderCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Zero passwords stored · In-memory session token</span>
          </div>
        </div>
      </div>
    </div>
  );
};
