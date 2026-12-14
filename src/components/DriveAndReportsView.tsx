import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  Play,
  RefreshCw,
} from 'lucide-react';
import { AuditLogEntry, EmailRecord, WorkspaceSettings } from '../types';
import {
  AUTOMATION_COMPARISON_MATRIX,
  STRESS_TEST_SCENARIOS,
} from '../services/stressTestRunner';
import { listAppDriveFiles } from '../services/googleWorkspace';

interface DriveAndReportsViewProps {
  workspace: WorkspaceSettings;
  emails: EmailRecord[];
  auditLogs: AuditLogEntry[];
  accessToken: string | null;
  onRetryFailedDriveSyncs: () => Promise<{ synced: number; failed: number }>;
  onExportReportToDrive: (reportType: 'daily' | 'weekly') => Promise<string>;
}

const FOLDER_STRUCTURE = [
  'Company Email Management/',
  '  Incoming Emails/',
  '    Critical/',
  '    High/',
  '    Medium/',
  '    Low/',
  '  Outgoing Emails/',
  '  Daily Reports/',
  '  Weekly Reports/',
  '  AI Summaries/',
  '  Approval Records/',
  '  Audit Logs/',
];

export const DriveAndReportsView: React.FC<DriveAndReportsViewProps> = ({
  workspace,
  emails,
  auditLogs,
  accessToken,
  onRetryFailedDriveSyncs,
  onExportReportToDrive,
}) => {
  const [driveFiles, setDriveFiles] = useState<
    Array<{ id: string; name: string; mimeType: string; modifiedTime?: string }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [stressResults, setStressResults] = useState<
    Array<{ id: number; passed: boolean; detail: string }>
  >([]);

  const failedDriveEmails = emails.filter((e) => e.driveSyncStatus === 'failed');
  const syncedDriveEmails = emails.filter((e) => e.driveSyncStatus === 'synced');

  const handleLoadDriveFiles = async () => {
    if (!accessToken) {
      setStatusMsg('Connect Google Workspace first to browse Drive records.');
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const files = await listAppDriveFiles(accessToken, 25);
      setDriveFiles(files);
      setStatusMsg(`Loaded ${files.length} app-managed Drive items.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Drive browse failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRetrySync = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await onRetryFailedDriveSyncs();
      setStatusMsg(`Drive retry finished: ${res.synced} synced, ${res.failed} remaining failed.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setBusy(false);
    }
  };

  const handleExportReport = async (type: 'daily' | 'weekly') => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const fileId = await onExportReportToDrive(type);
      setStatusMsg(
        `${type === 'daily' ? 'Daily' : 'Weekly'} report saved to Google Drive (File ID: ${fileId}).`
      );
      if (accessToken) {
        const files = await listAppDriveFiles(accessToken, 25);
        setDriveFiles(files);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Report export failed');
    } finally {
      setBusy(false);
    }
  };

  const runAllStressTests = () => {
    const results = STRESS_TEST_SCENARIOS.map((s) => {
      const check = s.verify({ workspace, emails });
      return { id: s.id, passed: check.passed, detail: check.detail };
    });
    setStressResults(results);
  };

  return (
    <div className="space-y-6">
      {/* Google Drive & Report Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Google Drive Records & Reports
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Structured archival inside <span className="font-mono">Company Email Management/</span> with automatic retry on temporary Drive outages.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadDriveFiles}
              disabled={busy || !accessToken}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Browse Drive Files</span>
            </button>
            <button
              type="button"
              onClick={handleRetrySync}
              disabled={busy || !accessToken || failedDriveEmails.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry Failed ({failedDriveEmails.length})</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportReport('daily')}
              disabled={busy || !accessToken}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Save Daily Report</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportReport('weekly')}
              disabled={busy || !accessToken}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Save Weekly Report</span>
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800">
            {statusMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 border border-slate-200 rounded-lg p-4 bg-slate-50">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-slate-800">Folder Hierarchy</span>
              <span className="text-[11px] font-mono text-slate-500">
                Retention: {workspace.driveRetentionDays ?? 365}d
              </span>
            </div>
            <pre className="font-mono text-xs text-slate-700 leading-relaxed overflow-x-auto">
              {FOLDER_STRUCTURE.join('\n')}
            </pre>
            <div className="mt-4 pt-3 border-t border-slate-200 grid grid-cols-3 gap-2 text-xs">
              <div>
                <span className="text-slate-500 block">Synced</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                  {syncedDriveEmails.length}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Failed Queue</span>
                <span className="font-mono font-semibold text-red-700 tabular-nums">
                  {failedDriveEmails.length}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Audit Logs</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {auditLogs.length}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 border border-slate-200 rounded-lg p-4">
            <div className="text-xs font-semibold text-slate-800 mb-3">
              Recent App-Managed Google Drive Files
            </div>
            {driveFiles.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Click &ldquo;Browse Drive Files&rdquo; to inspect synced folders and reports stored in your Google Drive.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {driveFiles.map((f) => (
                  <div key={f.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{f.name}</div>
                      <div className="font-mono text-[11px] text-slate-400 truncate">
                        {f.mimeType === 'application/vnd.google-apps.folder' ? 'Folder' : 'JSON Record'} · {f.id}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                      {f.modifiedTime ? new Date(f.modifiedTime).toLocaleDateString() : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Automation Priority Scoring Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Automation Rollout & Risk Matrix (1–5 Scale)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Highest-value, lowest-risk capabilities run first; automatic sending stays disabled until explicitly authorized.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">Automation Area</th>
                <th className="py-2.5 px-3 font-semibold text-right">Time Saved</th>
                <th className="py-2.5 px-3 font-semibold text-right">Value</th>
                <th className="py-2.5 px-3 font-semibold text-right">Risk</th>
                <th className="py-2.5 px-3 font-semibold text-right">Difficulty</th>
                <th className="py-2.5 px-3 font-semibold text-right">Cost</th>
                <th className="py-2.5 pl-4 font-semibold">Implementation Order</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {AUTOMATION_COMPARISON_MATRIX.map((row) => (
                <tr key={row.area}>
                  <td className="py-3 pr-4 font-medium text-slate-900">{row.area}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">{row.timeSaved}/5</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">{row.businessValue}/5</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">{row.risk}/5</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">{row.difficulty}/5</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">{row.runningCost}/5</td>
                  <td className="py-3 pl-4 text-slate-600">{row.plainEnglishNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 18-Scenario Stress Test Verification Suite */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Pre-Production Stress Test Verification (18 Scenarios)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Verifies duplicate protection, prompt injection shielding, expired tokens, Drive outages, RBAC blocks, and crash recovery.
            </p>
          </div>
          <button
            type="button"
            onClick={runAllStressTests}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run All 18 Checks</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold">#</th>
                <th className="py-2 px-3 font-semibold">Scenario</th>
                <th className="py-2 px-3 font-semibold">Blocked?</th>
                <th className="py-2 px-3 font-semibold">System Action & Recovery</th>
                <th className="py-2 pl-3 font-semibold">Live Verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {STRESS_TEST_SCENARIOS.map((sc) => {
                const res = stressResults.find((r) => r.id === sc.id);
                return (
                  <tr key={sc.id}>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500">{sc.id}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{sc.scenario}</div>
                      <div className="text-[11px] text-slate-500">{sc.whatHappened}</div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={sc.blocked ? 'text-red-700 font-semibold' : 'text-slate-600'}>
                        {sc.blocked ? 'Blocked' : 'Handled'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-md">
                      <div>{sc.systemAction}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{sc.recovery}</div>
                    </td>
                    <td className="py-2.5 pl-3">
                      {res ? (
                        <div className="flex items-start gap-1.5">
                          {res.passed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          )}
                          <span className="text-[11px] text-slate-700">{res.detail}</span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">Not run yet</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
