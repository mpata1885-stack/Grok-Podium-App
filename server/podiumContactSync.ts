export const PODIUM_CONTACT_SYNC_LIMIT = 50;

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
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? value * 1000 : value;
  }
  const raw = firstString(value);
  if (!raw) return 0;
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

/** Recency used to keep the 50 newest Podium contacts: updatedAt, then last activity, then createdAt. */
export function podiumRecordRecencyMs(record: JsonRecord): number {
  const source = nestedContactRecord(record);
  return (
    parseTimestampMs(source.updatedAt) ||
    parseTimestampMs(source.updated_at) ||
    parseTimestampMs(record.updatedAt) ||
    parseTimestampMs(record.updated_at) ||
    parseTimestampMs(record.lastItemAt) ||
    parseTimestampMs(record.last_item_at) ||
    parseTimestampMs(source.createdAt) ||
    parseTimestampMs(source.created_at) ||
    parseTimestampMs(record.createdAt) ||
    parseTimestampMs(record.created_at) ||
    0
  );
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
