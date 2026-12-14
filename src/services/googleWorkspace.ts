export interface ParsedGmailMessage {
  gmailMessageId: string;
  threadId: string;
  direction: 'incoming' | 'outgoing';
  senderName: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  snippet: string;
  bodyText: string;
  receivedAt: string;
  isUnread: boolean;
}

export interface DriveFolderMap {
  rootId: string;
  incomingId: string;
  criticalId: string;
  highId: string;
  mediumId: string;
  lowId: string;
  outgoingId: string;
  dailyReportsId: string;
  weeklyReportsId: string;
  aiSummariesId: string;
  approvalRecordsId: string;
  auditLogsId: string;
}

function decodeBase64Url(input?: string): string {
  if (!input) return '';
  try {
    const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractBodyText(payload?: GmailPayloadPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  if (payload.parts && payload.parts.length > 0) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data).trim();
      }
    }
    for (const part of payload.parts) {
      const nested = extractBodyText(part);
      if (nested) return nested;
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return stripHtmlTags(decodeBase64Url(payload.body.data));
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  return '';
}

function parseAddressHeader(raw: string): { name: string; email: string } {
  const cleaned = raw.trim();
  const angleMatch = cleaned.match(/^(?:"?([^"]*)"?\s*)?<([^>]+)>$/);
  if (angleMatch) {
    return {
      name: (angleMatch[1] || angleMatch[2]).trim(),
      email: angleMatch[2].trim().toLowerCase(),
    };
  }
  const emailOnly = cleaned.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return {
    name: cleaned,
    email: emailOnly ? emailOnly[0].toLowerCase() : cleaned.toLowerCase(),
  };
}

export async function verifyGmailProfile(
  accessToken: string
): Promise<{ emailAddress: string; messagesTotal: number }> {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gmail profile check failed (${res.status}): ${errText}`);
  }
  return res.json();
}

export async function fetchGmailMessages(
  accessToken: string,
  companyEmail: string,
  maxResults = 12
): Promise<ParsedGmailMessage[]> {
  const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}`;
  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) {
    const errText = await listRes.text();
    throw new Error(`Gmail list failed (${listRes.status}): ${errText}`);
  }
  const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const refs = listData.messages || [];
  if (refs.length === 0) return [];

  const detailed = await Promise.all(
    refs.map(async (ref) => {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!msgRes.ok) return null;
      return msgRes.json();
    })
  );

  const normalizedCompany = companyEmail.trim().toLowerCase();
  const parsed: ParsedGmailMessage[] = [];

  for (const raw of detailed) {
    if (!raw || !raw.id) continue;
    const headers: Array<{ name: string; value: string }> = raw.payload?.headers || [];
    const getHeader = (target: string) =>
      headers.find((h) => h.name.toLowerCase() === target.toLowerCase())?.value || '';

    const fromParsed = parseAddressHeader(getHeader('From'));
    const toParsed = parseAddressHeader(getHeader('To'));
    const subject = getHeader('Subject') || '(No Subject)';
    const internalDateMs = raw.internalDate ? Number(raw.internalDate) : Date.now();
    const labelIds: string[] = Array.isArray(raw.labelIds) ? raw.labelIds : [];
    const isSent = labelIds.includes('SENT') || (normalizedCompany && fromParsed.email === normalizedCompany);

    const bodyText = (extractBodyText(raw.payload) || raw.snippet || '').slice(0, 11000);

    parsed.push({
      gmailMessageId: raw.id,
      threadId: raw.threadId || raw.id,
      direction: isSent ? 'outgoing' : 'incoming',
      senderName: fromParsed.name || fromParsed.email || 'Unknown Sender',
      senderEmail: fromParsed.email || 'unknown@example.com',
      recipientEmail: toParsed.email || companyEmail || 'company@example.com',
      subject: subject.slice(0, 290),
      snippet: (raw.snippet || bodyText.slice(0, 200)).slice(0, 580),
      bodyText,
      receivedAt: new Date(internalDateMs).toISOString(),
      isUnread: labelIds.includes('UNREAD'),
    });
  }

  return parsed;
}

function buildMimeRawMessage(params: {
  to: string;
  subject: string;
  body: string;
}): string {
  const safeTo = params.to.replace(/[\r\n]/g, '').trim();
  const safeSubject = params.subject.replace(/[\r\n]/g, '').trim();
  const lines = [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
    '',
    params.body,
  ];
  return encodeBase64Url(lines.join('\r\n'));
}

export async function createGmailDraft(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string }
): Promise<{ draftId: string }> {
  const raw = buildMimeRawMessage(params);
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        raw,
        ...(params.threadId ? { threadId: params.threadId } : {}),
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gmail draft creation failed (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as { id: string };
  return { draftId: data.id };
}

export async function sendGmailMessage(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string }
): Promise<{ messageId: string; threadId?: string }> {
  const raw = buildMimeRawMessage(params);
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      raw,
      ...(params.threadId ? { threadId: params.threadId } : {}),
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gmail send failed (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as { id: string; threadId?: string };
  return { messageId: data.id, threadId: data.threadId };
}

// --- GOOGLE DRIVE STRUCTURED STORAGE ---
let cachedFolderMap: DriveFolderMap | null = null;

async function findOrCreateFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<string> {
  const escapedName = name.replace(/'/g, "\\'");
  const qParts = [
    `name = '${escapedName}'`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    `trashed = false`,
  ];
  if (parentId) {
    qParts.push(`'${parentId}' in parents`);
  }
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    qParts.join(' and ')
  )}&fields=files(id,name)&pageSize=5`;

  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!searchRes.ok) {
    const err = await searchRes.text();
    throw new Error(`Drive folder search failed (${searchRes.status}): ${err}`);
  }
  const searchData = (await searchRes.json()) as { files?: Array<{ id: string }> };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createRes.ok) {
    const err = await createRes.text();
    throw new Error(`Drive folder create failed (${createRes.status}): ${err}`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function ensureDriveFolderStructure(
  accessToken: string
): Promise<DriveFolderMap> {
  if (cachedFolderMap) return cachedFolderMap;

  const rootId = await findOrCreateFolder(accessToken, 'Company Email Management');
  const [
    incomingId,
    outgoingId,
    dailyReportsId,
    weeklyReportsId,
    aiSummariesId,
    approvalRecordsId,
    auditLogsId,
  ] = await Promise.all([
    findOrCreateFolder(accessToken, 'Incoming Emails', rootId),
    findOrCreateFolder(accessToken, 'Outgoing Emails', rootId),
    findOrCreateFolder(accessToken, 'Daily Reports', rootId),
    findOrCreateFolder(accessToken, 'Weekly Reports', rootId),
    findOrCreateFolder(accessToken, 'AI Summaries', rootId),
    findOrCreateFolder(accessToken, 'Approval Records', rootId),
    findOrCreateFolder(accessToken, 'Audit Logs', rootId),
  ]);

  const [criticalId, highId, mediumId, lowId] = await Promise.all([
    findOrCreateFolder(accessToken, 'Critical', incomingId),
    findOrCreateFolder(accessToken, 'High', incomingId),
    findOrCreateFolder(accessToken, 'Medium', incomingId),
    findOrCreateFolder(accessToken, 'Low', incomingId),
  ]);

  cachedFolderMap = {
    rootId,
    incomingId,
    criticalId,
    highId,
    mediumId,
    lowId,
    outgoingId,
    dailyReportsId,
    weeklyReportsId,
    aiSummariesId,
    approvalRecordsId,
    auditLogsId,
  };
  return cachedFolderMap;
}

export async function uploadRecordToDrive(
  accessToken: string,
  parentFolderId: string,
  fileName: string,
  contentObject: Record<string, unknown>
): Promise<{ fileId: string }> {
  const metadata = {
    name: fileName,
    mimeType: 'application/json',
    parents: [parentFolderId],
  };

  const boundary = 'relaydesk_drive_boundary_' + Date.now();
  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    `\r\n--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(contentObject, null, 2) +
    `\r\n--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Drive upload failed (${res.status}): ${err}`);
  }
  const data = (await res.json()) as { id: string };
  return { fileId: data.id };
}

export async function listAppDriveFiles(
  accessToken: string,
  pageSize = 30
): Promise<Array<{ id: string; name: string; mimeType: string; modifiedTime?: string }>> {
  const url = `https://www.googleapis.com/drive/v3/files?pageSize=${pageSize}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,modifiedTime)&q=trashed=false`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Drive list failed (${res.status}): ${err}`);
  }
  const data = (await res.json()) as {
    files?: Array<{ id: string; name: string; mimeType: string; modifiedTime?: string }>;
  };
  return data.files || [];
}
