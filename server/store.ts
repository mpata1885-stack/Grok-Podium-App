import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

export const SHARED_WORKSPACE_ID = 'monomoy_mechanical_shared';
export const DEFAULT_COMPANY_NAME = 'Monomoy Mechanical';

export type CollectionName =
  | 'workspace'
  | 'technicians'
  | 'installJobs'
  | 'salesLeads'
  | 'plumbingLeads'
  | 'photos';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, process.env.DATA_DIR || '.data');
const DB_PATH = path.join(DATA_DIR, 'dispatchflow.sqlite');

let db: DatabaseSync | null = null;

export function getDbPath(): string {
  return DB_PATH;
}

export function openStore(): DatabaseSync {
  if (db) return db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS documents (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (collection, id)
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS podium_connection (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access_token TEXT,
      refresh_token TEXT,
      expires_at INTEGER,
      location_uid TEXT,
      webhook_uid TEXT,
      webhook_status TEXT,
      webhook_error TEXT,
      last_sync_at INTEGER,
      connected_at INTEGER,
      scopes TEXT,
      token_type TEXT
    );
    CREATE TABLE IF NOT EXISTS podium_oauth_states (
      state TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS podium_webhook_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      received_at INTEGER NOT NULL,
      processed INTEGER NOT NULL DEFAULT 0,
      lead_id TEXT,
      lead_collection TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_podium_webhook_events_received
      ON podium_webhook_events (received_at DESC);
  `);
  return db;
}

export function closeStore(): void {
  if (!db) return;
  db.close();
  db = null;
}

function parseDoc(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Ignore corrupt rows and treat them as empty objects.
  }
  return {};
}

export function getDoc(collection: CollectionName, id: string): Record<string, unknown> | null {
  const row = openStore()
    .prepare('SELECT data FROM documents WHERE collection = ? AND id = ?')
    .get(collection, id) as { data: string } | undefined;
  return row ? parseDoc(row.data) : null;
}

export function listDocs(collection: CollectionName): Array<{ id: string; data: Record<string, unknown> }> {
  const rows = openStore()
    .prepare('SELECT id, data FROM documents WHERE collection = ?')
    .all(collection) as Array<{ id: string; data: string }>;
  return rows.map((row) => ({ id: row.id, data: parseDoc(row.data) }));
}

export function putDoc(collection: CollectionName, id: string, data: Record<string, unknown>): void {
  openStore()
    .prepare(
      `INSERT INTO documents (collection, id, data, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    )
    .run(collection, id, JSON.stringify(data), Date.now());
}

export function patchDoc(
  collection: CollectionName,
  id: string,
  updates: Record<string, unknown>
): Record<string, unknown> | null {
  const existing = getDoc(collection, id);
  if (!existing) return null;
  const next = { ...existing, ...updates, updatedAt: new Date().toISOString() };
  putDoc(collection, id, next);
  return next;
}

export function deleteDoc(collection: CollectionName, id: string): boolean {
  const result = openStore()
    .prepare('DELETE FROM documents WHERE collection = ? AND id = ?')
    .run(collection, id);
  return Number(result.changes || 0) > 0;
}

export function countDocs(collection: CollectionName): number {
  const row = openStore()
    .prepare('SELECT COUNT(*) AS count FROM documents WHERE collection = ?')
    .get(collection) as { count: number };
  return Number(row?.count || 0);
}

export interface PodiumConnectionRow {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  locationUid: string;
  webhookUid: string;
  webhookStatus: string;
  webhookError: string;
  lastSyncAt: number;
  connectedAt: number;
  scopes: string;
  tokenType: string;
}

export interface PodiumWebhookEventRow {
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
  receivedAt: number;
  processed: boolean;
  leadId: string;
  leadCollection: string;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function asNumber(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

export function getPodiumConnection(): PodiumConnectionRow | null {
  const row = openStore()
    .prepare(
      `SELECT access_token, refresh_token, expires_at, location_uid, webhook_uid, webhook_status,
              webhook_error, last_sync_at, connected_at, scopes, token_type
       FROM podium_connection WHERE id = 1`
    )
    .get() as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    accessToken: asString(row.access_token),
    refreshToken: asString(row.refresh_token),
    expiresAt: asNumber(row.expires_at),
    locationUid: asString(row.location_uid),
    webhookUid: asString(row.webhook_uid),
    webhookStatus: asString(row.webhook_status),
    webhookError: asString(row.webhook_error),
    lastSyncAt: asNumber(row.last_sync_at),
    connectedAt: asNumber(row.connected_at),
    scopes: asString(row.scopes),
    tokenType: asString(row.token_type),
  };
}

export function savePodiumConnection(next: Partial<PodiumConnectionRow>): PodiumConnectionRow {
  const current = getPodiumConnection();
  const merged: PodiumConnectionRow = {
    accessToken: next.accessToken ?? current?.accessToken ?? '',
    refreshToken: next.refreshToken ?? current?.refreshToken ?? '',
    expiresAt: next.expiresAt ?? current?.expiresAt ?? 0,
    locationUid: next.locationUid ?? current?.locationUid ?? '',
    webhookUid: next.webhookUid ?? current?.webhookUid ?? '',
    webhookStatus: next.webhookStatus ?? current?.webhookStatus ?? '',
    webhookError: next.webhookError ?? current?.webhookError ?? '',
    lastSyncAt: next.lastSyncAt ?? current?.lastSyncAt ?? 0,
    connectedAt: next.connectedAt ?? current?.connectedAt ?? 0,
    scopes: next.scopes ?? current?.scopes ?? '',
    tokenType: next.tokenType ?? current?.tokenType ?? '',
  };
  openStore()
    .prepare(
      `INSERT INTO podium_connection (
         id, access_token, refresh_token, expires_at, location_uid, webhook_uid, webhook_status,
         webhook_error, last_sync_at, connected_at, scopes, token_type
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         location_uid = excluded.location_uid,
         webhook_uid = excluded.webhook_uid,
         webhook_status = excluded.webhook_status,
         webhook_error = excluded.webhook_error,
         last_sync_at = excluded.last_sync_at,
         connected_at = excluded.connected_at,
         scopes = excluded.scopes,
         token_type = excluded.token_type`
    )
    .run(
      merged.accessToken,
      merged.refreshToken,
      merged.expiresAt,
      merged.locationUid,
      merged.webhookUid,
      merged.webhookStatus,
      merged.webhookError,
      merged.lastSyncAt,
      merged.connectedAt,
      merged.scopes,
      merged.tokenType
    );
  return merged;
}

export function clearPodiumConnection(): void {
  openStore().prepare('DELETE FROM podium_connection WHERE id = 1').run();
  openStore().prepare('DELETE FROM podium_oauth_states').run();
}

export function savePodiumOauthState(state: string): void {
  const cutoff = Date.now() - 15 * 60 * 1000;
  openStore().prepare('DELETE FROM podium_oauth_states WHERE created_at < ?').run(cutoff);
  openStore()
    .prepare('INSERT OR REPLACE INTO podium_oauth_states (state, created_at) VALUES (?, ?)')
    .run(state, Date.now());
}

export function consumePodiumOauthState(state: string): boolean {
  if (!state) return false;
  const row = openStore()
    .prepare('SELECT created_at FROM podium_oauth_states WHERE state = ?')
    .get(state) as { created_at: number } | undefined;
  openStore().prepare('DELETE FROM podium_oauth_states WHERE state = ?').run(state);
  if (!row) return false;
  return Date.now() - Number(row.created_at || 0) <= 15 * 60 * 1000;
}

export function insertPodiumWebhookEvent(event: {
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
}): { inserted: boolean } {
  const result = openStore()
    .prepare(
      `INSERT OR IGNORE INTO podium_webhook_events
        (id, event_type, payload, received_at, processed, lead_id, lead_collection)
       VALUES (?, ?, ?, ?, 0, '', '')`
    )
    .run(event.id, event.eventType, JSON.stringify(event.payload), Date.now());
  return { inserted: Number(result.changes || 0) > 0 };
}

export function markPodiumWebhookEventProcessed(
  id: string,
  leadId: string,
  leadCollection: string
): void {
  openStore()
    .prepare(
      `UPDATE podium_webhook_events
       SET processed = 1, lead_id = ?, lead_collection = ?
       WHERE id = ?`
    )
    .run(leadId, leadCollection, id);
}

export function listRecentPodiumWebhookEvents(limit = 25): PodiumWebhookEventRow[] {
  const rows = openStore()
    .prepare(
      `SELECT id, event_type, payload, received_at, processed, lead_id, lead_collection
       FROM podium_webhook_events
       ORDER BY received_at DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: asString(row.id),
    eventType: asString(row.event_type),
    payload: parseDoc(asString(row.payload)),
    receivedAt: asNumber(row.received_at),
    processed: Number(row.processed || 0) === 1,
    leadId: asString(row.lead_id),
    leadCollection: asString(row.lead_collection),
  }));
}

export function countPodiumWebhookEvents(): number {
  const row = openStore()
    .prepare('SELECT COUNT(*) AS count FROM podium_webhook_events')
    .get() as { count: number };
  return Number(row?.count || 0);
}
