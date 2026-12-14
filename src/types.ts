export type PriorityLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type EmailStatus =
  | 'received'
  | 'classified'
  | 'awaiting_approval'
  | 'approved'
  | 'sent'
  | 'rejected'
  | 'completed'
  | 'error';

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'blocked'
  | 'not_required';

export type DriveSyncStatus = 'synced' | 'pending' | 'failed' | 'disabled';

export type UserRole =
  | 'Super Admin'
  | 'Administrator'
  | 'Manager'
  | 'Employee'
  | 'Viewer';

export interface WorkflowStepRecord {
  step: string;
  status: 'completed' | 'skipped' | 'failed' | 'pending';
  timestamp: string;
  detail: string;
}

export interface EmailRecord {
  emailId: string;
  workspaceId: string;
  gmailMessageId: string;
  threadId?: string;
  direction: 'incoming' | 'outgoing';
  senderName?: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  snippet?: string;
  bodyText?: string;
  receivedAt?: string;
  isUnread?: boolean;
  priority: PriorityLevel;
  priorityReason?: string;
  aiSummary?: string;
  requiredAction?: string;
  assignedDepartment?: string;
  assignedPersonEmail?: string;
  suggestedDeadline?: string;
  confidenceScore?: number;
  flaggedForReview?: boolean;
  promptInjectionDetected?: boolean;
  sensitiveContentDetected?: boolean;
  status: EmailStatus;
  approvalStatus: ApprovalStatus;
  approvedBy?: string;
  rejectionReason?: string;
  aiDraftSubject?: string;
  aiDraftBody?: string;
  gmailDraftId?: string;
  sentAt?: string;
  responseTimeMinutes?: number;
  driveFileId?: string;
  driveSyncStatus?: DriveSyncStatus;
  driveSyncError?: string;
  workflowSteps?: WorkflowStepRecord[];
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceSettings {
  workspaceId: string;
  ownerId: string;
  companyName: string;
  companyEmail: string;
  timezone: string;
  workingHoursStart?: string;
  workingHoursEnd?: string;
  autoSendEnabled: boolean;
  requireHumanApproval: boolean;
  emergencyStopActive: boolean;
  aiModel?: string;
  confidenceThreshold?: number;
  transcriptionLanguage?: string;
  notificationsEnabled?: boolean;
  dailyDigestTime?: string;
  driveSyncEnabled?: boolean;
  driveRetentionDays?: number;
  driveRootFolderId?: string;
  outlookStatus?: 'not_configured' | 'ready_for_oauth';
  lastSyncAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DepartmentRule {
  deptId: string;
  workspaceId: string;
  name: string;
  leadName: string;
  leadEmail: string;
  notifyOnCritical?: boolean;
  notifyOnHigh?: boolean;
  notifyOnMedium?: boolean;
  canSendReplies: boolean;
  keywords?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowRule {
  workflowId: string;
  workspaceId: string;
  name: string;
  enabled: boolean;
  trigger: 'new_email_received' | 'critical_detected' | 'invoice_detected' | 'reply_needed';
  conditionField: 'subject_or_body' | 'sender' | 'priority' | 'always';
  conditionValue?: string;
  actionPriority?: 'AUTO' | PriorityLevel;
  actionDepartment?: string;
  actionNotifyLead?: boolean;
  actionRequireApproval?: boolean;
  actionSaveToDrive?: boolean;
  actionPrepareDraft?: boolean;
  executionCount?: number;
  lastExecutedAt?: string;
  lastStatus?: 'success' | 'failed' | 'never';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebhookConfig {
  webhookId: string;
  workspaceId: string;
  name: string;
  endpointUrl: string;
  triggerEvent: 'critical_email' | 'approval_required' | 'email_sent' | 'workflow_failed';
  connectedService?: string;
  enabled: boolean;
  hasSigningSecret?: boolean;
  lastExecutionAt?: string;
  lastStatus?: 'success' | 'failed' | 'never';
  lastError?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AgentConfig {
  agentId: string;
  workspaceId: string;
  agentKey: string;
  name: string;
  roleTitle?: string;
  enabled: boolean;
  instructions: string;
  model: string;
  confidenceThreshold?: number;
  executionsCount?: number;
  lastRunAt?: string;
  lastStatus?: 'active' | 'idle' | 'error' | 'disabled';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceMember {
  uid: string;
  workspaceId: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationItem {
  notifId: string;
  workspaceId: string;
  title: string;
  message: string;
  severity: 'critical' | 'high' | 'info' | 'error';
  emailDocId?: string;
  targetDepartment?: string;
  read: boolean;
  dedupKey: string;
  createdAt?: unknown;
}

export interface AuditLogEntry {
  logId: string;
  workspaceId: string;
  actionType: string;
  actorType: 'user' | 'agent' | 'system';
  actorName: string;
  targetId?: string;
  summary: string;
  reason?: string;
  status: 'success' | 'blocked' | 'failed';
  timestamp?: unknown;
}

export interface ClassificationResult {
  priority: PriorityLevel;
  reason: string;
  summary: string;
  requiredAction: string;
  suggestedDepartment: string;
  suggestedDeadline: string;
  confidenceScore: number;
  promptInjectionDetected: boolean;
  sensitiveContentDetected: boolean;
  needsReply: boolean;
}

export interface DraftReplyResult {
  subject: string;
  body: string;
  needsMoreInfo: boolean;
  missingInfoQuestions: string[];
  shieldBlockedAutoSend: boolean;
  shieldReasons: string[];
}

export interface VoiceEmailResult {
  transcript: string;
  subject: string;
  body: string;
  detectedIntent: string;
  confidence: number;
}
