export const PODIUM_CONTACT_SYNC_LIMIT = 50;
export const PODIUM_CONTACT_LIST_LIMIT = 100;
export const PODIUM_CONTACT_SYNC_MAX_PAGES = 500;
export const PODIUM_CONVERSATION_PAGE_LIMIT = 50;
export const PODIUM_CONVERSATION_SYNC_MAX_PAGES = 5;
export const PODIUM_CONTACT_LIST_PATH = `/contacts?limit=${PODIUM_CONTACT_LIST_LIMIT}`;
export const PODIUM_CONTACT_LIST_FALLBACK_PATH = '/contacts?limit=50';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
const CROCKFORD32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MIN_PLAUSIBLE_TIMESTAMP_MS = Date.parse('2015-01-01T00:00:00.000Z');

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function parseTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value <= 0) return 0;
    return value < 1e12 ? value * 1000 : value;
  }
  const raw = firstString(value);
  if (!raw) return 0;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function nestedContactRecord(record: JsonRecord): JsonRecord {
  const after = asRecord(record.after);
  if (Object.keys(after).length > 0) return after;
  const nested = asRecord(record.contact);
  if (Object.keys(nested).length > 0) return nested;
  return record;
}

function isPlausibleTimestampMs(value: number, nowMs = Date.now()): boolean {
  return Number.isFinite(value) && value >= MIN_PLAUSIBLE_TIMESTAMP_MS && value <= nowMs + 2 * 24 * 60 * 60 * 1000;
}

/** Decode a UUIDv7 timestamp only when the version nibble is 7 and the time is plausible. */
export function uuidV7TimestampMs(id: string, nowMs = Date.now()): number {
  const raw = String(id || '').trim();
  if (!UUID_PATTERN.test(raw)) return 0;
  const hex = raw.replace(/-/g, '').toLowerCase();
  if (hex[12] !== '7') return 0;
  const timestampMs = Number.parseInt(hex.slice(0, 12), 16);
  return isPlausibleTimestampMs(timestampMs, nowMs) ? timestampMs : 0;
}

/** Decode a ULID timestamp only when the Crockford payload is valid and the time is plausible. */
export function ulidTimestampMs(id: string, nowMs = Date.now()): number {
  const raw = String(id || '').trim().toUpperCase();
  if (!ULID_PATTERN.test(raw)) return 0;
  let timestampMs = 0;
  for (let index = 0; index < 10; index += 1) {
    const digit = CROCKFORD32.indexOf(raw[index] || '');
    if (digit < 0) return 0;
    timestampMs = timestampMs * 32 + digit;
  }
  return isPlausibleTimestampMs(timestampMs, nowMs) ? timestampMs : 0;
}

export function podiumIdTimestampMs(id: string, nowMs = Date.now()): number {
  return uuidV7TimestampMs(id, nowMs) || ulidTimestampMs(id, nowMs);
}

function recordIdentityCandidates(record: JsonRecord): string[] {
  const source = nestedContactRecord(record);
  return [
    firstString(source.uid, source.id),
    firstString(record.contactUid, record.contact_uid),
    firstString(record.uid, record.id),
  ].filter(Boolean);
}

function timestampFallbackFromIds(record: JsonRecord): number {
  for (const id of recordIdentityCandidates(record)) {
    const timestampMs = podiumIdTimestampMs(id);
    if (timestampMs > 0) return timestampMs;
  }
  return 0;
}

function storedPodiumRecencyMs(data: JsonRecord): number {
  const stored = Math.max(
    0,
    parseTimestampMs(data.podiumRecencyMs),
    parseTimestampMs(data.podium_recency_ms),
    parseTimestampMs(data.podiumRecencyAt),
    parseTimestampMs(data.podium_recency_at)
  );
  return isPlausibleTimestampMs(stored) ? stored : 0;
}

/** Combine Podium activity stamps without using local DB save times. */
export function mergePodiumRecencyMs(...values: unknown[]): number {
  return Math.max(0, ...values.map(parseTimestampMs));
}

/**
 * Recency for ranking stored leads.
 * Podium contacts use dedicated Podium recency and UUIDv7/ULID timestamps so local
 * re-saves (`podiumSyncedAt` / `updatedAt`) never reorder older contacts ahead of newer ones.
 * Manually created leads without a Podium UID still fall back to created/updated stamps.
 */
export function localLeadRecencyMs(data: JsonRecord): number {
  const podiumUid = firstString(data.podiumContactUid, data.podium_contact_uid, data.contactUid);
  const storedRecency = storedPodiumRecencyMs(data);
  const uidStamp = podiumIdTimestampMs(podiumUid || firstString(data.uid));
  if (storedRecency > 0 || uidStamp > 0 || podiumUid) {
    return Math.max(storedRecency, uidStamp);
  }
  const stamps = [
    data.updatedAt,
    data.updated_at,
    data.createdAt,
    data.created_at,
    data.createdDate,
    data.created_date,
  ]
    .map(parseTimestampMs)
    .filter((value) => value > 0);
  return stamps.length > 0 ? Math.max(...stamps) : 0;
}

/** Recency used to keep the 50 newest Podium contacts: latest activity, then a valid ID timestamp. */
export function podiumRecordRecencyMs(record: JsonRecord): number {
  const source = nestedContactRecord(record);
  const stamps = [
    source.updatedAt,
    source.updated_at,
    record.updatedAt,
    record.updated_at,
    record.lastItemAt,
    record.last_item_at,
    source.lastItemAt,
    source.last_item_at,
    source.createdAt,
    source.created_at,
    record.createdAt,
    record.created_at,
  ]
    .map(parseTimestampMs)
    .filter((value) => value > 0);
  if (stamps.length > 0) return Math.max(...stamps);
  return timestampFallbackFromIds(record);
}

export function podiumContactSyncKey(input: {
  uid?: string;
  phone?: string;
  email?: string;
  name?: string;
}): string {
  const uid = String(input.uid || '').trim();
  if (uid) return `uid:${uid}`;
  const phone = String(input.phone || '').replace(/\D+/g, '');
  if (phone) return `phone:${phone.length === 11 && phone.startsWith('1') ? phone.slice(1) : phone}`;
  const email = String(input.email || '')
    .trim()
    .toLowerCase();
  if (email) return `email:${email}`;
  const name = String(input.name || '')
    .trim()
    .toLowerCase();
  return name ? `name:${name}` : '';
}

export function podiumRecordSyncKey(record: JsonRecord): string {
  const source = nestedContactRecord(record);
  return podiumContactSyncKey({
    uid: firstString(source.uid, record.contactUid, record.contact_uid, source.id),
    phone: firstString(source.phoneNumber, source.phone, record.phoneNumber, record.phone),
    email: firstString(source.email, record.email),
    name: firstString(source.name, record.contactName, record.name),
  });
}

export interface RankedPodiumContact<T> {
  key: string;
  recencyMs: number;
  value: T;
}

export function selectMostRecentPodiumContacts<T>(
  items: Array<RankedPodiumContact<T>>,
  limit = PODIUM_CONTACT_SYNC_LIMIT
): Array<RankedPodiumContact<T>> {
  const newestByKey = new Map<string, RankedPodiumContact<T>>();
  for (const item of items) {
    if (!item.key) continue;
    const existing = newestByKey.get(item.key);
    if (!existing || item.recencyMs > existing.recencyMs) {
      newestByKey.set(item.key, item);
    }
  }
  return Array.from(newestByKey.values())
    .sort((left, right) => {
      if (right.recencyMs !== left.recencyMs) return right.recencyMs - left.recencyMs;
      return left.key.localeCompare(right.key);
    })
    .slice(0, Math.max(0, limit));
}

export function sortPodiumRecordsNewestFirst<T extends JsonRecord>(records: T[]): T[] {
  return [...records].sort((left, right) => podiumRecordRecencyMs(right) - podiumRecordRecencyMs(left));
}

export interface RankedPodiumSyncCandidate {
  kind: 'contact' | 'conversation';
  record: JsonRecord;
}

export function rankFetchedPodiumContacts(
  contacts: JsonRecord[],
  conversations: JsonRecord[],
  limit = PODIUM_CONTACT_SYNC_LIMIT
): Array<RankedPodiumContact<RankedPodiumSyncCandidate>> {
  const ranked: Array<RankedPodiumContact<RankedPodiumSyncCandidate>> = [
    ...contacts.map((contact) => ({
      key: podiumRecordSyncKey(contact),
      recencyMs: podiumRecordRecencyMs(contact),
      value: { kind: 'contact' as const, record: contact },
    })),
    ...conversations.map((conversation) => ({
      key: podiumRecordSyncKey(conversation),
      recencyMs: podiumRecordRecencyMs(conversation),
      value: { kind: 'conversation' as const, record: conversation },
    })),
  ];
  return selectMostRecentPodiumContacts(ranked, limit);
}

export async function collectPagedItems<T>(options: {
  maxPages: number;
  fetchPage: (cursor: string, page: number) => Promise<{ items: T[]; nextCursor: string }>;
}): Promise<T[]> {
  const items: T[] = [];
  let cursor = '';
  const seenCursors = new Set<string>();
  const maxPages = Math.max(0, options.maxPages);
  for (let page = 0; page < maxPages; page += 1) {
    const result = await options.fetchPage(cursor, page);
    items.push(...result.items);
    const next = String(result.nextCursor || '').trim();
    if (!next || result.items.length === 0) break;
    if (seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return items;
}

export function podiumConversationMessagesPath(conversationUid: string): string {
  return `/conversations/${encodeURIComponent(conversationUid)}/messages`;
}

export function formatPodiumContactSyncSummary(kept: number, scanned: number): string {
  const keptCount = Math.max(0, kept);
  const scannedCount = Math.max(0, scanned);
  return `Synced ${keptCount} most recent contact${keptCount === 1 ? '' : 's'} (scanned ${scannedCount} total)`;
}
