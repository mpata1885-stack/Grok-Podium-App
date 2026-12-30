import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import { getIdentity } from '../cursor/identity.ts';
import { normalizePhoneForPodium } from '../src/utils/phone.ts';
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
  parseScorpionLeadEmail,
  scorpionLeadLooksLikeAngiRelay,
  SCORPION_CONTACT_SENDER,
  SCORPION_LEAD_SOURCE,
  SCORPION_NOTIFY_SENDER,
  isTrustedCompanySender,
  type ScorpionLeadEmailInput,
} from './scorpionLeadParser.ts';
import {
  countImportedAngiLeads,
  countImportedScorpionLeads,
  getAngiProcessedMessage,
  getAngiProcessedMessageByInternetMessageId,
  getMeta,
  getMicrosoftTokens,
  getScorpionProcessedMessage,
  getScorpionProcessedMessageByInternetMessageId,
  listDocs,
  migrateAngiLeadsToThirdParty,
  patchDoc,
  putDoc,
  saveAngiProcessedMessage,
  saveMicrosoftTokens,
  saveScorpionProcessedMessage,
  setMeta,
  SHARED_WORKSPACE_ID,
} from './store.ts';

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const ANGI_BACKFILL_DAYS = 90;
const SCORPION_BACKFILL_DAYS = 120;
const WATERMARK_OVERLAP_MS = 2 * 60 * 60 * 1000;
const CROSS_SOURCE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const META_LAST_CHECKED = 'angi_leads_last_checked_at';
const META_LAST_SUCCESS = 'angi_leads_last_success_at';
const META_WATERMARK = 'angi_leads_watermark';
const META_LAST_ERROR = 'angi_leads_last_error';
const META_BACKFILL_DONE = 'angi_leads_backfill_done';
const META_SCORPION_LAST_CHECKED = 'scorpion_leads_last_checked_at';
const META_SCORPION_LAST_SUCCESS = 'scorpion_leads_last_success_at';
const META_SCORPION_WATERMARK = 'scorpion_leads_watermark';
const META_SCORPION_LAST_ERROR = 'scorpion_leads_last_error';
const META_SCORPION_BACKFILL_DONE = 'scorpion_leads_backfill_done';
const META_LAST_EMAIL_IMPORT = 'third_party_leads_last_email_import_at';
const GRAPH_MESSAGES_URL = 'https://graph.microsoft.com/v1.0/me/messages';
const MAX_PUSHED_EMAILS = 50;

export interface AngiGraphMessage {
  id: string;
  subject: string;
  receivedDateTime: string;
  fromAddress: string;
  html: string;
  text: string;
  internetMessageId?: string;
}

export interface PushedLeadEmailInput {
  id?: unknown;
  internetMessageId?: unknown;
  subject?: unknown;
  receivedDateTime?: unknown;
  fromAddress?: unknown;
  fromName?: unknown;
  html?: unknown;
  text?: unknown;
}

export interface PushedLeadEmailResult {
  id: string;
  source: 'angi' | 'scorpion' | null;
  status: 'created' | 'duplicate' | 'ignored' | 'error';
  leadId?: string;
  reason?: string;
}

export interface SourceImportStatus {
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  importedCount: number;
  lastError: string | null;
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
  lastEmailImportAt: string | null;
  sources: {
    angi: SourceImportStatus;
    scorpion: SourceImportStatus;
  };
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

export function loadMockScorpionGraphMessages(): AngiGraphMessage[] {
  return [
    {
      id: 'mock-scorpion-lead-1',
      subject: 'Fw: New Contact Form Submitted on monomoymechanical.com',
      receivedDateTime: '2026-10-29T15:00:00Z',
      fromAddress: 'cliberty@monomoymechanical.com',
      html: fs.readFileSync(path.join(fixturesDir(), 'scorpion-lead-sample-1.html'), 'utf8'),
      text: '',
    },
    {
      id: 'mock-scorpion-lead-2',
      subject: 'Fw: New Appointment Request from Daniel Example',
      receivedDateTime: '2026-10-22T12:00:00Z',
      fromAddress: 'cliberty@monomoymechanical.com',
      html: fs.readFileSync(path.join(fixturesDir(), 'scorpion-lead-sample-2.html'), 'utf8'),
      text: '',
    },
    {
      id: 'mock-scorpion-lead-3',
      subject: 'Fw: New AI Chat Opportunity from Morgan Testwell',
      receivedDateTime: '2026-12-18T14:00:00Z',
      fromAddress: 'info@monomoymechanical.com',
      html: fs.readFileSync(path.join(fixturesDir(), 'scorpion-lead-sample-3.html'), 'utf8'),
      text: '',
    },
    {
      id: 'mock-scorpion-signin-1',
      subject: 'Confirm your identity',
      receivedDateTime: '2026-12-20T12:00:00Z',
      fromAddress: 'confirm@scorpion.co',
      html: '<html><body><p>Your verification code is 000000</p></body></html>',
      text: '',
    },
  ];
}

export function loadMockThirdPartyGraphMessages(): AngiGraphMessage[] {
  return [...loadMockAngiGraphMessages(), ...loadMockScorpionGraphMessages()];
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

function watermarkIso(metaKey: string, backfillDays: number): string {
  const stored = getMeta(metaKey);
  if (stored && !Number.isNaN(Date.parse(stored))) {
    return new Date(Date.parse(stored) - WATERMARK_OVERLAP_MS).toISOString();
  }
  return new Date(Date.now() - backfillDays * 24 * 60 * 60 * 1000).toISOString();
}

function combinedWatermarkIso(): string {
  const angi = Date.parse(watermarkIso(META_WATERMARK, ANGI_BACKFILL_DAYS));
  const scorpion = Date.parse(watermarkIso(META_SCORPION_WATERMARK, SCORPION_BACKFILL_DAYS));
  return new Date(Math.min(angi, scorpion)).toISOString();
}

function isAngiCandidate(fromAddress: string): boolean {
  return fromAddress === ANGI_LEAD_SENDER || fromAddress === 'newlead@homeadvisor.com';
}

function isScorpionCandidate(fromAddress: string, subject: string): boolean {
  if (fromAddress === SCORPION_CONTACT_SENDER || fromAddress === SCORPION_NOTIFY_SENDER) return true;
  if (fromAddress === 'confirm@scorpion.co' || fromAddress === 'welcome@scorpion.co') return true;
  if (!isTrustedCompanySender(fromAddress)) return false;
  if (/^(re|aw|sv)\s*:/i.test(subject.trim())) return false;
  return /^(fw|fwd)\s*:/i.test(subject.trim()) || /scorpion|contact form|appointment request|ai chat|text request|thumbtack|google message/i.test(subject);
}

async function listThirdPartyGraphMessages(): Promise<AngiGraphMessage[]> {
  if (graphMockEnabled()) {
    const since = Date.parse(combinedWatermarkIso());
    return loadMockThirdPartyGraphMessages().filter((message) => Date.parse(message.receivedDateTime) >= since);
  }

  const params = new URLSearchParams({
    $select: 'id,subject,from,receivedDateTime',
    $filter: `receivedDateTime ge ${combinedWatermarkIso()}`,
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
      const subject = firstString(record.subject);
      if (!isAngiCandidate(fromAddress) && !isScorpionCandidate(fromAddress, subject)) continue;
      const id = firstString(record.id);
      if (!id) continue;
      candidates.push({
        id,
        subject,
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
        `Microsoft Graph could not read a lead message (${detail.status}).`;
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
  }
  return null;
}

function findLeadByScorpionKey(dedupeKey: string): { id: string; data: Record<string, unknown> } | null {
  const needle = String(dedupeKey || '').trim();
  if (!needle) return null;
  for (const row of listDocs('salesLeads')) {
    if (String(row.data.scorpionDedupeKey || '') === needle) return row;
  }
  return null;
}

function phonesMatch(left: string, right: string): boolean {
  const a = normalizePhoneForPodium(left) || left.replace(/\D+/g, '');
  const b = normalizePhoneForPodium(right) || right.replace(/\D+/g, '');
  return Boolean(a && b && a === b);
}

function emailsMatch(left: string, right: string): boolean {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  return Boolean(a && b && a === b);
}

function leadTimeMs(data: Record<string, unknown>): number {
  const raw = String(data.receivedAt || data.createdAt || '');
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function findCrossSourceAngiLead(parsed: NonNullable<ReturnType<typeof parseScorpionLeadEmail>['lead']>): {
  id: string;
  data: Record<string, unknown>;
} | null {
  if (!scorpionLeadLooksLikeAngiRelay(parsed)) return null;
  if (parsed.leadOid) {
    const byOid = findLeadByJobNumber(parsed.leadOid);
    if (byOid) return byOid;
  }
  const scorpionTime = Date.parse(parsed.receivedAt || parsed.originalSentAt || '') || Date.now();
  for (const row of listDocs('salesLeads')) {
    const source = String(row.data.source || '');
    if (source !== ANGI_LEAD_SOURCE && !row.data.angiJobNumber) continue;
    const phoneHit = phonesMatch(String(row.data.customerPhone || ''), parsed.customerPhone);
    const emailHit = emailsMatch(String(row.data.customerEmail || ''), parsed.customerEmail);
    if (!phoneHit && !emailHit) continue;
    const angiTime = leadTimeMs(row.data) || scorpionTime;
    if (Math.abs(angiTime - scorpionTime) <= CROSS_SOURCE_WINDOW_MS) return row;
  }
  return null;
}

function insertAngiLead(
  parsed: NonNullable<ReturnType<typeof parseAngiLeadEmail>['lead']>,
  graphMessageId: string,
  internetMessageId = ''
): string {
  const id = makeDocId('lead');
  const ts = nowIso();
  putDoc('salesLeads', id, {
    ownerId: 'angi-import',
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: parsed.customerName,
    createdDate: nyDateFromIso(parsed.receivedAt),
    notes: '',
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
    crmBoard: 'third_party',
    jobType: parsed.serviceDescription,
    serviceDescription: parsed.serviceDescription,
    angiJobNumber: parsed.jobNumber,
    angiLeadId: parsed.leadId,
    angiLeadType: parsed.leadType,
    angiUrl: parsed.angiUrl,
    angiGraphMessageId: graphMessageId,
    internetMessageId: internetMessageId || undefined,
    receivedAt: parsed.receivedAt,
    createdAt: ts,
    updatedAt: ts,
  });
  return id;
}

function insertScorpionLead(
  parsed: NonNullable<ReturnType<typeof parseScorpionLeadEmail>['lead']>,
  graphMessageId: string,
  internetMessageId = ''
): string {
  const id = makeDocId('lead');
  const ts = nowIso();
  putDoc('salesLeads', id, {
    ownerId: 'scorpion-import',
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: parsed.customerName,
    createdDate: nyDateFromIso(parsed.receivedAt),
    notes: '',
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
    source: SCORPION_LEAD_SOURCE,
    crmBoard: 'third_party',
    jobType: parsed.serviceDescription,
    serviceDescription: parsed.serviceDescription,
    scorpionDedupeKey: parsed.dedupeKey,
    scorpionLeadType: parsed.scorpionSubType,
    scorpionUrl: parsed.scorpionUrl,
    scorpionCommId: parsed.commId,
    scorpionFormId: parsed.formId,
    scorpionCampaign: parsed.campaign,
    requestedAppointment: parsed.requestedAppointment,
    scorpionGraphMessageId: graphMessageId,
    internetMessageId: internetMessageId || undefined,
    receivedAt: parsed.receivedAt,
    createdAt: ts,
    updatedAt: ts,
  });
  return id;
}

function attachScorpionNote(leadId: string, existingNotes: string, parsed: NonNullable<ReturnType<typeof parseScorpionLeadEmail>['lead']>): void {
  const marker = `Scorpion ${parsed.scorpionSubType || 'lead'} ${parsed.dedupeKey}`;
  if (existingNotes.includes(marker) || existingNotes.includes(parsed.dedupeKey)) return;
  const addition = `${marker} also arrived via Scorpion.`;
  const nextNotes = existingNotes.trim() ? `${existingNotes.trim()}\n${addition}` : addition;
  patchDoc('salesLeads', leadId, { notes: nextNotes });
}

function processedOutcomeAsDuplicate(
  outcome: string
): 'duplicate' | 'ignored' | 'invalid' {
  if (outcome === 'imported' || outcome === 'attached' || outcome === 'duplicate') return 'duplicate';
  if (outcome === 'invalid') return 'invalid';
  return 'ignored';
}

export function importAngiLeadMessage(message: AngiGraphMessage): {
  outcome: 'imported' | 'duplicate' | 'ignored' | 'invalid';
  leadId: string;
  jobNumber: string;
} {
  const internetMessageId = String(message.internetMessageId || '').trim();
  const existingMessage =
    getAngiProcessedMessage(message.id) ||
    (internetMessageId ? getAngiProcessedMessageByInternetMessageId(internetMessageId) : null);
  if (existingMessage) {
    return {
      outcome: processedOutcomeAsDuplicate(existingMessage.outcome),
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
      internetMessageId,
    });
    return { outcome: parsed.kind === 'invalid' ? 'invalid' : 'ignored', leadId: '', jobNumber: '' };
  }

  const existingLead = findLeadByJobNumber(parsed.lead.jobNumber);
  if (existingLead) {
    if (String(existingLead.data.crmBoard || '') !== 'sales_crm' && String(existingLead.data.crmBoard || '') !== 'third_party') {
      patchDoc('salesLeads', existingLead.id, { crmBoard: 'third_party' });
    }
    saveAngiProcessedMessage({
      graphMessageId: message.id,
      jobNumber: parsed.lead.jobNumber,
      leadId: existingLead.id,
      outcome: 'duplicate',
      processedAt: Date.now(),
      internetMessageId,
    });
    return { outcome: 'duplicate', leadId: existingLead.id, jobNumber: parsed.lead.jobNumber };
  }

  const leadId = insertAngiLead(parsed.lead, message.id, internetMessageId);
  saveAngiProcessedMessage({
    graphMessageId: message.id,
    jobNumber: parsed.lead.jobNumber,
    leadId,
    outcome: 'imported',
    processedAt: Date.now(),
    internetMessageId,
  });
  return { outcome: 'imported', leadId, jobNumber: parsed.lead.jobNumber };
}

export function importScorpionLeadMessage(message: AngiGraphMessage): {
  outcome: 'imported' | 'duplicate' | 'ignored' | 'invalid' | 'attached';
  leadId: string;
  dedupeKey: string;
} {
  const internetMessageId = String(message.internetMessageId || '').trim();
  const existingMessage =
    getScorpionProcessedMessage(message.id) ||
    (internetMessageId ? getScorpionProcessedMessageByInternetMessageId(internetMessageId) : null);
  if (existingMessage) {
    return {
      outcome: processedOutcomeAsDuplicate(existingMessage.outcome),
      leadId: existingMessage.leadId,
      dedupeKey: existingMessage.dedupeKey,
    };
  }

  const input: ScorpionLeadEmailInput = {
    from: message.fromAddress,
    subject: message.subject,
    html: message.html,
    text: message.text,
    receivedAt: message.receivedDateTime,
    graphMessageId: message.id,
  };
  const parsed = parseScorpionLeadEmail(input);
  if (parsed.kind !== 'lead' || !parsed.lead) {
    saveScorpionProcessedMessage({
      graphMessageId: message.id,
      dedupeKey: '',
      leadId: '',
      outcome: parsed.kind === 'invalid' ? 'invalid' : 'ignored',
      processedAt: Date.now(),
      internetMessageId,
    });
    return { outcome: parsed.kind === 'invalid' ? 'invalid' : 'ignored', leadId: '', dedupeKey: '' };
  }

  const existingLead = findLeadByScorpionKey(parsed.lead.dedupeKey);
  if (existingLead) {
    saveScorpionProcessedMessage({
      graphMessageId: message.id,
      dedupeKey: parsed.lead.dedupeKey,
      leadId: existingLead.id,
      outcome: 'duplicate',
      processedAt: Date.now(),
      internetMessageId,
    });
    return { outcome: 'duplicate', leadId: existingLead.id, dedupeKey: parsed.lead.dedupeKey };
  }

  const angiMatch = findCrossSourceAngiLead(parsed.lead);
  if (angiMatch) {
    attachScorpionNote(angiMatch.id, String(angiMatch.data.notes || ''), parsed.lead);
    saveScorpionProcessedMessage({
      graphMessageId: message.id,
      dedupeKey: parsed.lead.dedupeKey,
      leadId: angiMatch.id,
      outcome: 'attached',
      processedAt: Date.now(),
      internetMessageId,
    });
    return { outcome: 'attached', leadId: angiMatch.id, dedupeKey: parsed.lead.dedupeKey };
  }

  const leadId = insertScorpionLead(parsed.lead, message.id, internetMessageId);
  saveScorpionProcessedMessage({
    graphMessageId: message.id,
    dedupeKey: parsed.lead.dedupeKey,
    leadId,
    outcome: 'imported',
    processedAt: Date.now(),
    internetMessageId,
  });
  return { outcome: 'imported', leadId, dedupeKey: parsed.lead.dedupeKey };
}

function sourceStatus(lastChecked: string, lastSuccess: string, importedCount: number, lastError: string): SourceImportStatus {
  return {
    lastCheckedAt: isoOrNull(lastChecked),
    lastSuccessAt: isoOrNull(lastSuccess),
    importedCount,
    lastError: lastError || null,
  };
}

export function buildAngiLeadImportStatus(): AngiLeadImportStatus {
  const connected = isMicrosoftConnected() || graphMockEnabled();
  const mailReadGranted = graphMockEnabled() || microsoftTokenHasMailRead();
  const angi = sourceStatus(
    getMeta(META_LAST_CHECKED),
    getMeta(META_LAST_SUCCESS),
    countImportedAngiLeads(),
    getMeta(META_LAST_ERROR)
  );
  const scorpion = sourceStatus(
    getMeta(META_SCORPION_LAST_CHECKED),
    getMeta(META_SCORPION_LAST_SUCCESS),
    countImportedScorpionLeads(),
    getMeta(META_SCORPION_LAST_ERROR)
  );
  return {
    connected,
    configured: isMicrosoftConfigured() || graphMockEnabled(),
    mailReadGranted,
    needsReconnect: false,
    lastCheckedAt: angi.lastCheckedAt || scorpion.lastCheckedAt,
    lastSuccessAt: angi.lastSuccessAt || scorpion.lastSuccessAt,
    importedCount: angi.importedCount + scorpion.importedCount,
    lastError: angi.lastError || scorpion.lastError,
    checking: Boolean(checkInFlight),
    lastEmailImportAt: isoOrNull(getMeta(META_LAST_EMAIL_IMPORT)),
    sources: { angi, scorpion },
  };
}

function graphLeadPollerCanRun(): boolean {
  if (graphMockEnabled()) return true;
  return isMicrosoftConnected() && microsoftTokenHasMailRead();
}

async function runThirdPartyLeadCheck(): Promise<AngiLeadCheckResult> {
  migrateAngiLeadsToThirdParty();
  if (!graphLeadPollerCanRun()) {
    return { ok: true, imported: 0, skipped: 0, ignored: 0, error: null };
  }
  const started = Date.now();
  setMeta(META_LAST_CHECKED, String(started));
  setMeta(META_SCORPION_LAST_CHECKED, String(started));
  try {
    if (!graphMockEnabled()) {
      if (!isMicrosoftConnected()) {
        throw new Error('Microsoft 365 is not connected.');
      }
      if (!microsoftTokenHasMailRead()) {
        return { ok: true, imported: 0, skipped: 0, ignored: 0, error: null };
      }
    }
    const messages = await listThirdPartyGraphMessages();
    let imported = 0;
    let skipped = 0;
    let ignored = 0;
    let newestAngi = getMeta(META_WATERMARK);
    let newestScorpion = getMeta(META_SCORPION_WATERMARK);
    for (const message of messages) {
      if (isAngiCandidate(message.fromAddress)) {
        const result = importAngiLeadMessage(message);
        if (result.outcome === 'imported') imported += 1;
        else if (result.outcome === 'ignored' || result.outcome === 'invalid') ignored += 1;
        else skipped += 1;
        if (message.receivedDateTime && (!newestAngi || message.receivedDateTime > newestAngi)) {
          newestAngi = message.receivedDateTime;
        }
        continue;
      }
      const result = importScorpionLeadMessage(message);
      if (result.outcome === 'imported') imported += 1;
      else if (result.outcome === 'ignored' || result.outcome === 'invalid') ignored += 1;
      else skipped += 1;
      if (message.receivedDateTime && (!newestScorpion || message.receivedDateTime > newestScorpion)) {
        newestScorpion = message.receivedDateTime;
      }
    }
    if (newestAngi) setMeta(META_WATERMARK, newestAngi);
    if (newestScorpion) setMeta(META_SCORPION_WATERMARK, newestScorpion);
    setMeta(META_BACKFILL_DONE, '1');
    setMeta(META_SCORPION_BACKFILL_DONE, '1');
    setMeta(META_LAST_SUCCESS, String(Date.now()));
    setMeta(META_SCORPION_LAST_SUCCESS, String(Date.now()));
    setMeta(META_LAST_ERROR, '');
    setMeta(META_SCORPION_LAST_ERROR, '');
    console.log(
      `3rd party lead check finished: imported=${imported} skipped=${skipped} ignored=${ignored} scanned=${messages.length}`
    );
    return { ok: true, imported, skipped, ignored, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : '3rd party lead check failed.';
    setMeta(META_LAST_ERROR, message.slice(0, 240));
    setMeta(META_SCORPION_LAST_ERROR, message.slice(0, 240));
    console.warn('3rd party lead check failed:', message.slice(0, 240));
    return { ok: false, imported: 0, skipped: 0, ignored: 0, error: message.slice(0, 240) };
  }
}

export async function checkAngiLeadEmails(): Promise<AngiLeadCheckResult> {
  if (checkInFlight) return checkInFlight;
  const pending = runThirdPartyLeadCheck().finally(() => {
    if (checkInFlight === pending) checkInFlight = null;
  });
  checkInFlight = pending;
  return pending;
}

export const checkThirdPartyLeadEmails = checkAngiLeadEmails;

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
  migrateAngiLeadsToThirdParty();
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
  const statusHandler = (_req: Request, res: Response) => {
    migrateAngiLeadsToThirdParty();
    res.json(buildAngiLeadImportStatus());
  };
  const checkHandler = async (_req: Request, res: Response) => {
    const result = await checkAngiLeadEmails();
    if (!result.ok) {
      sendError(res, 400, result.error || '3rd party lead check failed.');
      return;
    }
    res.json({ ...result, status: buildAngiLeadImportStatus() });
  };
  const importHandler = async (req: Request, res: Response) => {
    if (!(await authorizeLeadEmailImport(req))) {
      sendError(res, 401, 'Sign in or send the lead import secret to import lead emails.');
      return;
    }
    const parsed = parsePushedLeadEmailBody(req.body);
    if (!parsed.ok) {
      sendError(res, 400, parsed.error);
      return;
    }
    migrateAngiLeadsToThirdParty();
    const results = parsed.emails.map((email) => importPushedLeadEmail(email));
    if (results.length) setMeta(META_LAST_EMAIL_IMPORT, String(Date.now()));
    res.json({ results, status: buildAngiLeadImportStatus() });
  };

  app.get('/api/angi-leads/status', statusHandler);
  app.post('/api/angi-leads/check', checkHandler);
  app.get('/api/third-party-leads/status', statusHandler);
  app.post('/api/third-party-leads/check', checkHandler);
  app.post('/api/third-party-leads/import-email', importHandler);
}

export function isPublicThirdPartyLeadImportPath(pathname: string): boolean {
  return pathname === '/third-party-leads/import-email';
}

function leadImportSecret(): string {
  return String(process.env.THIRD_PARTY_LEAD_IMPORT_SECRET || '').trim();
}

function requestBearerToken(req: Request): string {
  const header = String(req.headers.authorization || '').trim();
  if (!/^bearer\s+/i.test(header)) return '';
  return header.replace(/^bearer\s+/i, '').trim();
}

async function authorizeLeadEmailImport(req: Request): Promise<boolean> {
  const secret = leadImportSecret();
  const bearer = requestBearerToken(req);
  if (secret && bearer && bearer === secret) return true;
  try {
    const identity = await getIdentity(req);
    return Boolean(identity.verified && identity.kind === 'person');
  } catch {
    return false;
  }
}

function asOptionalString(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function parsePushedLeadEmailBody(
  body: unknown
): { ok: true; emails: AngiGraphMessage[] } | { ok: false; error: string } {
  const rows = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : null;
  if (!rows) {
    return { ok: false, error: 'Send one lead email object or an array of up to 50 emails.' };
  }
  if (!rows.length) {
    return { ok: false, error: 'Send at least one lead email.' };
  }
  if (rows.length > MAX_PUSHED_EMAILS) {
    return { ok: false, error: `Send at most ${MAX_PUSHED_EMAILS} emails per request.` };
  }
  const emails: AngiGraphMessage[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      return { ok: false, error: 'Each email must be an object with id, subject, receivedDateTime, and fromAddress.' };
    }
    const record = row as PushedLeadEmailInput;
    const id = asOptionalString(record.id).trim();
    const subject = asOptionalString(record.subject);
    const receivedDateTime = asOptionalString(record.receivedDateTime).trim();
    const fromAddress = parseMailboxAddress(asOptionalString(record.fromAddress) || asOptionalString(record.fromName));
    if (!id || !fromAddress || !receivedDateTime) {
      return { ok: false, error: 'Each email needs id, subject, receivedDateTime, and fromAddress.' };
    }
    emails.push({
      id,
      internetMessageId: asOptionalString(record.internetMessageId).trim() || undefined,
      subject,
      receivedDateTime,
      fromAddress,
      html: asOptionalString(record.html),
      text: asOptionalString(record.text),
    });
  }
  return { ok: true, emails };
}

function findLeadByInternetMessageId(internetMessageId: string): { id: string; data: Record<string, unknown> } | null {
  const needle = String(internetMessageId || '').trim();
  if (!needle) return null;
  for (const row of listDocs('salesLeads')) {
    if (String(row.data.internetMessageId || '') === needle) return row;
  }
  return null;
}

function mapImportOutcome(
  id: string,
  source: 'angi' | 'scorpion' | null,
  outcome: string,
  leadId: string,
  reason?: string
): PushedLeadEmailResult {
  if (outcome === 'imported') {
    return { id, source, status: 'created', leadId: leadId || undefined };
  }
  if (outcome === 'duplicate' || outcome === 'attached') {
    return {
      id,
      source,
      status: 'duplicate',
      leadId: leadId || undefined,
      reason: outcome === 'attached' ? 'attached_to_existing_lead' : reason,
    };
  }
  if (outcome === 'invalid') {
    return { id, source, status: 'error', leadId: leadId || undefined, reason: reason || 'invalid_lead_email' };
  }
  return { id, source, status: 'ignored', leadId: leadId || undefined, reason: reason || 'not_a_lead' };
}

export function importPushedLeadEmail(message: AngiGraphMessage): PushedLeadEmailResult {
  const id = String(message.id || '').trim();
  try {
    const internetMessageId = String(message.internetMessageId || '').trim();
    if (internetMessageId) {
      const existingLead = findLeadByInternetMessageId(internetMessageId);
      if (existingLead) {
        const source = String(existingLead.data.source || '').toLowerCase() === 'scorpion' ? 'scorpion' : 'angi';
        return {
          id,
          source,
          status: 'duplicate',
          leadId: existingLead.id,
          reason: 'internet_message_id',
        };
      }
      const angiProcessed = getAngiProcessedMessageByInternetMessageId(internetMessageId);
      if (angiProcessed) {
        return mapImportOutcome(
          id,
          'angi',
          processedOutcomeAsDuplicate(angiProcessed.outcome),
          angiProcessed.leadId,
          'internet_message_id'
        );
      }
      const scorpionProcessed = getScorpionProcessedMessageByInternetMessageId(internetMessageId);
      if (scorpionProcessed) {
        return mapImportOutcome(
          id,
          'scorpion',
          processedOutcomeAsDuplicate(scorpionProcessed.outcome),
          scorpionProcessed.leadId,
          'internet_message_id'
        );
      }
    }

    const fromAddress = parseMailboxAddress(message.fromAddress);
    const subject = String(message.subject || '');
    if (fromAddress === 'newlead@homeadvisor.com' || /^New Opportunity:/i.test(subject.trim())) {
      importAngiLeadMessage({ ...message, fromAddress });
      return { id, source: null, status: 'ignored', reason: 'homeadvisor_opportunity' };
    }
    if (isAngiCandidate(fromAddress)) {
      const result = importAngiLeadMessage({ ...message, fromAddress });
      return mapImportOutcome(id, 'angi', result.outcome, result.leadId);
    }
    if (isScorpionCandidate(fromAddress, subject)) {
      const result = importScorpionLeadMessage({ ...message, fromAddress });
      return mapImportOutcome(id, 'scorpion', result.outcome, result.leadId);
    }
    return { id, source: null, status: 'ignored', reason: 'not_a_lead' };
  } catch (err) {
    return {
      id,
      source: null,
      status: 'error',
      reason: err instanceof Error ? err.message.slice(0, 180) : 'import_failed',
    };
  }
}
