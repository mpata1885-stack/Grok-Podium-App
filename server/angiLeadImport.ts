import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import {
  ANGI_LEAD_SENDER,
  ANGI_LEAD_SOURCE,
  parseAngiLeadEmail,
  parseMailboxAddress,
  type AngiLeadEmailInput,
} from './angiLeadParser.ts';
import {
  isMicrosoftConnected,
  isMicrosoftConfigured,
  microsoftGraphGet,
  microsoftTokenHasMailRead,
} from './microsoft.ts';
import { makeDocId, nowIso } from './sanitize.ts';
import {
  countImportedAngiLeads,
  getAngiProcessedMessage,
  getMeta,
  getMicrosoftTokens,
  listDocs,
  putDoc,
  saveAngiProcessedMessage,
  saveMicrosoftTokens,
  setMeta,
  SHARED_WORKSPACE_ID,
} from './store.ts';

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const BACKFILL_DAYS = 90;
const WATERMARK_OVERLAP_MS = 2 * 60 * 60 * 1000;
const META_LAST_CHECKED = 'angi_leads_last_checked_at';
const META_LAST_SUCCESS = 'angi_leads_last_success_at';
const META_WATERMARK = 'angi_leads_watermark';
const META_LAST_ERROR = 'angi_leads_last_error';
const META_BACKFILL_DONE = 'angi_leads_backfill_done';
const GRAPH_MESSAGES_URL = 'https://graph.microsoft.com/v1.0/me/messages';

export interface AngiGraphMessage {
  id: string;
  subject: string;
  receivedDateTime: string;
  fromAddress: string;
  html: string;
  text: string;
}

export interface AngiLeadImportStatus {
  connected: boolean;
  configured: boolean;
  mailReadGranted: boolean;
  needsReconnect: boolean;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  importedCount: number;
  lastError: string | null;
  checking: boolean;
}

type JsonRecord = Record<string, unknown>;

let pollerStarted = false;
let checkInFlight: Promise<AngiLeadCheckResult> | null = null;

export interface AngiLeadCheckResult {
  ok: boolean;
  imported: number;
  skipped: number;
  ignored: number;
  error: string | null;
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function isoOrNull(raw: string): string | null {
  const ms = Number(raw);
  if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString();
  if (raw && !Number.isNaN(Date.parse(raw))) return new Date(raw).toISOString();
  return null;
}

function nyDateFromIso(iso: string): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function graphMockEnabled(): boolean {
  return String(process.env.ANGI_LEAD_GRAPH_MOCK || '').trim() === '1';
}

function fixturesDir(): string {
  return path.resolve(process.cwd(), 'server/fixtures');
}

export function loadMockAngiGraphMessages(): AngiGraphMessage[] {
  const samples = [
    {
      id: 'mock-angi-lead-1',
      subject: 'New Customer Match: Gas Boiler or Radiator Heat Install - from Angi #900000101',
      file: 'angi-lead-sample-1.html',
      receivedDateTime: '2026-12-28T15:04:00Z',
    },
    {
      id: 'mock-angi-lead-2',
      subject: 'New Customer Match: Gas Furnace - Install - from Angi #900000102',
      file: 'angi-lead-sample-2.html',
      receivedDateTime: '2026-12-28T18:22:00Z',
    },
    {
      id: 'mock-angi-lead-3',
      subject: 'New Lead',
      file: 'angi-lead-sample-3.html',
      receivedDateTime: '2026-12-29T13:10:00Z',
    },
  ];
  const leads = samples.map((sample) => ({
    id: sample.id,
    subject: sample.subject,
    receivedDateTime: sample.receivedDateTime,
    fromAddress: ANGI_LEAD_SENDER,
    html: fs.readFileSync(path.join(fixturesDir(), sample.file), 'utf8'),
    text: '',
  }));
  return [
    ...leads,
    {
      id: 'mock-angi-message-1',
      subject: 'New Angi message received',
      receivedDateTime: '2026-12-28T15:05:00Z',
      fromAddress: ANGI_LEAD_SENDER,
      html: '<html><body><p>Emily Carter has sent you a message about an Angi project.</p><a href="https://office.angi.com/app/h/100000001/leads/channel/?leadId=800000101">View & Reply</a></body></html>',
      text: '',
    },
    {
      id: 'mock-homeadvisor-opportunity-1',
      subject: 'New Opportunity: a homeowner requested you',
      receivedDateTime: '2026-12-27T12:00:00Z',
      fromAddress: 'newlead@homeadvisor.com',
      html: '<html><body><p>There’s a new Opportunity near you</p><p>Lead #: 900000199</p></body></html>',
      text: '',
    },
  ];
}

function graphFromAddress(message: JsonRecord): string {
  const from = asRecord(message.from);
  const emailAddress = asRecord(from.emailAddress);
  return parseMailboxAddress(firstString(emailAddress.address, emailAddress.name));
}

function graphBody(message: JsonRecord): { html: string; text: string } {
  const body = asRecord(message.body);
  const content = firstString(body.content);
  const contentType = firstString(body.contentType).toLowerCase();
  if (contentType === 'text') return { html: '', text: content };
  return { html: content, text: '' };
}

function watermarkIso(): string {
  const stored = getMeta(META_WATERMARK);
  if (stored && !Number.isNaN(Date.parse(stored))) {
    return new Date(Date.parse(stored) - WATERMARK_OVERLAP_MS).toISOString();
  }
  return new Date(Date.now() - BACKFILL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

async function listAngiGraphMessages(): Promise<AngiGraphMessage[]> {
  if (graphMockEnabled()) {
    const since = Date.parse(watermarkIso());
    return loadMockAngiGraphMessages().filter((message) => Date.parse(message.receivedDateTime) >= since);
  }

  const params = new URLSearchParams({
    $select: 'id,subject,from,receivedDateTime',
    $filter: `receivedDateTime ge ${watermarkIso()}`,
    $orderby: 'receivedDateTime asc',
    $top: '50',
  });
  const candidates: Array<{ id: string; subject: string; receivedDateTime: string; fromAddress: string }> = [];
  let nextUrl = `${GRAPH_MESSAGES_URL}?${params.toString()}`;
  for (let page = 0; page < 40 && nextUrl; page += 1) {
    const result = await microsoftGraphGet(nextUrl);
    if (!result.ok) {
      const nested = asRecord(result.json.error);
      const message =
        firstString(nested.message, result.json.error_description, result.text.slice(0, 180)) ||
        `Microsoft Graph could not read mail (${result.status}).`;
      throw new Error(message);
    }
    const rows = Array.isArray(result.json.value) ? result.json.value : [];
    for (const row of rows) {
      const record = asRecord(row);
      const fromAddress = graphFromAddress(record);
      if (fromAddress !== ANGI_LEAD_SENDER && fromAddress !== 'newlead@homeadvisor.com') continue;
      const id = firstString(record.id);
      if (!id) continue;
      candidates.push({
        id,
        subject: firstString(record.subject),
        receivedDateTime: firstString(record.receivedDateTime),
        fromAddress,
      });
    }
    nextUrl = firstString(result.json['@odata.nextLink']);
  }

  const messages: AngiGraphMessage[] = [];
  for (const candidate of candidates) {
    const detail = await microsoftGraphGet(
      `${GRAPH_MESSAGES_URL}/${encodeURIComponent(candidate.id)}?$select=id,subject,from,receivedDateTime,body,internetMessageHeaders`
    );
    if (!detail.ok) {
      const nested = asRecord(detail.json.error);
      const message =
        firstString(nested.message, detail.json.error_description, detail.text.slice(0, 180)) ||
        `Microsoft Graph could not read an Angi message (${detail.status}).`;
      throw new Error(message);
    }
    const body = graphBody(detail.json);
    messages.push({
      ...candidate,
      html: body.html,
      text: body.text,
    });
  }
  return messages;
}

function findLeadByJobNumber(jobNumber: string): { id: string; data: Record<string, unknown> } | null {
  const needle = String(jobNumber || '').trim();
  if (!needle) return null;
  for (const row of listDocs('salesLeads')) {
    if (String(row.data.angiJobNumber || '') === needle) return row;
    if (String(row.data.source || '') === ANGI_LEAD_SOURCE && String(row.data.angiJobNumber || '') === needle) {
      return row;
    }
  }
  return null;
}

function insertAngiLead(parsed: NonNullable<ReturnType<typeof parseAngiLeadEmail>['lead']>, graphMessageId: string): string {
  const id = makeDocId('lead');
  const ts = nowIso();
  putDoc('salesLeads', id, {
    ownerId: 'angi-import',
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: parsed.customerName,
    createdDate: nyDateFromIso(parsed.receivedAt),
    notes: parsed.comments,
    comments: parsed.comments,
    address: parsed.address,
    street: parsed.street,
    city: parsed.city,
    state: parsed.state,
    zip: parsed.zip,
    customerPhone: parsed.customerPhone,
    customerEmail: parsed.customerEmail,
    estimatePageUrl: '',
    podiumPageUrl: '',
    estimates: [],
    status: 'open',
    leadTag: 'no_estimate',
    source: ANGI_LEAD_SOURCE,
    jobType: parsed.serviceDescription,
    serviceDescription: parsed.serviceDescription,
    angiJobNumber: parsed.jobNumber,
    angiLeadId: parsed.leadId,
    angiLeadType: parsed.leadType,
    angiUrl: parsed.angiUrl,
    angiGraphMessageId: graphMessageId,
    receivedAt: parsed.receivedAt,
    createdAt: ts,
    updatedAt: ts,
  });
  return id;
}

export function importAngiLeadMessage(message: AngiGraphMessage): {
  outcome: 'imported' | 'duplicate' | 'ignored' | 'invalid';
  leadId: string;
  jobNumber: string;
} {
  const existingMessage = getAngiProcessedMessage(message.id);
  if (existingMessage) {
    return {
      outcome: existingMessage.outcome === 'imported' ? 'duplicate' : (existingMessage.outcome as 'duplicate' | 'ignored' | 'invalid'),
      leadId: existingMessage.leadId,
      jobNumber: existingMessage.jobNumber,
    };
  }

  const input: AngiLeadEmailInput = {
    from: message.fromAddress,
    subject: message.subject,
    html: message.html,
    text: message.text,
    receivedAt: message.receivedDateTime,
    graphMessageId: message.id,
  };
  const parsed = parseAngiLeadEmail(input);
  if (parsed.kind !== 'lead' || !parsed.lead) {
    saveAngiProcessedMessage({
      graphMessageId: message.id,
      jobNumber: '',
      leadId: '',
      outcome: parsed.kind === 'invalid' ? 'invalid' : 'ignored',
      processedAt: Date.now(),
    });
    return { outcome: parsed.kind === 'invalid' ? 'invalid' : 'ignored', leadId: '', jobNumber: '' };
  }

  const existingLead = findLeadByJobNumber(parsed.lead.jobNumber);
  if (existingLead) {
    saveAngiProcessedMessage({
      graphMessageId: message.id,
      jobNumber: parsed.lead.jobNumber,
      leadId: existingLead.id,
      outcome: 'duplicate',
      processedAt: Date.now(),
    });
    return { outcome: 'duplicate', leadId: existingLead.id, jobNumber: parsed.lead.jobNumber };
  }

  const leadId = insertAngiLead(parsed.lead, message.id);
  saveAngiProcessedMessage({
    graphMessageId: message.id,
    jobNumber: parsed.lead.jobNumber,
    leadId,
    outcome: 'imported',
    processedAt: Date.now(),
  });
  return { outcome: 'imported', leadId, jobNumber: parsed.lead.jobNumber };
}

export function buildAngiLeadImportStatus(): AngiLeadImportStatus {
  const connected = isMicrosoftConnected() || graphMockEnabled();
  const mailReadGranted = graphMockEnabled() || microsoftTokenHasMailRead();
  return {
    connected,
    configured: isMicrosoftConfigured() || graphMockEnabled(),
    mailReadGranted,
    needsReconnect: connected && !mailReadGranted,
    lastCheckedAt: isoOrNull(getMeta(META_LAST_CHECKED)),
    lastSuccessAt: isoOrNull(getMeta(META_LAST_SUCCESS)),
    importedCount: countImportedAngiLeads(),
    lastError: getMeta(META_LAST_ERROR) || null,
    checking: Boolean(checkInFlight),
  };
}

async function runAngiLeadCheck(): Promise<AngiLeadCheckResult> {
  const started = Date.now();
  setMeta(META_LAST_CHECKED, String(started));
  try {
    if (!graphMockEnabled()) {
      if (!isMicrosoftConnected()) {
        throw new Error('Microsoft 365 is not connected.');
      }
      if (!microsoftTokenHasMailRead()) {
        throw new Error('Reconnect Microsoft 365 to import Angi leads.');
      }
    }
    const messages = await listAngiGraphMessages();
    let imported = 0;
    let skipped = 0;
    let ignored = 0;
    let newest = getMeta(META_WATERMARK);
    for (const message of messages) {
      const result = importAngiLeadMessage(message);
      if (result.outcome === 'imported') imported += 1;
      else if (result.outcome === 'ignored' || result.outcome === 'invalid') ignored += 1;
      else skipped += 1;
      if (message.receivedDateTime && (!newest || message.receivedDateTime > newest)) {
        newest = message.receivedDateTime;
      }
    }
    if (newest) setMeta(META_WATERMARK, newest);
    setMeta(META_BACKFILL_DONE, '1');
    setMeta(META_LAST_SUCCESS, String(Date.now()));
    setMeta(META_LAST_ERROR, '');
    console.log(
      `Angi lead check finished: imported=${imported} skipped=${skipped} ignored=${ignored} scanned=${messages.length}`
    );
    return { ok: true, imported, skipped, ignored, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Angi lead check failed.';
    setMeta(META_LAST_ERROR, message.slice(0, 240));
    console.warn('Angi lead check failed:', message.slice(0, 240));
    return { ok: false, imported: 0, skipped: 0, ignored: 0, error: message.slice(0, 240) };
  }
}

export async function checkAngiLeadEmails(): Promise<AngiLeadCheckResult> {
  if (checkInFlight) return checkInFlight;
  const pending = runAngiLeadCheck().finally(() => {
    if (checkInFlight === pending) checkInFlight = null;
  });
  checkInFlight = pending;
  return pending;
}

function seedMockMicrosoftConnection(): void {
  if (!graphMockEnabled()) return;
  if (getMicrosoftTokens()?.accessToken) return;
  const now = Date.now();
  saveMicrosoftTokens({
    accessToken: 'mock-angi-access-token',
    refreshToken: 'mock-angi-refresh-token',
    expiresAt: now + 24 * 60 * 60 * 1000,
    userEmail: 'mpatalano@monomoymechanical.com',
    displayName: 'Matt',
    scopes: 'offline_access User.Read Mail.Send Mail.Read',
    connectedAt: now,
    updatedAt: now,
  });
}

export function startAngiLeadPoller(): void {
  if (pollerStarted) return;
  if (String(process.env.ANGI_LEAD_POLLER || '').trim() === '0') return;
  seedMockMicrosoftConnection();
  pollerStarted = true;
  const tick = () => {
    void checkAngiLeadEmails();
  };
  setTimeout(tick, 4000);
  setInterval(tick, POLL_INTERVAL_MS);
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export function registerAngiLeadRoutes(app: Express): void {
  app.get('/api/angi-leads/status', (_req: Request, res: Response) => {
    res.json(buildAngiLeadImportStatus());
  });

  app.post('/api/angi-leads/check', async (_req: Request, res: Response) => {
    const result = await checkAngiLeadEmails();
    if (!result.ok) {
      sendError(res, result.error?.includes('Reconnect') ? 409 : 400, result.error || 'Angi lead check failed.');
      return;
    }
    res.json({ ...result, status: buildAngiLeadImportStatus() });
  });
}
