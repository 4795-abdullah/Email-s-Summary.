// Dirty Dozen Security Rule Verification Cases (Phase 0 TDD)
// Verified against DRAFT_firestore.rules & firestore.rules Eight Pillars logic.

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  expected: 'PERMISSION_DENIED';
  guard: string;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Workspace Read',
    operation: 'get',
    path: '/workspaces/company-main',
    expected: 'PERMISSION_DENIED',
    guard: 'isSignedIn() requires request.auth != null',
  },
  {
    id: 2,
    name: 'Unverified Email Admin Spoof',
    operation: 'get',
    path: '/workspaces/company-main',
    expected: 'PERMISSION_DENIED',
    guard: 'isSignedIn() mandates request.auth.token.email_verified == true',
  },
  {
    id: 3,
    name: 'Self-Assigned Admin Escalation',
    operation: 'create',
    path: '/admins/employeeUid',
    expected: 'PERMISSION_DENIED',
    guard: 'allow create: if isAdmin() blocks non-admin self-registration',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on Email Create',
    operation: 'create',
    path: '/workspaces/company-main/emails/msg1',
    expected: 'PERMISSION_DENIED',
    guard: 'isValidEmailRecord enforces data.keys().hasOnly([...])',
  },
  {
    id: 5,
    name: 'ID Poisoning Attack',
    operation: 'create',
    path: '/workspaces/company-main/emails/invalid_id_with_500_chars',
    expected: 'PERMISSION_DENIED',
    guard: 'isValidId enforces size <= 128 and ^[a-zA-Z0-9_\\-]+$',
  },
  {
    id: 6,
    name: 'Employee Modifying Workspace Kill Switch',
    operation: 'update',
    path: '/workspaces/company-main',
    expected: 'PERMISSION_DENIED',
    guard: 'allow update requires isWorkspaceAdmin(workspaceId)',
  },
  {
    id: 7,
    name: 'Employee Creating Webhook',
    operation: 'create',
    path: '/workspaces/company-main/webhooks/wh1',
    expected: 'PERMISSION_DENIED',
    guard: 'webhooks collection requires isWorkspaceAdmin(workspaceId)',
  },
  {
    id: 8,
    name: 'Audit Log Tampering',
    operation: 'update',
    path: '/workspaces/company-main/auditLogs/log1',
    expected: 'PERMISSION_DENIED',
    guard: 'auditLogs has allow update, delete: if false',
  },
  {
    id: 9,
    name: 'Viewer Approving an Email',
    operation: 'update',
    path: '/workspaces/company-main/emails/msg1',
    expected: 'PERMISSION_DENIED',
    guard: 'approvalStatus mutations require isWorkspaceManagerOrAbove',
  },
  {
    id: 10,
    name: 'Client-Spoofed Timestamp',
    operation: 'create',
    path: '/workspaces/company-main/emails/msg1',
    expected: 'PERMISSION_DENIED',
    guard: 'incoming().createdAt == request.time',
  },
  {
    id: 11,
    name: 'PII Blanket Scraping on Users',
    operation: 'list',
    path: '/users',
    expected: 'PERMISSION_DENIED',
    guard: '/users allow list: if isAdmin()',
  },
  {
    id: 12,
    name: 'Terminal State Bypass after Sent',
    operation: 'update',
    path: '/workspaces/company-main/emails/msg1',
    expected: 'PERMISSION_DENIED',
    guard: 'existing().status != "sent" blocks non-admin modifications',
  },
];
