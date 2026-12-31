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
import { openStore } from './store.ts';

type JsonRecord = Record<string, unknown>;

export const SCORPION_COMMS_CUTOFF_ISO = '2026-12-31T05:00:00.000Z';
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
}

export interface ScorpionCommResult {
  scorpionId: string;
  status: ScorpionCommStatus;
  podiumContactUid?: string;
  reason?: string;
}

interface StoredComm {
  scorpionId: string;
  status: string;
  podiumContactUid: string;
}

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
  return Date.parse(SCORPION_COMMS_CUTOFF_ISO);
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
  };
}

function readStored(scorpionId: string): StoredComm | null {
  const row = openStore()
    .prepare('SELECT scorpion_id, status, podium_contact_uid FROM scorpion_comms WHERE scorpion_id = ?')
    .get(scorpionId) as { scorpion_id: string; status: string; podium_contact_uid: string } | undefined;
  if (!row) return null;
  return { scorpionId: row.scorpion_id, status: row.status, podiumContactUid: row.podium_contact_uid };
}

function writeStored(item: ScorpionCommItem, status: string, podiumContactUid: string, error: string): void {
  openStore()
    .prepare(
      `INSERT INTO scorpion_comms (
        scorpion_id, type, received_at, name, phone, email, address, summary, status, podium_contact_uid, error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scorpion_id) DO UPDATE SET
        type = excluded.type,
        received_at = excluded.received_at,
        name = excluded.name,
        phone = excluded.phone,
        email = excluded.email,
        address = excluded.address,
        summary = excluded.summary,
        status = excluded.status,
        podium_contact_uid = excluded.podium_contact_uid,
        error = excluded.error,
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
      status,
      podiumContactUid,
      error,
      Date.now()
    );
}

function contactUidFromPayload(payload: JsonRecord): string {
  const data = asRecord(payload.data);
  return text(data.uid) || text(payload.uid) || text(data.id) || text(payload.id);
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

export function buildScorpionContactCreateBody(item: ScorpionCommItem): JsonRecord {
  const body: JsonRecord = {
    name: item.name || item.phone || item.email || 'Scorpion contact',
    locations: [PREFERRED_PODIUM_LOCATION_UID],
  };
  if (item.phone) body.phoneNumber = item.phone;
  if (item.email && isValidEmailAddress(item.email)) body.email = item.email;
  if (item.address) body.address = { addressLine1: item.address };
  return body;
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

async function createContact(item: ScorpionCommItem): Promise<string> {
  const body = buildScorpionContactCreateBody(item);
  const result = await podiumRequest('POST', '/contacts', body);
  if (!result.ok && result.status !== 202) {
    throw new Error(`Podium contact create failed (${result.status}).`);
  }
  const uid = contactUidFromPayload(result.json);
  if (!uid) throw new Error('Podium contact create did not return a uid.');
  return uid;
}

function contactKey(item: ScorpionCommItem): string {
  return item.phone || item.email;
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

    const stored = readStored(item.scorpionId);
    if (stored && stored.status !== 'error') {
      results.push({
        scorpionId: item.scorpionId,
        status: 'duplicate',
        podiumContactUid: stored.podiumContactUid || undefined,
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
        const result = { scorpionId: item.scorpionId, status: 'existing' as const, podiumContactUid: existingUid };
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
      const uid = await createContact(item);
      writeStored(item, 'created', uid, '');
      const result = { scorpionId: item.scorpionId, status: 'created' as const, podiumContactUid: uid };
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
