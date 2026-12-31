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
}

export interface ScorpionCommResult {
  scorpionId: string;
  status: ScorpionCommStatus;
  podiumContactUid?: string;
  reason?: string;
  tagError?: string;
  noteStatus?: 'added' | 'already' | 'skipped' | 'error';
  noteReason?: string;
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
  };
}

function readStored(scorpionId: string): StoredComm | null {
  const row = openStore()
    .prepare('SELECT scorpion_id, status, podium_contact_uid, tag_error, phone, email, error, message, note_added_at, note_error, type, received_at, summary FROM scorpion_comms WHERE scorpion_id = ?')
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
  method: 'GET' | 'POST',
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
    .prepare('UPDATE scorpion_comms SET note_added_at = ?, note_error = ?, updated_at = ? WHERE scorpion_id = ?')
    .run(noteAddedAt, noteError, Date.now(), scorpionId);
}

async function addScorpionMessageNote(
  item: ScorpionCommItem,
  dryRun: boolean
): Promise<{ noteStatus: 'added' | 'already' | 'skipped' | 'error'; noteReason?: string }> {
  const stored = readStored(item.scorpionId);
  if (stored?.noteAddedAt) return { noteStatus: 'already' };
  const noteBody = formatScorpionMessageNote({
    type: item.type || stored?.type || 'other',
    receivedAt: item.receivedAt || stored?.receivedAt || '',
    message: item.message || stored?.message || '',
    summary: item.summary || stored?.summary || '',
  });
  if (!noteBody) return { noteStatus: 'skipped', noteReason: 'empty_message' };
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
    if (!result.ok) throw new Error(`Podium conversation note failed (${result.status}).`);
    saveNoteState(item.scorpionId, new Date().toISOString(), '');
    return { noteStatus: 'added' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Podium conversation note failed.';
    saveNoteState(item.scorpionId, '', reason.slice(0, 240));
    return { noteStatus: 'error', noteReason: reason };
  }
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
  }));
}

export async function importScorpionComms(
  rawItems: unknown[],
  dryRun = false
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
    if (stored && stored.status === 'created' && stored.tagError && stored.podiumContactUid) {
      if (dryRun) {
        const note = await addScorpionMessageNote(item, true);
        results.push({
          scorpionId: item.scorpionId,
          status: 'created',
          podiumContactUid: stored.podiumContactUid,
          tagError: stored.tagError,
          reason: 'dry_run',
          ...note,
        });
        continue;
      }
      try {
        await assertMonomoyLocation();
        await applyScorpionTag(
          { phone: item.phone || stored.phone, email: item.email || stored.email },
          stored.podiumContactUid
        );
        writeStored(item, 'created', stored.podiumContactUid, '', '');
        const note = await addScorpionMessageNote(item, false);
        results.push({
          scorpionId: item.scorpionId,
          status: 'created',
          podiumContactUid: stored.podiumContactUid,
          ...note,
        });
      } catch (err) {
        const tagError = err instanceof Error ? err.message : 'Podium tag apply failed.';
        writeStored(item, 'created', stored.podiumContactUid, '', tagError.slice(0, 240));
        results.push({
          scorpionId: item.scorpionId,
          status: 'created',
          podiumContactUid: stored.podiumContactUid,
          tagError,
        });
      }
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
        const note = await addScorpionMessageNote(item, false);
        results.push({
          scorpionId: item.scorpionId,
          status: 'created',
          podiumContactUid: recoveredUid,
          ...(tagError ? { tagError } : {}),
          ...note,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Podium contact recovery failed.';
        if (!dryRun) writeStored(item, 'error', '', message.slice(0, 240));
        results.push({ scorpionId: item.scorpionId, status: 'error', reason: message });
      }
      continue;
    }
    if (stored && stored.status !== 'error' && !(stored.status === 'created' && stored.tagError)) {
      if (item.message && !dryRun) {
        writeStored(
          { ...item, message: item.message },
          stored.status,
          stored.podiumContactUid,
          stored.error,
          stored.tagError
        );
      }
      const note =
        stored.status === 'created' || stored.status === 'existing'
          ? await addScorpionMessageNote(item, dryRun)
          : { noteStatus: 'skipped' as const, noteReason: stored.status };
      results.push({
        scorpionId: item.scorpionId,
        status: stored.status === 'created' || stored.status === 'existing' ? stored.status : 'duplicate',
        podiumContactUid: stored.podiumContactUid || undefined,
        ...note,
      });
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
        const note = await addScorpionMessageNote(item, dryRun);
        const result = { scorpionId: item.scorpionId, status: 'existing' as const, podiumContactUid: existingUid, ...note };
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
        const result = { scorpionId: item.scorpionId, status: 'created' as const, reason: 'dry_run' };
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
      const note = await addScorpionMessageNote(item, false);
      const result = {
        scorpionId: item.scorpionId,
        status: 'created' as const,
        podiumContactUid: uid,
        ...(tagError ? { tagError } : {}),
        ...note,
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
    if (!Array.isArray(body.items)) {
      res.status(400).json({ error: 'items must be an array.' });
      return;
    }
    try {
      const dryRun = body.dryRun === true;
      const results = await importScorpionComms(body.items, dryRun);
      res.json({ dryRun, results });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Scorpion comms import failed.' });
    }
  });
}

export function isPublicScorpionCommsPath(pathname: string): boolean {
  return pathname === '/scorpion-comms/import';
}
