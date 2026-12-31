import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { normalizePhoneForPodium, isValidEmailAddress } from '../src/utils/phone.ts';
import {
  BLOCKED_PODIUM_LOCATION_UID,
  PREFERRED_PODIUM_LOCATION_UID,
  isBlockedPodiumLocation,
} from './podiumLocationGuard.ts';
import {
  getValidPodiumAccessToken,
  isCurrentPodiumLocationBlocked,
  isPodiumSessionConnected,
  resolvePodiumLocationUid,
} from './podium.ts';
import { getMeta, openStore, setMeta } from './store.ts';

type JsonRecord = Record<string, unknown>;

export const SCORPION_COMMS_CUTOFF_ISO = '2026-12-30T00:00:00-05:00';
const PODIUM_API_BASE = () => String(process.env.PODIUM_API_BASE || 'https://api.podium.com/v4').replace(/\/+$/, '');
const CALL_DELAY_MS = Number(process.env.SCORPION_COMMS_PODIUM_DELAY_MS || 200);

export type ScorpionCommStatus = 'created' | 'existing' | 'skipped' | 'error' | 'duplicate';

export interface ScorpionCommItem {
  scorpionId: string;
  type: string;
  receivedAt: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  summary: string;
  message: string;
  messages: ScorpionCustomerMessage[];
  explicitMessages: boolean;
}

export interface ScorpionCustomerMessage {
  messageId: string;
  receivedAt: string;
  body: string;
  channel: string;
  subject: string;
  direction: string;
  automated: boolean;
}

export interface ScorpionCommResult {
  scorpionId: string;
  status: ScorpionCommStatus;
  podiumContactUid?: string;
  reason?: string;
  tagError?: string;
  noteStatus?: 'added' | 'already' | 'skipped' | 'error';
  noteReason?: string;
  importStatus?: 'imported' | 'partial' | 'skipped' | 'error';
  importReason?: string;
  messages?: Array<{ messageId: string; status: 'imported' | 'already' | 'skipped' | 'error'; reason?: string }>;
  assignStatus?: 'assigned' | 'skipped' | 'error';
  assignReason?: string;
  openStatus?: 'opened' | 'skipped' | 'error';
  openReason?: string;
}

interface StoredComm {
  scorpionId: string;
  status: string;
  podiumContactUid: string;
  tagError: string;
  phone: string;
  email: string;
  error: string;
  message: string;
  noteAddedAt: string;
  noteError: string;
  noteAttemptedAt: string;
  type: string;
  receivedAt: string;
  summary: string;
}

const SCORPION_TAG_META = 'podium_scorpion_tag_uid';
let cachedScorpionTagUid = '';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function scorpionCommsCutoffMs(): number {
  const configured = String(process.env.SCORPION_IMPORT_CUTOFF || '').trim();
  const parsed = Date.parse(configured || SCORPION_COMMS_CUTOFF_ISO);
  return Number.isNaN(parsed) ? Date.parse(SCORPION_COMMS_CUTOFF_ISO) : parsed;
}

export function isScorpionContactCreateEnabled(): boolean {
  const raw = String(process.env.PODIUM_CREATE_SCORPION_CONTACTS ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function importToken(): string {
  return String(process.env.SCORPION_IMPORT_TOKEN || '').trim();
}

function tokensMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (!expected || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function authorizeScorpionCommsImport(req: Request): boolean {
  const expected = importToken();
  if (!expected) return false;
  const header = String(req.headers['x-import-token'] || '').trim();
  return tokensMatch(header, expected);
}

function stableScorpionId(item: JsonRecord): string {
  const given = text(item.scorpionId);
  if (given) return given;
  const basis = [text(item.type), text(item.receivedAt), text(item.phone), text(item.email)].join('|');
  return crypto.createHash('sha256').update(basis).digest('hex');
}

export function parseScorpionCommItem(value: unknown): ScorpionCommItem | null {
  const item = asRecord(value);
  const receivedAt = text(item.receivedAt);
  if (!receivedAt || Number.isNaN(Date.parse(receivedAt))) return null;
  return {
    scorpionId: stableScorpionId(item),
    type: text(item.type) || 'other',
    receivedAt,
    name: text(item.name),
    phone: normalizePhoneForPodium(text(item.phone)),
    email: text(item.email).toLowerCase(),
    address: text(item.address),
    summary: text(item.summary),
    message: typeof item.message === 'string' ? item.message : '',
    messages: parseCustomerMessages(item, stableScorpionId(item), receivedAt),
    explicitMessages: Array.isArray(item.messages),
  };
}

function parseCustomerMessages(item: JsonRecord, scorpionId: string, receivedAt: string): ScorpionCustomerMessage[] {
  const rawMessages = Array.isArray(item.messages) ? item.messages : null;
  if (!rawMessages) {
    const body = typeof item.message === 'string' ? item.message : '';
    if (!body.trim()) return [];
    return [{
      messageId: scorpionId,
      receivedAt,
      body,
      channel: text(item.type) || 'other',
      subject: '',
      direction: 'inbound',
      automated: false,
    }];
  }
  const parsed: ScorpionCustomerMessage[] = [];
  for (const raw of rawMessages) {
    const row = asRecord(raw);
    const body = typeof row.body === 'string' ? row.body : '';
    const messageReceivedAt = text(row.receivedAt) || receivedAt;
    if (!body.trim() || Number.isNaN(Date.parse(messageReceivedAt))) continue;
    const messageId = text(row.messageId) || crypto.createHash('sha256').update(`${scorpionId}|${messageReceivedAt}|${body}`).digest('hex');
    const sender = `${text(row.sender)} ${text(row.from)} ${text(row.author)}`.toLowerCase();
    parsed.push({
      messageId,
      receivedAt: messageReceivedAt,
      body,
      channel: text(row.channel) || text(item.type) || 'other',
      subject: text(row.subject),
      direction: text(row.direction).toLowerCase() || 'inbound',
      automated: row.automated === true || sender.includes('messaging assistant'),
    });
  }
  return parsed;
}

function readStored(scorpionId: string): StoredComm | null {
  const row = openStore()
    .prepare('SELECT scorpion_id, status, podium_contact_uid, tag_error, phone, email, error, message, note_added_at, note_error, note_attempted_at, type, received_at, summary FROM scorpion_comms WHERE scorpion_id = ?')
    .get(scorpionId) as
    | {
        scorpion_id: string;
        status: string;
        podium_contact_uid: string;
        tag_error: string;
        phone: string;
        email: string;
        error: string;
        message: string;
        note_added_at: string;
        note_error: string;
        note_attempted_at: string;
        type: string;
        received_at: string;
        summary: string;
      }
    | undefined;
  if (!row) return null;
  return {
    scorpionId: row.scorpion_id,
    status: row.status,
    podiumContactUid: row.podium_contact_uid,
    tagError: row.tag_error || '',
    phone: row.phone || '',
    email: row.email || '',
    error: row.error || '',
    message: row.message || '',
    noteAddedAt: row.note_added_at || '',
    noteError: row.note_error || '',
    noteAttemptedAt: row.note_attempted_at || '',
    type: row.type || '',
    receivedAt: row.received_at || '',
    summary: row.summary || '',
  };
}

function writeStored(
  item: ScorpionCommItem,
  status: string,
  podiumContactUid: string,
  error: string,
  tagError = ''
): void {
  openStore()
    .prepare(
      `INSERT INTO scorpion_comms (
        scorpion_id, type, received_at, name, phone, email, address, summary, message, status, podium_contact_uid, error, tag_error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scorpion_id) DO UPDATE SET
        type = excluded.type,
        received_at = excluded.received_at,
        name = excluded.name,
        phone = excluded.phone,
        email = excluded.email,
        address = excluded.address,
        summary = excluded.summary,
        message = CASE WHEN excluded.message != '' THEN excluded.message ELSE scorpion_comms.message END,
        status = excluded.status,
        podium_contact_uid = excluded.podium_contact_uid,
        error = excluded.error,
        tag_error = excluded.tag_error,
        updated_at = excluded.updated_at`
    )
    .run(
      item.scorpionId,
      item.type,
      item.receivedAt,
      item.name,
      item.phone,
      item.email,
      item.address,
      item.summary,
      item.message,
      status,
      podiumContactUid,
      error,
      tagError,
      Date.now()
    );
}

function contactUidFromPayload(payload: JsonRecord): string {
  const data = asRecord(payload.data);
  const identifier = text(data.identifier) || text(payload.identifier);
  const uid = text(data.uid) || text(payload.uid) || text(data.id) || text(payload.id);
  if (uid) return uid;
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(identifier)) return identifier;
  return '';
}

function isMissingCreateUidError(error: string): boolean {
  return error.includes('did not return a uid');
}

function retryAfterMs(response: globalThis.Response, attempt: number): number {
  const raw = response.headers.get('retry-after') || '';
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(30_000, seconds * 1000);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.min(30_000, Math.max(0, dateMs - Date.now()));
  return Math.min(8000, 400 * 2 ** attempt);
}

let podiumQueue: Promise<void> = Promise.resolve();

async function podiumRequest(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: JsonRecord
): Promise<{ ok: boolean; status: number; json: JsonRecord }> {
  if (path.includes(BLOCKED_PODIUM_LOCATION_UID) || JSON.stringify(body || {}).includes(BLOCKED_PODIUM_LOCATION_UID)) {
    throw new Error('Refusing to use blocked Test Location A.');
  }
  const run = podiumQueue.then(async () => {
    if (CALL_DELAY_MS > 0) await sleep(CALL_DELAY_MS);
    const token = await getValidPodiumAccessToken();
    let response: globalThis.Response | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      response = await fetch(`${PODIUM_API_BASE()}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status !== 429) break;
      const waitMs = retryAfterMs(response, attempt);
      console.warn(`Scorpion comms Podium rate limited ${method} ${path}; retrying in ${waitMs}ms.`);
      await sleep(waitMs);
    }
    if (!response) throw new Error(`Podium request failed for ${path}`);
    const raw = await response.text();
    let json: JsonRecord = {};
    if (raw) {
      try {
        json = asRecord(JSON.parse(raw) as unknown);
      } catch {
        json = { raw: raw.slice(0, 300) };
      }
    }
    return { ok: response.ok, status: response.status, json };
  });
  podiumQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function lookupContact(identifier: string): Promise<{ found: boolean; uid: string; status: number }> {
  const result = await podiumRequest('GET', `/contacts/${encodeURIComponent(identifier)}`);
  if (result.status === 404) return { found: false, uid: '', status: 404 };
  if (!result.ok) return { found: false, uid: '', status: result.status };
  const uid = contactUidFromPayload(result.json);
  return { found: Boolean(uid), uid, status: result.status };
}

export function buildScorpionContactCreateBody(item: ScorpionCommItem, tagUid = ''): JsonRecord {
  const body: JsonRecord = {
    name: item.name || item.phone || item.email || 'Scorpion contact',
    locations: [PREFERRED_PODIUM_LOCATION_UID],
  };
  if (item.phone) body.phoneNumber = item.phone;
  if (item.email && isValidEmailAddress(item.email)) body.email = item.email;
  if (item.address) body.address = { addressLine1: item.address };
  if (tagUid) body.tags = [tagUid];
  return body;
}

function tagRows(payload: JsonRecord): JsonRecord[] {
  if (Array.isArray(payload.data)) return payload.data.map(asRecord);
  const data = asRecord(payload.data);
  if (Array.isArray(data.tags)) return data.tags.map(asRecord);
  return [];
}

function tagName(row: JsonRecord): string {
  return text(row.label) || text(row.name) || text(row.description);
}

async function resolveScorpionTagUid(): Promise<string> {
  const override = String(process.env.PODIUM_SCORPION_TAG_UID || '').trim();
  if (override) return override;
  if (cachedScorpionTagUid) return cachedScorpionTagUid;
  const stored = getMeta(SCORPION_TAG_META).trim();
  if (stored) {
    cachedScorpionTagUid = stored;
    return stored;
  }
  let cursor = '';
  for (let page = 0; page < 5; page += 1) {
    const path = cursor
      ? `/contact_tags?limit=100&cursor=${encodeURIComponent(cursor)}`
      : '/contact_tags?limit=100';
    const result = await podiumRequest('GET', path);
    if (!result.ok) throw new Error(`Podium tag lookup failed (${result.status}).`);
    const match = tagRows(result.json).find((row) => tagName(row).toLowerCase() === 'scorpion');
    const uid = match ? text(match.uid) || text(match.id) : '';
    if (uid) {
      cachedScorpionTagUid = uid;
      setMeta(SCORPION_TAG_META, uid);
      return uid;
    }
    const metadata = asRecord(result.json.metadata);
    const next = text(metadata.nextCursor) || text(metadata.cursor) || text(result.json.nextCursor);
    if (!next) break;
    cursor = next;
  }
  throw new Error('Podium tag named Scorpion was not found.');
}

async function applyScorpionTag(item: Pick<ScorpionCommItem, 'phone' | 'email'>, contactUid: string): Promise<void> {
  const tagUid = await resolveScorpionTagUid();
  const identifier = item.phone || item.email || contactUid;
  const result = await podiumRequest(
    'POST',
    `/contacts/${encodeURIComponent(identifier)}/tags/${encodeURIComponent(tagUid)}`
  );
  if (!result.ok && result.status !== 202 && result.status !== 409) {
    throw new Error(`Podium tag apply failed (${result.status}).`);
  }
}

export function resetScorpionTagCacheForTests(): void {
  cachedScorpionTagUid = '';
}

async function assertMonomoyLocation(): Promise<void> {
  if (!isPodiumSessionConnected()) throw new Error('Podium is not connected.');
  if (isCurrentPodiumLocationBlocked()) throw new Error('Podium is connected to blocked Test Location A.');
  const locationUid = await resolvePodiumLocationUid();
  if (isBlockedPodiumLocation(locationUid) || locationUid !== PREFERRED_PODIUM_LOCATION_UID) {
    throw new Error('Scorpion contact create only uses the Monomoy Mechanical Podium location.');
  }
}

async function findExistingContact(item: ScorpionCommItem): Promise<string> {
  if (item.phone) {
    const byPhone = await lookupContact(item.phone);
    if (byPhone.found) return byPhone.uid;
    if (byPhone.status !== 404) throw new Error(`Podium phone lookup failed (${byPhone.status}).`);
  }
  if (item.email && isValidEmailAddress(item.email)) {
    const byEmail = await lookupContact(item.email);
    if (byEmail.found) return byEmail.uid;
    if (byEmail.status !== 404) throw new Error(`Podium email lookup failed (${byEmail.status}).`);
  }
  return '';
}

async function createContact(item: ScorpionCommItem, tagUid: string): Promise<string> {
  const body = buildScorpionContactCreateBody(item, tagUid);
  const result = await podiumRequest('POST', '/contacts', body);
  console.log('Scorpion comms Podium create response', {
    status: result.status,
    keys: Object.keys(result.json),
    dataKeys: Object.keys(asRecord(result.json.data)),
  });
  if (!result.ok && result.status !== 202) {
    throw new Error(`Podium contact create failed (${result.status}).`);
  }
  const uid = contactUidFromPayload(result.json);
  if (uid) return uid;
  const lookedUp = await findExistingContact(item);
  if (lookedUp) return lookedUp;
  throw new Error('Podium contact create did not return a uid.');
}

function contactKey(item: ScorpionCommItem): string {
  return item.phone || item.email;
}

export function isScorpionMessageNotesEnabled(): boolean {
  const raw = String(process.env.PODIUM_SCORPION_MESSAGE_NOTES ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function formatReceivedAtEt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatScorpionMessageNote(item: Pick<ScorpionCommItem, 'type' | 'receivedAt' | 'message' | 'summary'>): string {
  const body = item.message.trim() || item.summary.trim();
  if (!body) return '';
  return `Scorpion message (${item.type}, ${formatReceivedAtEt(item.receivedAt)}):\n${body}`;
}

function isScorpionCallType(type: string): boolean {
  return type.trim().toLowerCase() === 'call';
}

function phoneDigits(value: string): string {
  const digits = value.replace(/\D+/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
}

function conversationUidFromContact(payload: JsonRecord): string[] {
  const data = asRecord(payload.data);
  const conversations = Array.isArray(data.conversations)
    ? data.conversations
    : Array.isArray(payload.conversations)
      ? payload.conversations
      : [];
  const uids: string[] = [];
  for (const entry of conversations) {
    const uid = text(asRecord(entry).uid) || text(entry);
    if (uid && !uids.includes(uid)) uids.push(uid);
  }
  return uids;
}

function contactRecord(payload: JsonRecord): JsonRecord {
  const data = asRecord(payload.data);
  return Object.keys(data).length > 0 ? data : payload;
}

function identifiersFromContact(payload: JsonRecord): { phones: string[]; emails: string[] } {
  const contact = contactRecord(payload);
  const phones = new Set<string>();
  const emails = new Set<string>();
  const addPhone = (value: unknown) => {
    const normalized = normalizePhoneForPodium(text(value));
    if (normalized) phones.add(normalized);
  };
  const addEmail = (value: unknown) => {
    const email = text(value).toLowerCase();
    if (email.includes('@')) emails.add(email);
  };
  for (const phone of Array.isArray(contact.phoneNumbers) ? contact.phoneNumbers : []) addPhone(phone);
  for (const email of Array.isArray(contact.emails) ? contact.emails : []) addEmail(email);
  for (const channel of Array.isArray(contact.channels) ? contact.channels : []) {
    const row = asRecord(channel);
    const identifier = text(row.identifier);
    if (identifier.includes('@')) addEmail(identifier);
    else addPhone(identifier);
  }
  return { phones: [...phones], emails: [...emails] };
}

async function loadContactByIdentifier(identifier: string): Promise<JsonRecord | null> {
  if (!identifier) return null;
  const result = await podiumRequest('GET', `/contacts/${encodeURIComponent(identifier)}`);
  if (!result.ok) return null;
  return result.json;
}

async function conversationIsMonomoy(conversationUid: string): Promise<boolean> {
  const result = await podiumRequest('GET', `/conversations/${encodeURIComponent(conversationUid)}`);
  if (!result.ok) return false;
  const conversation = contactRecord(result.json);
  const locationUid = text(conversation.locationUid) || text(asRecord(conversation.location).uid);
  if (!locationUid) return true;
  return locationUid === PREFERRED_PODIUM_LOCATION_UID && !isBlockedPodiumLocation(locationUid);
}

function conversationMatchesIdentifiers(
  conversation: JsonRecord,
  phones: Set<string>,
  emails: Set<string>
): boolean {
  const locationUid = text(conversation.locationUid) || text(asRecord(conversation.location).uid);
  if (locationUid && (locationUid !== PREFERRED_PODIUM_LOCATION_UID || isBlockedPodiumLocation(locationUid))) {
    return false;
  }
  const channel = asRecord(conversation.channel);
  const identifier = text(channel.identifier);
  if (!identifier) return false;
  if (identifier.includes('@')) return emails.has(identifier.toLowerCase());
  const digits = phoneDigits(identifier);
  if (!digits) return false;
  for (const phone of phones) {
    if (phoneDigits(phone) === digits) return true;
  }
  return false;
}

async function findConversationUid(input: {
  phone: string;
  email: string;
  extraPhones?: string[];
  extraEmails?: string[];
}): Promise<string> {
  const lookupIds = [input.phone, input.email, ...(input.extraPhones || []), ...(input.extraEmails || [])].filter(
    (value, index, all) => Boolean(value) && all.indexOf(value) === index
  );
  const phones = new Set<string>([input.phone, ...(input.extraPhones || [])].filter(Boolean));
  const emails = new Set<string>([input.email, ...(input.extraEmails || [])].map((value) => value.toLowerCase()).filter(Boolean));

  for (const identifier of lookupIds) {
    const payload = await loadContactByIdentifier(identifier);
    if (!payload) continue;
    const fromContact = identifiersFromContact(payload);
    for (const phone of fromContact.phones) phones.add(phone);
    for (const email of fromContact.emails) emails.add(email);
    for (const conversationUid of conversationUidFromContact(payload)) {
      if (await conversationIsMonomoy(conversationUid)) return conversationUid;
    }
  }

  let cursor = '';
  for (let page = 0; page < 40; page += 1) {
    const path = cursor
      ? `/conversations?cursor=${encodeURIComponent(cursor)}`
      : `/conversations?limit=100&locationUid=${encodeURIComponent(PREFERRED_PODIUM_LOCATION_UID)}&order=desc`;
    const result = await podiumRequest('GET', path);
    if (!result.ok) break;
    const rows = Array.isArray(result.json.data) ? result.json.data.map(asRecord) : [];
    for (const conversation of rows) {
      if (!conversationMatchesIdentifiers(conversation, phones, emails)) continue;
      const uid = text(conversation.uid);
      if (uid) return uid;
    }
    const metadata = asRecord(result.json.metadata);
    const next = text(metadata.nextCursor) || text(metadata.cursor) || text(result.json.nextCursor);
    if (!next || rows.length === 0) break;
    cursor = next;
  }
  return '';
}

function saveNoteState(scorpionId: string, noteAddedAt: string, noteError: string): void {
  openStore()
    .prepare(
      'UPDATE scorpion_comms SET note_added_at = ?, note_error = ?, note_attempted_at = ?, updated_at = ? WHERE scorpion_id = ?'
    )
    .run(noteAddedAt, noteError, new Date().toISOString(), Date.now(), scorpionId);
}

function updateStoredMessage(scorpionId: string, message: string): void {
  if (!message) return;
  openStore()
    .prepare('UPDATE scorpion_comms SET message = ?, updated_at = ? WHERE scorpion_id = ?')
    .run(message, Date.now(), scorpionId);
}

async function addScorpionMessageNote(
  item: ScorpionCommItem,
  dryRun: boolean
): Promise<{ noteStatus: 'added' | 'already' | 'skipped' | 'error'; noteReason?: string }> {
  const stored = readStored(item.scorpionId);
  if (stored?.noteAddedAt) return { noteStatus: 'already' };
  const noteBody = `Imported from Scorpion (${item.type || stored?.type || 'other'})`;
  if (!isScorpionMessageNotesEnabled()) return { noteStatus: 'skipped', noteReason: 'notes_disabled' };
  if (dryRun) return { noteStatus: 'skipped', noteReason: 'dry_run' };
  try {
    await assertMonomoyLocation();
    const conversationUid = await findConversationUid({
      phone: item.phone || stored?.phone || '',
      email: item.email || stored?.email || '',
    });
    if (!conversationUid) throw new Error('No Podium conversation exists yet for an internal note.');
    const result = await podiumRequest('POST', `/conversations/${encodeURIComponent(conversationUid)}/notes`, {
      body: noteBody,
      senderName: 'Monomoy Mechanical',
    });
    if (!result.ok) throw new Error(podiumWriteError('Podium conversation note failed', result));
    saveNoteState(item.scorpionId, new Date().toISOString(), '');
    return { noteStatus: 'added' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Podium conversation note failed.';
    saveNoteState(item.scorpionId, '', reason.slice(0, 240));
    return { noteStatus: 'error', noteReason: reason };
  }
}

const HELD_CREATED_BACKFILL = [
  { scorpionId: 'msg-form-2026-12-30T13:56:00-05:00-7743686812', name: 'Ian Silva', phone: '+17743686812' },
  { scorpionId: 'msg-form-2026-12-30T11:48:00-05:00-5086486182', name: 'Jose Pereira', phone: '+15086486182' },
  { scorpionId: 'msg-thumbtack-2026-12-31T10:04:00-05:00-2136864655', name: 'Ron Anderson', phone: '+12136864655' },
];

export function isScorpionMessageImportEnabled(): boolean {
  const raw = String(process.env.PODIUM_SCORPION_IMPORT_MESSAGES ?? 'false').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'on';
}

function scorpionImportTestPhone(): string {
  return normalizePhoneForPodium(String(process.env.SCORPION_IMPORT_TEST_PHONE || '').trim());
}

function podiumPublishedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function sanitizePodiumDetail(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [redacted]')
    .replace(/"(access_token|refresh_token|token|authorization)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

function podiumWriteError(prefix: string, result: { status: number; json: JsonRecord }): string {
  const detail = sanitizePodiumDetail(JSON.stringify(result.json || {}));
  const message = detail && detail !== '{}' ? `${prefix} (${result.status}): ${detail}` : `${prefix} (${result.status}).`;
  console.warn(message);
  return message;
}

function messageImportAllowed(phone: string): boolean {
  if (isScorpionMessageImportEnabled()) return true;
  const testPhone = scorpionImportTestPhone();
  return Boolean(testPhone && phone && phone === testPhone);
}

function isHeldCreatedBackfill(item: Pick<ScorpionCommItem, 'scorpionId' | 'name' | 'phone'>): boolean {
  return HELD_CREATED_BACKFILL.some(
    (row) => row.scorpionId === item.scorpionId || (row.name === item.name && row.phone === item.phone)
  );
}

export function scorpionHeaderIncludesTime(): boolean {
  const raw = String(process.env.SCORPION_HEADER_INCLUDE_TIME ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function formatScorpionHeaderTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';
  return `${value('month')} ${value('day')} ${value('hour')}:${value('minute')} ${value('dayPeriod')}`;
}

export function formatScorpionImportedBody(receivedAt: string, body: string): string {
  const time = scorpionHeaderIncludesTime() ? `${formatScorpionHeaderTime(receivedAt)}. ` : '';
  const header = `[Via Scorpion: ${time}Customer contacted a different number. Let them know you're from Monomoy Mechanical]`;
  return `${header}\n\n${body}`;
}

function isCustomerInboundMessage(message: ScorpionCustomerMessage): boolean {
  if (message.automated) return false;
  if (message.direction && message.direction !== 'inbound') return false;
  return Boolean(message.body.trim());
}

function saveCustomerMessage(
  scorpionId: string,
  message: ScorpionCustomerMessage,
  importStatus: string,
  importError: string,
  importedAt: string
): void {
  openStore()
    .prepare(
      `INSERT INTO scorpion_comm_messages (
        message_id, scorpion_id, received_at, body, channel, subject, import_status, import_error, imported_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_id) DO UPDATE SET
        body = excluded.body,
        channel = excluded.channel,
        subject = excluded.subject,
        import_status = excluded.import_status,
        import_error = excluded.import_error,
        imported_at = CASE WHEN scorpion_comm_messages.imported_at != '' THEN scorpion_comm_messages.imported_at ELSE excluded.imported_at END,
        updated_at = excluded.updated_at`
    )
    .run(
      message.messageId,
      scorpionId,
      message.receivedAt,
      message.body,
      message.channel,
      message.subject,
      importStatus,
      importError,
      importedAt,
      Date.now()
    );
}

function listStoredErrorMessages(scorpionId: string): ScorpionCustomerMessage[] {
  const rows = openStore()
    .prepare(
      `SELECT message_id, received_at, body, channel, subject
       FROM scorpion_comm_messages
       WHERE scorpion_id = ? AND imported_at = '' AND import_status = 'error'`
    )
    .all(scorpionId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    messageId: String(row.message_id || ''),
    receivedAt: String(row.received_at || ''),
    body: String(row.body || ''),
    channel: String(row.channel || ''),
    subject: String(row.subject || ''),
    direction: 'inbound',
    automated: false,
  }));
}

function readImportedMessage(messageId: string): { importedAt: string } | null {
  const row = openStore()
    .prepare('SELECT imported_at FROM scorpion_comm_messages WHERE message_id = ?')
    .get(messageId) as { imported_at: string } | undefined;
  if (!row) return null;
  return { importedAt: row.imported_at || '' };
}

function listMessagesFor(scorpionId: string): Array<Record<string, unknown>> {
  const rows = openStore()
    .prepare(
      `SELECT message_id, received_at, body, channel, subject, import_status, import_error, imported_at
       FROM scorpion_comm_messages WHERE scorpion_id = ? ORDER BY received_at ASC`
    )
    .all(scorpionId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    messageId: String(row.message_id || ''),
    receivedAt: String(row.received_at || ''),
    body: String(row.body || ''),
    channel: String(row.channel || ''),
    subject: String(row.subject || ''),
    importStatus: String(row.import_status || ''),
    importError: String(row.import_error || ''),
    importedAt: String(row.imported_at || ''),
  }));
}

async function resolvePodiumImportIdentity(
  item: ScorpionCommItem,
  stored: StoredComm
): Promise<{ name: string; phone: string; email: string }> {
  const identifiers = [item.phone || stored.phone, item.email || stored.email].filter(Boolean);
  for (const identifier of identifiers) {
    const payload = await loadContactByIdentifier(identifier);
    if (!payload) continue;
    const contact = contactRecord(payload);
    const ids = identifiersFromContact(payload);
    return {
      name: text(contact.name) || item.name || stored.phone || 'Scorpion contact',
      phone: ids.phones[0] || item.phone || stored.phone,
      email: ids.emails[0] || item.email || stored.email,
    };
  }
  return {
    name: item.name || 'Scorpion contact',
    phone: item.phone || stored.phone,
    email: item.email || stored.email,
  };
}

async function importContactMessages(
  item: ScorpionCommItem,
  dryRun: boolean,
  backfillCreated: boolean
): Promise<
  Pick<
    ScorpionCommResult,
    'importStatus' | 'importReason' | 'messages' | 'noteStatus' | 'noteReason' | 'assignStatus' | 'assignReason' | 'openStatus' | 'openReason'
  >
> {
  const stored = readStored(item.scorpionId);
  if (!stored || (stored.status !== 'created' && stored.status !== 'existing')) {
    return {
      importStatus: 'skipped',
      importReason: 'not_imported_contact',
      noteStatus: 'skipped',
      noteReason: 'not_imported_contact',
      assignStatus: 'skipped',
      assignReason: 'not_imported_contact',
      openStatus: 'skipped',
      openReason: 'not_imported_contact',
    };
  }
  const existingContact = stored.status === 'existing';
  const noteSkip = existingContact
    ? { noteStatus: 'skipped' as const, noteReason: 'existing contact' }
    : null;
  if (isHeldCreatedBackfill(item) && !backfillCreated && !item.explicitMessages) {
    return {
      importStatus: 'skipped',
      importReason: 'held_for_explicit_backfill',
      ...(noteSkip || { noteStatus: 'skipped' as const, noteReason: 'held_for_explicit_backfill' }),
      assignStatus: 'skipped',
      assignReason: 'held_for_explicit_backfill',
      openStatus: 'skipped',
      openReason: 'held_for_explicit_backfill',
    };
  }
  const results: NonNullable<ScorpionCommResult['messages']> = [];
  const testPhone = scorpionImportTestPhone();
  const retryStoredErrors = Boolean(testPhone && (item.phone === testPhone || stored.phone === testPhone));
  const messages = [...item.messages];
  if (retryStoredErrors) {
    for (const storedMessage of listStoredErrorMessages(item.scorpionId)) {
      if (!messages.some((message) => message.messageId === storedMessage.messageId)) messages.push(storedMessage);
    }
  }
  const identity = dryRun
    ? { name: item.name, phone: item.phone || stored.phone, email: item.email || stored.email }
    : await resolvePodiumImportIdentity(item, stored);
  if (!messageImportAllowed(item.phone || stored.phone) && !messageImportAllowed(identity.phone)) {
    for (const message of messages) {
      if (!dryRun && isCustomerInboundMessage(message)) saveCustomerMessage(item.scorpionId, message, 'stored', '', '');
      results.push({ messageId: message.messageId, status: 'skipped', reason: 'import_disabled' });
    }
    return {
      importStatus: 'skipped',
      importReason: 'import_disabled',
      messages: results,
      ...(noteSkip || { noteStatus: 'skipped' as const, noteReason: 'import_disabled' }),
      assignStatus: 'skipped',
      assignReason: 'import_disabled',
      openStatus: 'skipped',
      openReason: 'import_disabled',
    };
  }
  if (dryRun) {
    for (const message of messages) {
      results.push({
        messageId: message.messageId,
        status: 'skipped',
        reason: isCustomerInboundMessage(message) ? 'dry_run' : 'not_customer_inbound',
      });
    }
    return {
      importStatus: 'skipped',
      importReason: 'dry_run',
      messages: results,
      ...(noteSkip || { noteStatus: 'skipped' as const, noteReason: 'dry_run' }),
      assignStatus: 'skipped',
      assignReason: 'dry_run',
      openStatus: 'skipped',
      openReason: 'dry_run',
    };
  }

  let imported = 0;
  let failed = 0;
  for (const message of messages) {
    if (!isCustomerInboundMessage(message)) {
      results.push({ messageId: message.messageId, status: 'skipped', reason: 'not_customer_inbound' });
      continue;
    }
    if (Date.parse(message.receivedAt) < scorpionCommsCutoffMs()) {
      results.push({ messageId: message.messageId, status: 'skipped', reason: 'before_cutoff' });
      continue;
    }
    const existing = readImportedMessage(message.messageId);
    if (existing?.importedAt) {
      results.push({ messageId: message.messageId, status: 'already' });
      continue;
    }
    const channel = identity.phone
      ? { type: 'phone', identifier: identity.phone }
      : { type: 'email', identifier: identity.email };
    if (!channel.identifier) {
      saveCustomerMessage(item.scorpionId, message, 'error', 'missing_channel', '');
      results.push({ messageId: message.messageId, status: 'error', reason: 'missing_channel' });
      failed += 1;
      continue;
    }
    try {
      await assertMonomoyLocation();
      const payload: JsonRecord = {
        body: formatScorpionImportedBody(message.receivedAt, message.body),
        channel,
        contactName: identity.name || item.name || 'Scorpion contact',
        direction: 'inbound',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        publishedAt: podiumPublishedAt(message.receivedAt),
      };
      if (channel.type === 'email') payload.subject = 'Scorpion lead';
      const posted = await podiumRequest('POST', '/import/messages', payload);
      if (!posted.ok) throw new Error(podiumWriteError('Podium message import failed', posted));
      saveCustomerMessage(item.scorpionId, message, 'imported', '', new Date().toISOString());
      results.push({ messageId: message.messageId, status: 'imported' });
      imported += 1;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Podium message import failed.';
      saveCustomerMessage(item.scorpionId, message, 'error', reason.slice(0, 500), '');
      results.push({ messageId: message.messageId, status: 'error', reason });
      failed += 1;
    }
  }

  const note = existingContact
    ? { noteStatus: 'skipped' as const, noteReason: 'existing contact' }
    : imported > 0 || stored.noteAddedAt
      ? await addScorpionMessageNote(item, false)
      : { noteStatus: 'skipped' as const, noteReason: 'no_imported_messages' };
  const importStatus = failed > 0 ? (imported > 0 ? 'partial' : 'error') : imported > 0 ? 'imported' : 'skipped';
  const routed = imported > 0 ? await routeImportedConversation(item, false) : {
    assignStatus: 'skipped' as const,
    assignReason: 'no_new_messages',
    openStatus: 'skipped' as const,
    openReason: 'no_new_messages',
  };
  return { importStatus, messages: results, ...note, ...routed };
}

export function isScorpionAssignEnabled(): boolean {
  const raw = String(process.env.PODIUM_SCORPION_ASSIGN ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

let cachedAssigneeUids: string[] = [];

function userAtMonomoy(row: JsonRecord): boolean {
  const locations = Array.isArray(row.locations) ? row.locations : [];
  if (locations.length === 0) return true;
  return locations.some((entry) => {
    const uid = text(asRecord(entry).uid) || text(entry);
    return uid === PREFERRED_PODIUM_LOCATION_UID;
  });
}

async function resolveScorpionAssigneeUids(): Promise<string[]> {
  const override = String(process.env.PODIUM_SCORPION_ASSIGNEE_UIDS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (override.length > 0) return override;
  if (cachedAssigneeUids.length > 0) return cachedAssigneeUids;
  const wanted = [
    { first: 'matthew', last: 'patalano' },
    { first: 'monica', last: 'houle' },
  ];
  const users: JsonRecord[] = [];
  let cursor = '';
  for (let page = 0; page < 5; page += 1) {
    const path = cursor
      ? `/users?cursor=${encodeURIComponent(cursor)}`
      : '/users?limit=100&includeAgents=false';
    const result = await podiumRequest('GET', path);
    if (!result.ok) throw new Error(podiumWriteError('Podium user lookup failed', result));
    const rows = Array.isArray(result.json.data) ? result.json.data.map(asRecord) : [];
    users.push(...rows);
    const metadata = asRecord(result.json.metadata);
    const next = text(metadata.nextCursor) || text(metadata.cursor);
    if (!next || rows.length === 0) break;
    cursor = next;
  }
  const found = wanted.map((target) => {
    const match = users.find(
      (row) =>
        text(row.firstName).toLowerCase() === target.first &&
        text(row.lastName).toLowerCase() === target.last &&
        userAtMonomoy(row) &&
        row.archived !== true
    );
    return match ? text(match.uid) : '';
  });
  if (found.some((uid) => !uid)) {
    throw new Error('Podium users Matthew Patalano and Monica Houle were not both found.');
  }
  cachedAssigneeUids = found;
  return found;
}

function assigneeUidsFromPayload(payload: JsonRecord): string[] {
  const data = asRecord(payload.data);
  const rows = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(data.assignees)
      ? data.assignees
      : Array.isArray(payload.assignees)
        ? payload.assignees
        : [];
  const uids: string[] = [];
  for (const entry of rows) {
    const row = asRecord(entry);
    const uid = text(row.uid) || text(row.assigneeUid) || text(entry);
    if (uid && !uids.includes(uid)) uids.push(uid);
  }
  const listed = Array.isArray(data.assigneeUids) ? data.assigneeUids : Array.isArray(payload.assigneeUids) ? payload.assigneeUids : [];
  for (const entry of listed) {
    const uid = text(entry);
    if (uid && !uids.includes(uid)) uids.push(uid);
  }
  return uids;
}

async function routeImportedConversation(
  item: ScorpionCommItem,
  dryRun: boolean
): Promise<Pick<ScorpionCommResult, 'assignStatus' | 'assignReason' | 'openStatus' | 'openReason'>> {
  if (!isScorpionAssignEnabled()) {
    return { assignStatus: 'skipped', assignReason: 'assign_disabled', openStatus: 'skipped', openReason: 'assign_disabled' };
  }
  if (dryRun) {
    return { assignStatus: 'skipped', assignReason: 'dry_run', openStatus: 'skipped', openReason: 'dry_run' };
  }
  try {
    await assertMonomoyLocation();
    const stored = readStored(item.scorpionId);
    if (!stored) throw new Error('No stored Scorpion contact exists to assign.');
    const identity = await resolvePodiumImportIdentity(item, stored);
    const conversationUid = await findConversationUid({
      phone: identity.phone || item.phone || stored.phone,
      email: identity.email || item.email || stored.email,
      extraPhones: [item.phone, stored.phone].filter(Boolean),
      extraEmails: [item.email, stored.email].filter(Boolean),
    });
    if (!conversationUid) throw new Error('No Podium conversation exists yet to assign.');
    const wanted = await resolveScorpionAssigneeUids();
    const current = await podiumRequest('GET', `/conversations/${encodeURIComponent(conversationUid)}/assignees`);
    let existing = current.ok ? assigneeUidsFromPayload(current.json) : [];
    if (!current.ok) {
      const conversation = await podiumRequest('GET', `/conversations/${encodeURIComponent(conversationUid)}`);
      if (!conversation.ok) throw new Error(podiumWriteError('Podium conversation assignee lookup failed', current));
      existing = assigneeUidsFromPayload(conversation.json);
    }
    const merged = [...existing];
    for (const uid of wanted) {
      if (!merged.includes(uid)) merged.push(uid);
    }
    const assigned = await podiumRequest('PUT', `/conversations/${encodeURIComponent(conversationUid)}/assignees`, {
      assigneeUids: merged,
      name: 'Monomoy Mechanical',
    });
    if (!assigned.ok) throw new Error(podiumWriteError('Podium conversation assign failed', assigned));
    const opened = await podiumRequest('PUT', `/conversations/${encodeURIComponent(conversationUid)}`, { closed: false });
    if (!opened.ok) {
      return {
        assignStatus: 'assigned',
        openStatus: 'error',
        openReason: podiumWriteError('Podium conversation reopen failed', opened),
      };
    }
    return { assignStatus: 'assigned', openStatus: 'opened' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Podium conversation assign failed.';
    return { assignStatus: 'error', assignReason: reason, openStatus: 'skipped', openReason: reason };
  }
}

export async function assignScorpionConversations(
  scorpionIds: string[],
  dryRun = false
): Promise<ScorpionCommResult[]> {
  const results: ScorpionCommResult[] = [];
  for (const scorpionId of scorpionIds) {
    const stored = readStored(scorpionId);
    if (!stored || (stored.status !== 'created' && stored.status !== 'existing')) {
      results.push({ scorpionId, status: 'skipped', reason: 'not_imported_contact' });
      continue;
    }
    const item: ScorpionCommItem = {
      scorpionId,
      type: stored.type,
      receivedAt: stored.receivedAt,
      name: '',
      phone: stored.phone,
      email: stored.email,
      address: '',
      summary: stored.summary,
      message: stored.message,
      messages: [],
      explicitMessages: false,
    };
    const routed = await routeImportedConversation(item, dryRun);
    results.push({
      scorpionId,
      status: stored.status as ScorpionCommStatus,
      podiumContactUid: stored.podiumContactUid || undefined,
      ...routed,
    });
  }
  return results;
}

export function listScorpionComms(): Array<Record<string, unknown>> {
  const rows = openStore()
    .prepare(
      `SELECT scorpion_id, type, received_at, name, phone, email, address, summary, message, status, podium_contact_uid, note_added_at, note_error
       FROM scorpion_comms
       WHERE lower(type) != 'call'
       ORDER BY received_at DESC, updated_at DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    scorpionId: String(row.scorpion_id || ''),
    type: String(row.type || ''),
    receivedAt: String(row.received_at || ''),
    name: String(row.name || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    address: String(row.address || ''),
    summary: String(row.summary || ''),
    message: String(row.message || ''),
    status: String(row.status || ''),
    podiumContactUid: String(row.podium_contact_uid || ''),
    noteAddedAt: String(row.note_added_at || ''),
    noteError: String(row.note_error || ''),
    messages: listMessagesFor(String(row.scorpion_id || '')),
  }));
}

export async function importScorpionComms(
  rawItems: unknown[],
  dryRun = false,
  backfillCreated = false
): Promise<ScorpionCommResult[]> {
  const results: ScorpionCommResult[] = [];
  const batchSeen = new Map<string, ScorpionCommResult>();

  for (const raw of rawItems) {
    const item = parseScorpionCommItem(raw);
    if (!item) {
      results.push({ scorpionId: '', status: 'skipped', reason: 'invalid_item' });
      continue;
    }
    if (isScorpionCallType(item.type)) {
      results.push({
        scorpionId: item.scorpionId,
        status: 'skipped',
        reason: 'call_excluded',
        noteStatus: 'skipped',
        noteReason: 'call_excluded',
      });
      continue;
    }

    const stored = readStored(item.scorpionId);
    if (stored && stored.status !== 'error') {
      if (!dryRun) updateStoredMessage(item.scorpionId, item.message);
      const imported =
        stored.status === 'created' || stored.status === 'existing'
          ? await importContactMessages(item, dryRun, backfillCreated)
          : {
              noteStatus: 'skipped' as const,
              noteReason: 'already imported',
              importStatus: 'skipped' as const,
              importReason: 'already imported',
            };
      results.push({
        scorpionId: item.scorpionId,
        status: stored.status === 'created' || stored.status === 'existing' ? (stored.status as ScorpionCommStatus) : 'duplicate',
        podiumContactUid: stored.podiumContactUid || undefined,
        ...(stored.tagError ? { tagError: stored.tagError } : {}),
        ...imported,
      });
      continue;
    }
    if (stored && stored.status === 'error' && isMissingCreateUidError(stored.error)) {
      try {
        await assertMonomoyLocation();
        const recoveredUid = await findExistingContact({
          ...item,
          phone: item.phone || stored.phone,
          email: item.email || stored.email,
        });
        if (!recoveredUid) throw new Error('Created Podium contact could not be found for recovery.');
        if (dryRun) {
          results.push({
            scorpionId: item.scorpionId,
            status: 'created',
            podiumContactUid: recoveredUid,
            reason: 'dry_run',
          });
          continue;
        }
        let tagError = '';
        try {
          await applyScorpionTag(
            { phone: item.phone || stored.phone, email: item.email || stored.email },
            recoveredUid
          );
        } catch (err) {
          tagError = err instanceof Error ? err.message : 'Podium tag apply failed.';
        }
        writeStored(item, 'created', recoveredUid, '', tagError.slice(0, 240));
        results.push({
          scorpionId: item.scorpionId,
          status: 'created',
          podiumContactUid: recoveredUid,
          ...(tagError ? { tagError } : {}),
          noteStatus: 'skipped',
          noteReason: 'already imported',
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Podium contact recovery failed.';
        if (!dryRun) writeStored(item, 'error', '', message.slice(0, 240));
        results.push({ scorpionId: item.scorpionId, status: 'error', reason: message });
      }
      continue;
    }
    if (Date.parse(item.receivedAt) < scorpionCommsCutoffMs()) {
      if (!dryRun) writeStored(item, 'skipped', '', 'before_cutoff');
      results.push({ scorpionId: item.scorpionId, status: 'skipped', reason: 'before_cutoff' });
      continue;
    }

    if (!item.phone && !(item.email && isValidEmailAddress(item.email))) {
      if (!dryRun) writeStored(item, 'skipped', '', 'missing_phone_and_email');
      results.push({ scorpionId: item.scorpionId, status: 'skipped', reason: 'missing_phone_and_email' });
      continue;
    }

    const key = contactKey(item);
    const prior = key ? batchSeen.get(key) : undefined;
    if (prior && (prior.status === 'created' || prior.status === 'existing' || prior.status === 'duplicate')) {
      if (!dryRun) writeStored(item, 'duplicate', prior.podiumContactUid || '', '');
      results.push({
        scorpionId: item.scorpionId,
        status: 'duplicate',
        podiumContactUid: prior.podiumContactUid,
        reason: 'batch_contact',
      });
      continue;
    }

    try {
      await assertMonomoyLocation();
      const existingUid = await findExistingContact(item);
      if (existingUid) {
        if (!dryRun) writeStored(item, 'existing', existingUid, '');
        const imported = dryRun
          ? {
              noteStatus: 'skipped' as const,
              noteReason: 'existing contact',
              importStatus: 'skipped' as const,
              importReason: 'dry_run',
            }
          : await importContactMessages(item, false, backfillCreated);
        const result = {
          scorpionId: item.scorpionId,
          status: 'existing' as const,
          podiumContactUid: existingUid,
          ...imported,
          noteStatus: 'skipped' as const,
          noteReason: 'existing contact',
        };
        if (key) batchSeen.set(key, result);
        results.push(result);
        continue;
      }
      if (!isScorpionContactCreateEnabled()) {
        if (!dryRun) writeStored(item, 'skipped', '', 'create_disabled');
        results.push({ scorpionId: item.scorpionId, status: 'skipped', reason: 'create_disabled' });
        continue;
      }
      if (dryRun) {
        const result = {
          scorpionId: item.scorpionId,
          status: 'created' as const,
          reason: 'dry_run',
          noteStatus: 'skipped' as const,
          noteReason: 'dry_run',
        };
        if (key) batchSeen.set(key, result);
        results.push(result);
        continue;
      }
      let tagUid = '';
      let tagError = '';
      try {
        tagUid = await resolveScorpionTagUid();
      } catch (err) {
        tagError = err instanceof Error ? err.message : 'Podium tag lookup failed.';
      }
      const uid = await createContact(item, tagUid);
      if (!tagError) {
        try {
          await applyScorpionTag(item, uid);
        } catch (err) {
          tagError = err instanceof Error ? err.message : 'Podium tag apply failed.';
        }
      }
      writeStored(item, 'created', uid, '', tagError.slice(0, 240));
      const imported = await importContactMessages(item, false, backfillCreated);
      const result = {
        scorpionId: item.scorpionId,
        status: 'created' as const,
        podiumContactUid: uid,
        ...(tagError ? { tagError } : {}),
        ...imported,
      };
      if (key) batchSeen.set(key, result);
      results.push(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Podium contact sync failed.';
      console.warn('Scorpion comms Podium sync failed', { scorpionId: item.scorpionId, error: message });
      if (!dryRun) writeStored(item, 'error', '', message.slice(0, 240));
      results.push({ scorpionId: item.scorpionId, status: 'error', reason: message });
    }
  }

  return results;
}

export function registerScorpionCommsRoutes(app: Express): void {
  app.get('/api/scorpion-comms', (_req: Request, res: Response) => {
    res.json({ items: listScorpionComms() });
  });

  app.post('/api/scorpion-comms/import', async (req: Request, res: Response) => {
    if (!authorizeScorpionCommsImport(req)) {
      res.status(401).json({ error: 'Scorpion import token is missing or invalid.' });
      return;
    }
    const body = asRecord(req.body);
    const assignOnly = body.assignOnly === true;
    if (!assignOnly && !Array.isArray(body.items)) {
      res.status(400).json({ error: 'items must be an array.' });
      return;
    }
    try {
      const dryRun = body.dryRun === true;
      if (assignOnly) {
        const ids = Array.isArray(body.scorpionIds)
          ? body.scorpionIds.map((value) => String(value || '').trim()).filter(Boolean)
          : Array.isArray(body.items)
            ? body.items.map((value) => text(asRecord(value).scorpionId)).filter(Boolean)
            : [];
        if (ids.length === 0) {
          res.status(400).json({ error: 'scorpionIds must be a non-empty array when assignOnly is true.' });
          return;
        }
        const results = await assignScorpionConversations(ids, dryRun);
        res.json({ dryRun, assignOnly: true, results });
        return;
      }
      const results = await importScorpionComms(body.items as unknown[], dryRun, body.backfillCreated === true);
      res.json({ dryRun, results });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Scorpion comms import failed.' });
    }
  });
}

export function isPublicScorpionCommsPath(pathname: string): boolean {
  return pathname === '/scorpion-comms/import';
}
