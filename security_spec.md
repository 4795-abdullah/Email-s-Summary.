# Security Specification — RelayDesk AI Email Management System

## 1. Data Invariants
1. **Authenticated & Verified Identity Only**: Every read and write operation requires `request.auth != null` and `request.auth.token.email_verified == true`.
2. **Master Gate Isolation**: Every subcollection document under `/workspaces/{workspaceId}/*` is strictly bound to an existing parent `/workspaces/{workspaceId}` document and requires the caller to be either the bootstrapped Super Admin (`abdullahxad7071@gmail.com`), an explicit `/admins/{uid}`, the workspace `ownerId`, or an active `/workspaces/{workspaceId}/members/{uid}`.
3. **RBAC Role Enforcement**:
   - Viewers & Employees cannot modify Admin Settings, Workflows, Webhooks, Agents, Departments, or Members.
   - Managers & Admins can approve/reject outgoing drafts and send approved replies.
   - Only `Super Admin` and `Administrator` can modify workspace settings, emergency kill switch, agents, workflows, webhooks, or user roles.
4. **Immutable Audit Trail**: `/workspaces/{workspaceId}/auditLogs/{logId}` is append-only (`allow update, delete: if false`).
5. **Temporal Integrity**: All `createdAt`, `updatedAt`, and `timestamp` fields must equal `request.time` (server timestamps).
6. **Shield Security & Anti-Prompt-Injection**: Incoming email payloads are treated strictly as untrusted data; AI server endpoints isolate them inside explicit untrusted delimiters and never allow auto-sending when `emergencyStopActive` or `requireHumanApproval` is true.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Workspace Read**: `GET /workspaces/company-main` with `auth: null`. -> `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: `GET /workspaces/company-main` with `email: "abdullahxad7071@gmail.com"`, `email_verified: false`. -> `PERMISSION_DENIED`.
3. **Self-Assigned Admin Escalation**: `CREATE /admins/{myUid}` by a non-admin `Employee`. -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Email Create**: `CREATE /workspaces/company-main/emails/msg1` including undeclared `"isAdminBypass": true`. -> `PERMISSION_DENIED`.
5. **ID Poisoning Attack**: `CREATE /workspaces/company-main/emails/../../../etc/passwd` or 500-char ID. -> `PERMISSION_DENIED`.
6. **Employee Modifying Workspace Kill Switch**: `UPDATE /workspaces/company-main` changing `autoSendEnabled: true` by an `Employee` member. -> `PERMISSION_DENIED`.
7. **Employee Creating/Editing Webhook**: `CREATE /workspaces/company-main/webhooks/wh1` by an `Employee` or `Viewer`. -> `PERMISSION_DENIED`.
8. **Audit Log Tampering**: `UPDATE` or `DELETE` on `/workspaces/company-main/auditLogs/log1` even by an Admin. -> `PERMISSION_DENIED`.
9. **Viewer Approving an Email**: `UPDATE /workspaces/company-main/emails/msg1` changing `approvalStatus: 'approved'` by a `Viewer`. -> `PERMISSION_DENIED`.
10. **Client-Spoofed Timestamp**: `CREATE /workspaces/company-main/emails/msg1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`. -> `PERMISSION_DENIED`.
11. **PII Blanket Scraping**: `LIST /users` by an authenticated non-admin user. -> `PERMISSION_DENIED`.
12. **Terminal State Bypass**: `UPDATE /workspaces/company-main/emails/msg1` changing `status` after `status == 'sent'` by a non-admin member. -> `PERMISSION_DENIED`.
