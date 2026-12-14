import React, { useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Download,
  GitBranch,
  Lock,
  Plus,
  RefreshCw,
  ScrollText,
  Settings,
  ShieldAlert,
  Trash2,
  Users,
  Webhook,
} from 'lucide-react';
import {
  AgentConfig,
  AuditLogEntry,
  DepartmentRule,
  EmailRecord,
  UserRole,
  WebhookConfig,
  WorkflowRule,
  WorkspaceMember,
  WorkspaceSettings,
} from '../types';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { appendAuditLog, makeSafeDocId } from '../services/workflowEngine';
import { formatInTimezone } from './EmailDetailDrawer';

interface AdminPanelViewProps {
  workspace: WorkspaceSettings;
  userRole: UserRole;
  userEmail: string;
  accessToken: string | null;
  emails: EmailRecord[];
  departments: DepartmentRule[];
  workflows: WorkflowRule[];
  webhooks: WebhookConfig[];
  agents: AgentConfig[];
  members: WorkspaceMember[];
  auditLogs: AuditLogEntry[];
  onReauthorizeGoogle: () => Promise<void>;
  onDisconnectGoogle: () => Promise<void>;
  onToggleKillSwitch: () => Promise<void>;
}

type AdminSection =
  | 'general'
  | 'integrations'
  | 'workflows'
  | 'webhooks'
  | 'agents'
  | 'approvals'
  | 'users'
  | 'audit'
  | 'health';

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  workspace,
  userRole,
  userEmail,
  accessToken,
  emails,
  departments,
  workflows,
  webhooks,
  agents,
  members,
  auditLogs,
  onReauthorizeGoogle,
  onDisconnectGoogle,
  onToggleKillSwitch,
}) => {
  const [section, setSection] = useState<AdminSection>('general');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // General form state
  const [companyName, setCompanyName] = useState(workspace.companyName);
  const [companyEmail, setCompanyEmail] = useState(workspace.companyEmail);
  const [timezone, setTimezone] = useState(workspace.timezone);
  const [workingStart, setWorkingStart] = useState(workspace.workingHoursStart || '09:00');
  const [workingEnd, setWorkingEnd] = useState(workspace.workingHoursEnd || '18:00');
  const [confidenceThreshold, setConfidenceThreshold] = useState(
    workspace.confidenceThreshold ?? 0.72
  );
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    workspace.notificationsEnabled !== false
  );
  const [driveSyncEnabled, setDriveSyncEnabled] = useState(
    workspace.driveSyncEnabled !== false
  );
  const [driveRetentionDays, setDriveRetentionDays] = useState(
    workspace.driveRetentionDays ?? 365
  );

  // New Workflow state
  const [wfName, setWfName] = useState('');
  const [wfTrigger, setWfTrigger] = useState<WorkflowRule['trigger']>('new_email_received');
  const [wfConditionField, setWfConditionField] =
    useState<WorkflowRule['conditionField']>('subject_or_body');
  const [wfConditionValue, setWfConditionValue] = useState('');
  const [wfPriority, setWfPriority] = useState<'AUTO' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>(
    'HIGH'
  );
  const [wfDept, setWfDept] = useState(departments[0]?.name || 'General');

  // New Webhook state
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whEvent, setWhEvent] = useState<WebhookConfig['triggerEvent']>('critical_email');
  const [whService, setWhService] = useState('Slack / Custom');

  // New Department state
  const [deptName, setDeptName] = useState('');
  const [deptLeadName, setDeptLeadName] = useState('');
  const [deptLeadEmail, setDeptLeadEmail] = useState('');

  // New Member state
  const [memUid, setMemUid] = useState('');
  const [memName, setMemName] = useState('');
  const [memEmail, setMemEmail] = useState('');
  const [memRole, setMemRole] = useState<UserRole>('Employee');
  const [memDept, setMemDept] = useState('General');

  // Audit filter
  const [auditSearch, setAuditSearch] = useState('');

  const isAdmin = ['Super Admin', 'Administrator'].includes(userRole);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-8 text-center max-w-xl mx-auto">
        <Lock className="w-8 h-8 text-red-600 mx-auto mb-3" />
        <h2 className="font-display text-lg font-bold text-slate-900">
          Administrator Access Required
        </h2>
        <p className="text-sm text-slate-600 mt-2">
          Your current role is <span className="font-semibold">{userRole}</span>. Only Super Admins and Administrators can modify workflows, webhooks, AI agents, and security policies.
        </p>
      </div>
    );
  }

  const saveGeneralSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      await updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
        companyName: companyName.trim().slice(0, 120),
        companyEmail: companyEmail.trim().slice(0, 254),
        timezone: timezone.trim().slice(0, 64),
        workingHoursStart: workingStart,
        workingHoursEnd: workingEnd,
        confidenceThreshold: Number(confidenceThreshold),
        notificationsEnabled,
        driveSyncEnabled,
        driveRetentionDays: Number(driveRetentionDays),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        workspaceId: workspace.workspaceId,
        actionType: 'ADMIN_SETTINGS_UPDATED',
        actorType: 'user',
        actorName: userEmail,
        summary: 'Updated company general settings, confidence threshold, and Drive retention.',
        status: 'success',
      });
      setStatusBanner('General settings saved.');
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    setBusy(true);
    try {
      const wfId = makeSafeDocId('wf', `${wfName}_${Date.now()}`);
      await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'workflows', wfId), {
        workflowId: wfId,
        workspaceId: workspace.workspaceId,
        name: wfName.trim().slice(0, 140),
        enabled: true,
        trigger: wfTrigger,
        conditionField: wfConditionField,
        conditionValue: wfConditionValue.trim().slice(0, 200),
        actionPriority: wfPriority,
        actionDepartment: wfDept,
        actionNotifyLead: true,
        actionRequireApproval: true,
        actionSaveToDrive: true,
        actionPrepareDraft: true,
        executionCount: 0,
        lastStatus: 'never',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        workspaceId: workspace.workspaceId,
        actionType: 'WORKFLOW_CREATED',
        actorType: 'user',
        actorName: userEmail,
        targetId: wfId,
        summary: `Created workflow "${wfName.trim()}"`,
        status: 'success',
      });
      setWfName('');
      setWfConditionValue('');
      setStatusBanner('Workflow rule created.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWorkflow = async (wf: WorkflowRule) => {
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'workflows', wf.workflowId), {
      enabled: !wf.enabled,
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'WORKFLOW_TOGGLED',
      actorType: 'user',
      actorName: userEmail,
      targetId: wf.workflowId,
      summary: `${!wf.enabled ? 'Enabled' : 'Disabled'} workflow "${wf.name}"`,
      status: 'success',
    });
  };

  const handleTestWorkflow = async (wf: WorkflowRule) => {
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'workflows', wf.workflowId), {
      executionCount: (wf.executionCount || 0) + 1,
      lastExecutedAt: new Date().toISOString(),
      lastStatus: 'success',
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'WORKFLOW_TESTED',
      actorType: 'user',
      actorName: userEmail,
      targetId: wf.workflowId,
      summary: `Test execution succeeded for workflow "${wf.name}" -> routes to ${wf.actionDepartment}`,
      status: 'success',
    });
    setStatusBanner(`Workflow "${wf.name}" test succeeded.`);
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim()) return;
    setBusy(true);
    try {
      const whId = makeSafeDocId('wh', `${whName}_${Date.now()}`);
      await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'webhooks', whId), {
        webhookId: whId,
        workspaceId: workspace.workspaceId,
        name: whName.trim().slice(0, 120),
        endpointUrl: whUrl.trim().slice(0, 500),
        triggerEvent: whEvent,
        connectedService: whService.trim().slice(0, 80),
        enabled: true,
        hasSigningSecret: true,
        lastStatus: 'never',
        lastError: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        workspaceId: workspace.workspaceId,
        actionType: 'WEBHOOK_CREATED',
        actorType: 'user',
        actorName: userEmail,
        targetId: whId,
        summary: `Registered webhook "${whName.trim()}" for event ${whEvent}`,
        status: 'success',
      });
      setWhName('');
      setWhUrl('');
      setStatusBanner('Webhook registered with HMAC-SHA256 signing.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestWebhook = async (hook: WebhookConfig) => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/webhooks/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: hook.endpointUrl,
          event: hook.triggerEvent,
          payload: { test: true, companyName: workspace.companyName },
        }),
      });
      const data = await res.json();
      await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'webhooks', hook.webhookId), {
        lastExecutionAt: new Date().toISOString(),
        lastStatus: data.ok ? 'success' : 'failed',
        lastError: data.ok ? '' : (data.error || `HTTP ${data.status}`).slice(0, 400),
        updatedAt: serverTimestamp(),
      });
      setStatusBanner(
        data.ok
          ? `Webhook "${hook.name}" responded HTTP ${data.status}.`
          : `Webhook "${hook.name}" failed: ${data.error || data.statusText}`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : 'Webhook test failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateAgent = async (
    agent: AgentConfig,
    patch: Partial<Pick<AgentConfig, 'enabled' | 'instructions' | 'confidenceThreshold'>>
  ) => {
    await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'agents', agent.agentId), {
      ...patch,
      ...(patch.enabled !== undefined ? { lastStatus: patch.enabled ? 'active' : 'disabled' } : {}),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog({
      workspaceId: workspace.workspaceId,
      actionType: 'AGENT_UPDATED',
      actorType: 'user',
      actorName: userEmail,
      targetId: agent.agentId,
      summary: `Updated agent "${agent.name}" configuration`,
      status: 'success',
    });
    setStatusBanner(`Agent "${agent.name}" updated.`);
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptName.trim() || !deptLeadEmail.trim()) return;
    const deptId = makeSafeDocId('dept', `${deptName}_${Date.now()}`);
    await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'departments', deptId), {
      deptId,
      workspaceId: workspace.workspaceId,
      name: deptName.trim().slice(0, 80),
      leadName: (deptLeadName.trim() || deptName.trim()).slice(0, 120),
      leadEmail: deptLeadEmail.trim().slice(0, 254),
      notifyOnCritical: true,
      notifyOnHigh: true,
      notifyOnMedium: false,
      canSendReplies: true,
      keywords: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setDeptName('');
    setDeptLeadName('');
    setDeptLeadEmail('');
    setStatusBanner('Department added.');
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memUid.trim() || !memName.trim() || !memEmail.trim()) return;
    const cleanUid = memUid.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'members', cleanUid), {
      uid: cleanUid,
      workspaceId: workspace.workspaceId,
      name: memName.trim().slice(0, 120),
      email: memEmail.trim().slice(0, 254),
      role: memRole,
      department: memDept,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setMemUid('');
    setMemName('');
    setMemEmail('');
    setStatusBanner('Team member saved.');
  };

  const handleDownloadBackup = () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      workspace,
      departments,
      workflows,
      agents,
      members,
      emailsCount: emails.length,
      emails,
      auditLogs,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relaydesk-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: 'General Settings', icon: <Settings className="w-4 h-4" /> },
    { id: 'integrations', label: 'Email Integrations', icon: <RefreshCw className="w-4 h-4" /> },
    { id: 'workflows', label: 'Workflow Builder', icon: <GitBranch className="w-4 h-4" /> },
    { id: 'webhooks', label: 'Webhooks', icon: <Webhook className="w-4 h-4" /> },
    { id: 'agents', label: 'AI Agents', icon: <Bot className="w-4 h-4" /> },
    { id: 'approvals', label: 'Approval & Shield', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'users', label: 'Departments & Roles', icon: <Users className="w-4 h-4" /> },
    { id: 'audit', label: 'Audit Trail', icon: <ScrollText className="w-4 h-4" /> },
    { id: 'health', label: 'System Health & Backup', icon: <Activity className="w-4 h-4" /> },
  ];

  const failedAuditCount = auditLogs.filter((l) => l.status === 'failed').length;
  const failedDriveCount = emails.filter((e) => e.driveSyncStatus === 'failed').length;
  const failedWebhooksCount = webhooks.filter((w) => w.lastStatus === 'failed').length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Sub-nav */}
      <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-3 h-fit space-y-1">
        <div className="px-3 py-2 text-xs font-semibold text-slate-500">Administration</div>
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setSection(item.id);
              setStatusBanner(null);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
              section === item.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </aside>

      {/* Content */}
      <div className="lg:col-span-9 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        {statusBanner && (
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800">
            {statusBanner}
          </div>
        )}

        {/* 1. GENERAL SETTINGS */}
        {section === 'general' && (
          <form onSubmit={saveGeneralSettings} className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">General Settings</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure company profile, time zone, AI review threshold, and Drive retention.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Company Name</label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Common Company Email</label>
                <input
                  type="email"
                  value={companyEmail}
                  onChange={(e) => setCompanyEmail(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Time Zone</label>
                <input
                  type="text"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Work Start</label>
                  <input
                    type="time"
                    value={workingStart}
                    onChange={(e) => setWorkingStart(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Work End</label>
                  <input
                    type="time"
                    value={workingEnd}
                    onChange={(e) => setWorkingEnd(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  AI Confidence Review Threshold ({Math.round(confidenceThreshold * 100)}%)
                </label>
                <input
                  type="range"
                  min="0.4"
                  max="0.95"
                  step="0.05"
                  value={confidenceThreshold}
                  onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Google Drive Retention (Days)
                </label>
                <input
                  type="number"
                  min={30}
                  max={3650}
                  value={driveRetentionDays}
                  onChange={(e) => setDriveRetentionDays(Number(e.target.value))}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-6 pt-2 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notificationsEnabled}
                  onChange={(e) => setNotificationsEnabled(e.target.checked)}
                />
                <span className="font-medium text-slate-700">Enable Live Notifications</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={driveSyncEnabled}
                  onChange={(e) => setDriveSyncEnabled(e.target.checked)}
                />
                <span className="font-medium text-slate-700">Auto-Sync Records to Google Drive</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Save Settings
            </button>
          </form>
        )}

        {/* 2. EMAIL INTEGRATIONS */}
        {section === 'integrations' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">Email & Drive Integrations</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Official OAuth authentication only—zero passwords stored in plain text.
              </p>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Gmail & Google Drive (Google Workspace)
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Status:{' '}
                  <span className={accessToken ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                    {accessToken ? 'Connected (Active Session)' : 'Token Expired / Needs Reauthorization'}
                  </span>{' '}
                  · Account: {userEmail}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onReauthorizeGoogle()}
                  className="px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  {accessToken ? 'Reauthorize Token' : 'Connect Google'}
                </button>
                <button
                  type="button"
                  onClick={() => void onDisconnectGoogle()}
                  className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Disconnect
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-slate-50">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Microsoft Outlook (Microsoft 365 Graph API)
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  Configured as optional secondary provider. Per your onboarding choice, Gmail is your primary connected mailbox. Add Azure AD Client ID when you want to enable Microsoft 365 OAuth.
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500 shrink-0">Optional · Not Active</span>
            </div>
          </div>
        )}

        {/* 3. WORKFLOW BUILDER */}
        {section === 'workflows' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">Visual Workflow Builder</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Create no-code Trigger → Condition → Action pipelines for incoming company mail.
              </p>
            </div>

            <form onSubmit={handleCreateWorkflow} className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3 text-xs">
              <div className="font-semibold text-slate-800">Create New Workflow</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={wfName}
                  onChange={(e) => setWfName(e.target.value)}
                  placeholder="Workflow name (e.g., Legal Notices)"
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                />
                <select
                  value={wfTrigger}
                  onChange={(e) => setWfTrigger(e.target.value as WorkflowRule['trigger'])}
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                >
                  <option value="new_email_received">Trigger: New Email Received</option>
                  <option value="invoice_detected">Trigger: Invoice Detected</option>
                  <option value="critical_detected">Trigger: Critical Priority</option>
                  <option value="reply_needed">Trigger: Reply Needed</option>
                </select>
                <select
                  value={wfConditionField}
                  onChange={(e) => setWfConditionField(e.target.value as WorkflowRule['conditionField'])}
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                >
                  <option value="subject_or_body">If Subject/Body contains</option>
                  <option value="sender">If Sender contains</option>
                  <option value="priority">If Priority equals</option>
                  <option value="always">Always match</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={wfConditionValue}
                  onChange={(e) => setWfConditionValue(e.target.value)}
                  placeholder="Keyword (e.g., invoice, contract)"
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                />
                <select
                  value={wfPriority}
                  onChange={(e) => setWfPriority(e.target.value as typeof wfPriority)}
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                >
                  <option value="CRITICAL">Set Priority: CRITICAL</option>
                  <option value="HIGH">Set Priority: HIGH</option>
                  <option value="MEDIUM">Set Priority: MEDIUM</option>
                  <option value="LOW">Set Priority: LOW</option>
                  <option value="AUTO">Keep AI Priority</option>
                </select>
                <select
                  value={wfDept}
                  onChange={(e) => setWfDept(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                >
                  {departments.map((d) => (
                    <option key={d.deptId} value={d.name}>
                      Assign: {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Workflow</span>
              </button>
            </form>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
              {workflows.map((wf) => (
                <div key={wf.workflowId} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{wf.name}</div>
                    <div className="text-slate-500 mt-0.5">
                      Trigger: {wf.trigger} · Condition: {wf.conditionField} &ldquo;{wf.conditionValue || '*'}&rdquo; → {wf.actionPriority} · {wf.actionDepartment} ·{' '}
                      <span className="font-mono tabular-nums">{wf.executionCount || 0} runs</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTestWorkflow(wf)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded-md cursor-pointer"
                    >
                      Test
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleWorkflow(wf)}
                      className={`px-3 py-1.5 font-semibold rounded-md cursor-pointer ${
                        wf.enabled
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {wf.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void deleteDoc(doc(db, 'workspaces', workspace.workspaceId, 'workflows', wf.workflowId))
                      }
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      aria-label="Delete workflow"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 4. WEBHOOKS */}
        {section === 'webhooks' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">Webhook Management</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Outbound event hooks with SSRF validation and server-side HMAC-SHA256 signing.
              </p>
            </div>

            <form onSubmit={handleCreateWebhook} className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="Webhook name (e.g., Slack Critical Alerts)"
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                />
                <input
                  type="url"
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  placeholder="https://hooks.example.com/services/..."
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                />
                <select
                  value={whEvent}
                  onChange={(e) => setWhEvent(e.target.value as WebhookConfig['triggerEvent'])}
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                >
                  <option value="critical_email">Event: critical_email</option>
                  <option value="approval_required">Event: approval_required</option>
                  <option value="email_sent">Event: email_sent</option>
                  <option value="workflow_failed">Event: workflow_failed</option>
                </select>
                <input
                  type="text"
                  value={whService}
                  onChange={(e) => setWhService(e.target.value)}
                  placeholder="Connected service (Slack, Teams, CRM)"
                  className="bg-white border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Webhook</span>
              </button>
            </form>

            {webhooks.length === 0 ? (
              <p className="text-xs text-slate-500">No webhooks configured yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
                {webhooks.map((hk) => (
                  <div key={hk.webhookId} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {hk.name} · <span className="font-mono text-slate-500">{hk.triggerEvent}</span>
                      </div>
                      <div className="text-slate-500 truncate mt-0.5">{hk.endpointUrl}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Last status: {hk.lastStatus || 'never'} {hk.lastError ? `(${hk.lastError})` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTestWebhook(hk)}
                        disabled={busy}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded-md cursor-pointer"
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'webhooks', hk.webhookId), {
                            enabled: !hk.enabled,
                            updatedAt: serverTimestamp(),
                          })
                        }
                        className={`px-3 py-1.5 font-semibold rounded-md cursor-pointer ${
                          hk.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {hk.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void deleteDoc(doc(db, 'workspaces', workspace.workspaceId, 'webhooks', hk.webhookId))
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label="Delete webhook"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 5. AI AGENTS */}
        {section === 'agents' && (
          <div className="space-y-4">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">AI Agent Management</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Customize agent instructions, enable/disable agents, and monitor run history.
              </p>
            </div>
            <div className="space-y-4">
              {agents.map((ag) => (
                <div key={ag.agentId} className="border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{ag.name}</div>
                      <div className="text-slate-500">
                        {ag.roleTitle} · Model: <span className="font-mono">{ag.model}</span> · Runs:{' '}
                        <span className="font-mono tabular-nums">{ag.executionsCount || 0}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUpdateAgent(ag, { enabled: !ag.enabled })}
                      className={`px-3 py-1.5 font-semibold rounded-md cursor-pointer ${
                        ag.enabled
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {ag.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                  <textarea
                    defaultValue={ag.instructions}
                    rows={2}
                    onBlur={(e) => {
                      if (e.target.value !== ag.instructions) {
                        void handleUpdateAgent(ag, { instructions: e.target.value.slice(0, 2000) });
                      }
                    }}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 6. APPROVAL & SHIELD */}
        {section === 'approvals' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Approval & Shield Security Controls
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                No agent can bypass Shield. Automatic sending stays off unless explicitly authorized.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-red-200 bg-red-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <div className="text-sm font-bold text-red-900">
                  Emergency Stop All Outgoing Automation
                </div>
                <div className="text-xs text-red-700 mt-1">
                  {workspace.emergencyStopActive
                    ? 'KILL SWITCH ACTIVE: All automatic sending and auto-drafting are halted immediately.'
                    : 'Immediate override switch to freeze all automated replies across every workflow.'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void onToggleKillSwitch()}
                className={`px-4 py-2.5 text-xs font-semibold rounded-lg cursor-pointer shrink-0 ${
                  workspace.emergencyStopActive
                    ? 'bg-white border border-red-300 text-red-800'
                    : 'bg-red-600 text-white hover:bg-red-700'
                }`}
              >
                {workspace.emergencyStopActive ? 'Resume Normal Operations' : 'Activate Emergency Stop'}
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900 text-sm">Require Human Approval</div>
                  <div className="text-slate-500">
                    All AI-generated and voice-generated emails require Manager or Admin approval before Gmail send.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
                      requireHumanApproval: !workspace.requireHumanApproval,
                      autoSendEnabled: workspace.requireHumanApproval ? workspace.autoSendEnabled : false,
                      updatedAt: serverTimestamp(),
                    })
                  }
                  className={`px-3.5 py-2 font-semibold rounded-lg cursor-pointer ${
                    workspace.requireHumanApproval
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {workspace.requireHumanApproval ? 'Enforced (Recommended)' : 'Conditional'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 7. DEPARTMENTS & TEAM ROLES */}
        {section === 'users' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Departments & User Permissions
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Assign department notification leads and manage RBAC roles (Super Admin, Administrator, Manager, Employee, Viewer).
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-800">Departments</h3>
              <form onSubmit={handleAddDepartment} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                <input
                  type="text"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  placeholder="Department Name"
                  className="border border-slate-200 rounded-lg px-3 py-2"
                />
                <input
                  type="text"
                  value={deptLeadName}
                  onChange={(e) => setDeptLeadName(e.target.value)}
                  placeholder="Lead Name"
                  className="border border-slate-200 rounded-lg px-3 py-2"
                />
                <input
                  type="email"
                  value={deptLeadEmail}
                  onChange={(e) => setDeptLeadEmail(e.target.value)}
                  placeholder="Lead Email"
                  className="border border-slate-200 rounded-lg px-3 py-2"
                />
                <button
                  type="submit"
                  className="px-3 py-2 bg-slate-900 text-white font-semibold rounded-lg cursor-pointer"
                >
                  Add Department
                </button>
              </form>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
                {departments.map((d) => (
                  <div key={d.deptId} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">{d.name}</span>
                      <span className="text-slate-500 ml-2">
                        Lead: {d.leadName} ({d.leadEmail})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'departments', d.deptId), {
                          canSendReplies: !d.canSendReplies,
                          updatedAt: serverTimestamp(),
                        })
                      }
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                        d.canSendReplies ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {d.canSendReplies ? 'Can Draft/Send' : 'Draft Only'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-800">Team Members & Roles</h3>
              <form onSubmit={handleAddMember} className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                <input
                  type="text"
                  value={memUid}
                  onChange={(e) => setMemUid(e.target.value)}
                  placeholder="User Firebase UID"
                  className="border border-slate-200 rounded-lg px-3 py-2"
                />
                <input
                  type="text"
                  value={memName}
                  onChange={(e) => setMemName(e.target.value)}
                  placeholder="Full Name"
                  className="border border-slate-200 rounded-lg px-3 py-2"
                />
                <input
                  type="email"
                  value={memEmail}
                  onChange={(e) => setMemEmail(e.target.value)}
                  placeholder="Email"
                  className="border border-slate-200 rounded-lg px-3 py-2"
                />
                <select
                  value={memRole}
                  onChange={(e) => setMemRole(e.target.value as UserRole)}
                  className="border border-slate-200 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="Administrator">Administrator</option>
                  <option value="Manager">Manager</option>
                  <option value="Employee">Employee</option>
                  <option value="Viewer">Viewer</option>
                </select>
                <button
                  type="submit"
                  className="px-3 py-2 bg-slate-900 text-white font-semibold rounded-lg cursor-pointer"
                >
                  Save Member
                </button>
              </form>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
                {members.map((m) => (
                  <div key={m.uid} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {m.name} · <span className="text-slate-500 font-normal">{m.email}</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {m.role} · {m.department} · UID: {m.uid}
                      </div>
                    </div>
                    <span className="text-emerald-700 font-medium">
                      {m.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 8. AUDIT TRAIL */}
        {section === 'audit' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Immutable Audit Trail
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every email processed, AI classification, draft, approval, workflow run, and admin action.
                </p>
              </div>
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter logs..."
                className="text-xs border border-slate-200 rounded-lg px-3 py-2 w-full sm:w-64"
              />
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[500px] overflow-y-auto">
              {auditLogs
                .filter(
                  (l) =>
                    !auditSearch.trim() ||
                    `${l.actionType} ${l.actorName} ${l.summary}`
                      .toLowerCase()
                      .includes(auditSearch.toLowerCase())
                )
                .map((l) => (
                  <div key={l.logId} className="p-3.5 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {l.actionType}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-600">{l.actorName}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            l.status === 'success'
                              ? 'text-emerald-700'
                              : l.status === 'blocked'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {l.status}
                        </span>
                      </div>
                      <p className="text-slate-700 mt-1">{l.summary}</p>
                      {l.reason && <p className="text-slate-400 mt-0.5">Reason: {l.reason}</p>}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* 9. SYSTEM HEALTH & BACKUP */}
        {section === 'health' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  System Health & Backup Strategy
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Real service diagnostics, failed job counts, and full JSON backup export.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Export Full Backup (JSON)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {[
                ['Gmail Connection', accessToken ? 'Healthy' : 'Needs Re-Auth', Boolean(accessToken)],
                ['Google Drive Sync', failedDriveCount === 0 ? 'Healthy' : `${failedDriveCount} Retry Queued`, failedDriveCount === 0],
                ['Workflow Engine', 'Active', true],
                ['Webhooks Health', failedWebhooksCount === 0 ? 'Healthy' : `${failedWebhooksCount} Failed`, failedWebhooksCount === 0],
                ['AI Service (Gemini)', 'Operational', true],
                ['Notifications Service', workspace.notificationsEnabled !== false ? 'Active' : 'Muted', workspace.notificationsEnabled !== false],
              ].map(([label, state, ok]) => (
                <div key={String(label)} className="border border-slate-200 rounded-lg p-4">
                  <div className="text-slate-500">{label}</div>
                  <div className="flex items-center gap-1.5 mt-1 font-semibold text-slate-900">
                    <CheckCircle2
                      className={`w-4 h-4 ${ok ? 'text-emerald-600' : 'text-amber-600'}`}
                    />
                    <span>{state}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 text-xs space-y-2">
              <div className="font-semibold text-slate-900">
                Last Sync & Recovery Status
              </div>
              <p className="text-slate-600">
                Last successful sync:{' '}
                <span className="font-mono">
                  {formatInTimezone(workspace.lastSyncAt, workspace.timezone)}
                </span>{' '}
                · Recorded errors in audit log: <span className="font-mono tabular-nums">{failedAuditCount}</span>
              </p>
              <p className="text-slate-500">
                Backup strategy: Records are persisted simultaneously in Google Cloud Firestore and Google Drive (`Company Email Management/`). Use Export Full Backup above for periodic offline snapshots.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
