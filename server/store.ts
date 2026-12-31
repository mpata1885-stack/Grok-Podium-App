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
    CREATE TABLE IF NOT EXISTS pricebook_items (
      id TEXT PRIMARY KEY,
      podium_uid TEXT,
      xid TEXT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      images TEXT NOT NULL DEFAULT '[]',
      category TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pricebook_items_name
      ON pricebook_items (name);
    CREATE INDEX IF NOT EXISTS idx_pricebook_items_archived
      ON pricebook_items (archived, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pricebook_items_category
      ON pricebook_items (category);
    CREATE TABLE IF NOT EXISTS estimates (
      id TEXT PRIMARY KEY,
      share_token TEXT NOT NULL UNIQUE,
      estimate_number TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      customer_name TEXT NOT NULL DEFAULT '',
      search_text TEXT NOT NULL DEFAULT '',
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_estimates_updated
      ON estimates (updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_estimates_status
      ON estimates (status);
    CREATE TABLE IF NOT EXISTS microsoft_tokens (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access_token TEXT,
      refresh_token TEXT,
      expires_at INTEGER,
      user_email TEXT,
      display_name TEXT,
      scopes TEXT,
      connected_at INTEGER,
      updated_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS scorpion_comms (
      scorpion_id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT '',
      received_at TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      podium_contact_uid TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS microsoft_oauth_states (
      state TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS angi_processed_messages (
      graph_message_id TEXT PRIMARY KEY,
      job_number TEXT,
      lead_id TEXT,
      outcome TEXT NOT NULL,
      processed_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_angi_processed_messages_job
      ON angi_processed_messages (job_number);
    CREATE TABLE IF NOT EXISTS scorpion_processed_messages (
      graph_message_id TEXT PRIMARY KEY,
      dedupe_key TEXT,
      lead_id TEXT,
      outcome TEXT NOT NULL,
      processed_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scorpion_processed_messages_key
      ON scorpion_processed_messages (dedupe_key);
  `);
  try {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_pricebook_items_podium_uid
        ON pricebook_items (podium_uid)
        WHERE podium_uid IS NOT NULL AND podium_uid != '';
    `);
  } catch {
    // Older SQLite builds still work with application-level upserts.
  }
  ensureColumn(db, 'estimates', 'emailed_at', 'TEXT');
  ensureColumn(db, 'estimates', 'emailed_to', 'TEXT');
  ensureColumn(db, 'estimates', 'email_send_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'estimates', 'system_summary', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'angi_processed_messages', 'internet_message_id', 'TEXT');
  ensureColumn(db, 'scorpion_processed_messages', 'internet_message_id', 'TEXT');
  ensureColumn(db, 'scorpion_comms', 'tag_error', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'scorpion_comms', 'message', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'scorpion_comms', 'note_added_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'scorpion_comms', 'note_error', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'scorpion_comms', 'note_attempted_at', "TEXT NOT NULL DEFAULT ''");
  markConsumedScorpionNoteAttempts(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS scorpion_comm_messages (
      message_id TEXT PRIMARY KEY,
      scorpion_id TEXT NOT NULL,
      received_at TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      import_status TEXT NOT NULL DEFAULT '',
      import_error TEXT NOT NULL DEFAULT '',
      imported_at TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scorpion_comm_messages_scorpion
      ON scorpion_comm_messages (scorpion_id);
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_angi_processed_messages_internet
      ON angi_processed_messages (internet_message_id);
    CREATE INDEX IF NOT EXISTS idx_scorpion_processed_messages_internet
      ON scorpion_processed_messages (internet_message_id);
  `);
  return db;
}

function tableColumns(database: DatabaseSync, table: string): Set<string> {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return new Set(rows.map((row) => String(row.name || '')).filter(Boolean));
}

function ensureColumn(database: DatabaseSync, table: string, column: string, definition: string): void {
  if (tableColumns(database, table).has(column)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function markConsumedScorpionNoteAttemptsForTests(): void {
  markConsumedScorpionNoteAttempts(openStore());
}

function markConsumedScorpionNoteAttempts(database: DatabaseSync): void {
  const attemptedAt = '2026-12-31T20:16:45.000Z';
  database
    .prepare(
      `UPDATE scorpion_comms
       SET note_attempted_at = CASE WHEN note_attempted_at = '' THEN ? ELSE note_attempted_at END,
           note_error = CASE WHEN note_error = '' AND note_added_at = '' THEN 'Note attempt already used.' ELSE note_error END
       WHERE scorpion_id IN (?, ?, ?)
          OR (name = 'Ian Silva' AND phone = '+17743686812')
          OR (name = 'Jose Pereira' AND phone = '+15086486182')
          OR (name = 'Ron Anderson' AND phone = '+12136864655')`
    )
    .run(
      attemptedAt,
      'msg-form-2026-12-30T13:56:00-05:00-7743686812',
      'msg-form-2026-12-30T11:48:00-05:00-5086486182',
      'msg-thumbtack-2026-12-31T10:04:00-05:00-2136864655'
    );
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

export function getMeta(key: string): string {
  const row = openStore()
    .prepare('SELECT value FROM meta WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row ? asString(row.value) : '';
}

export function setMeta(key: string, value: string): void {
  openStore()
    .prepare(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value);
}

export interface PricebookItemRow {
  id: string;
  uid: string;
  xid: string;
  name: string;
  description: string;
  price: number;
  images: string[];
  category: string;
  source: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

function parseImages(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.map((item) => asString(item).trim()).filter(Boolean).slice(0, 12);
  } catch {
    return [];
  }
}

function mapPricebookRow(row: Record<string, unknown>): PricebookItemRow {
  return {
    id: asString(row.id),
    uid: asString(row.podium_uid),
    xid: asString(row.xid),
    name: asString(row.name),
    description: asString(row.description),
    price: asNumber(row.price),
    images: parseImages(asString(row.images) || '[]'),
    category: asString(row.category),
    source: asString(row.source) || 'manual',
    archived: Number(row.archived || 0) === 1,
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

export function listPricebookItems(includeArchived = false): PricebookItemRow[] {
  const sql = includeArchived
    ? `SELECT * FROM pricebook_items ORDER BY archived ASC, name COLLATE NOCASE ASC`
    : `SELECT * FROM pricebook_items WHERE archived = 0 ORDER BY name COLLATE NOCASE ASC`;
  const rows = openStore().prepare(sql).all() as Array<Record<string, unknown>>;
  return rows.map(mapPricebookRow);
}

export interface PricebookSearchQuery {
  q?: string;
  category?: string;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

export interface PricebookSearchResult {
  items: PricebookItemRow[];
  total: number;
  categories: string[];
}

function pricebookSearchWhere(query: PricebookSearchQuery): { sql: string; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (!query.includeArchived) {
    clauses.push('archived = 0');
  }
  const category = String(query.category || '').trim();
  if (category) {
    clauses.push('category = ?');
    params.push(category);
  }
  const q = String(query.q || '').trim().toLowerCase();
  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    clauses.push(
      `(lower(name) LIKE ? OR lower(description) LIKE ? OR lower(category) LIKE ? OR lower(xid) LIKE ? OR lower(ifnull(podium_uid, '')) LIKE ?)`
    );
    params.push(like, like, like, like, like);
  }
  return {
    sql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

export function listPricebookCategories(includeArchived = false): string[] {
  const sql = includeArchived
    ? `SELECT DISTINCT category FROM pricebook_items WHERE category != '' ORDER BY category COLLATE NOCASE ASC`
    : `SELECT DISTINCT category FROM pricebook_items WHERE archived = 0 AND category != '' ORDER BY category COLLATE NOCASE ASC`;
  const rows = openStore().prepare(sql).all() as Array<{ category: string }>;
  return rows.map((row) => asString(row.category)).filter(Boolean);
}

export function searchPricebookItems(query: PricebookSearchQuery = {}): PricebookSearchResult {
  const { sql, params } = pricebookSearchWhere(query);
  const totalRow = openStore()
    .prepare(`SELECT COUNT(*) AS count FROM pricebook_items ${sql}`)
    .get(...params) as { count: number };
  const total = Number(totalRow?.count || 0);
  const limitRaw = Number(query.limit);
  const offsetRaw = Number(query.offset);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.round(limitRaw)) : 0;
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.round(offsetRaw) : 0;
  const pageSql =
    limit > 0
      ? `SELECT * FROM pricebook_items ${sql} ORDER BY archived ASC, name COLLATE NOCASE ASC LIMIT ? OFFSET ?`
      : `SELECT * FROM pricebook_items ${sql} ORDER BY archived ASC, name COLLATE NOCASE ASC`;
  const pageParams = limit > 0 ? [...params, limit, offset] : params;
  const rows = openStore().prepare(pageSql).all(...pageParams) as Array<Record<string, unknown>>;
  return {
    items: rows.map(mapPricebookRow),
    total,
    categories: listPricebookCategories(Boolean(query.includeArchived)),
  };
}

export function getPricebookItem(id: string): PricebookItemRow | null {
  const row = openStore()
    .prepare('SELECT * FROM pricebook_items WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapPricebookRow(row) : null;
}

export function getPricebookItemByPodiumUid(uid: string): PricebookItemRow | null {
  if (!uid) return null;
  const row = openStore()
    .prepare('SELECT * FROM pricebook_items WHERE podium_uid = ?')
    .get(uid) as Record<string, unknown> | undefined;
  return row ? mapPricebookRow(row) : null;
}

export function countPricebookItems(includeArchived = false): number {
  const sql = includeArchived
    ? 'SELECT COUNT(*) AS count FROM pricebook_items'
    : 'SELECT COUNT(*) AS count FROM pricebook_items WHERE archived = 0';
  const row = openStore().prepare(sql).get() as { count: number };
  return Number(row?.count || 0);
}

export function upsertPricebookItem(item: PricebookItemRow): PricebookItemRow {
  openStore()
    .prepare(
      `INSERT INTO pricebook_items (
         id, podium_uid, xid, name, description, price, images, category, source, archived, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         podium_uid = excluded.podium_uid,
         xid = excluded.xid,
         name = excluded.name,
         description = excluded.description,
         price = excluded.price,
         images = excluded.images,
         category = excluded.category,
         source = excluded.source,
         archived = excluded.archived,
         updated_at = excluded.updated_at`
    )
    .run(
      item.id,
      item.uid || null,
      item.xid,
      item.name,
      item.description,
      item.price,
      JSON.stringify(item.images || []),
      item.category,
      item.source,
      item.archived ? 1 : 0,
      item.createdAt,
      item.updatedAt
    );
  return getPricebookItem(item.id) || item;
}

export interface EstimateRow {
  id: string;
  shareToken: string;
  estimateNumber: string;
  status: string;
  customerName: string;
  searchText: string;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  emailedAt: string;
  emailedTo: string;
  emailSendCount: number;
  systemSummary: string;
}

function mapEstimateRow(row: Record<string, unknown>): EstimateRow {
  return {
    id: asString(row.id),
    shareToken: asString(row.share_token),
    estimateNumber: asString(row.estimate_number),
    status: asString(row.status),
    customerName: asString(row.customer_name),
    searchText: asString(row.search_text),
    data: parseDoc(asString(row.data)),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    emailedAt: asString(row.emailed_at),
    emailedTo: asString(row.emailed_to),
    emailSendCount: asNumber(row.email_send_count),
    systemSummary: asString(row.system_summary),
  };
}

export function listEstimates(): EstimateRow[] {
  const rows = openStore()
    .prepare('SELECT * FROM estimates ORDER BY updated_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapEstimateRow);
}

export function getEstimate(id: string): EstimateRow | null {
  const row = openStore()
    .prepare('SELECT * FROM estimates WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapEstimateRow(row) : null;
}

export function getEstimateByShareToken(shareToken: string): EstimateRow | null {
  if (!shareToken) return null;
  const row = openStore()
    .prepare('SELECT * FROM estimates WHERE share_token = ?')
    .get(shareToken) as Record<string, unknown> | undefined;
  return row ? mapEstimateRow(row) : null;
}

export function putEstimate(row: EstimateRow): EstimateRow {
  openStore()
    .prepare(
      `INSERT INTO estimates (
         id, share_token, estimate_number, status, customer_name, search_text, data, created_at, updated_at,
         emailed_at, emailed_to, email_send_count, system_summary
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         share_token = excluded.share_token,
         estimate_number = excluded.estimate_number,
         status = excluded.status,
         customer_name = excluded.customer_name,
         search_text = excluded.search_text,
         data = excluded.data,
         updated_at = excluded.updated_at,
         emailed_at = excluded.emailed_at,
         emailed_to = excluded.emailed_to,
         email_send_count = excluded.email_send_count,
         system_summary = excluded.system_summary`
    )
    .run(
      row.id,
      row.shareToken,
      row.estimateNumber,
      row.status,
      row.customerName,
      row.searchText,
      JSON.stringify(row.data),
      row.createdAt,
      row.updatedAt,
      row.emailedAt || '',
      row.emailedTo || '',
      Number.isFinite(row.emailSendCount) ? Math.max(0, Math.round(row.emailSendCount)) : 0,
      row.systemSummary || ''
    );
  return getEstimate(row.id) || row;
}

export function deleteEstimate(id: string): boolean {
  const result = openStore().prepare('DELETE FROM estimates WHERE id = ?').run(id);
  return Number(result.changes || 0) > 0;
}

export function nextEstimateNumber(): string {
  const current = Number(getMeta('estimate_seq') || '1000');
  const next = (Number.isFinite(current) ? Math.max(1000, current) : 1000) + 1;
  setMeta('estimate_seq', String(next));
  return `EST-${next}`;
}

export interface MicrosoftTokenRow {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userEmail: string;
  displayName: string;
  scopes: string;
  connectedAt: number;
  updatedAt: number;
}

export function getMicrosoftTokens(): MicrosoftTokenRow | null {
  const row = openStore()
    .prepare(
      `SELECT access_token, refresh_token, expires_at, user_email, display_name, scopes, connected_at, updated_at
       FROM microsoft_tokens WHERE id = 1`
    )
    .get() as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    accessToken: asString(row.access_token),
    refreshToken: asString(row.refresh_token),
    expiresAt: asNumber(row.expires_at),
    userEmail: asString(row.user_email),
    displayName: asString(row.display_name),
    scopes: asString(row.scopes),
    connectedAt: asNumber(row.connected_at),
    updatedAt: asNumber(row.updated_at),
  };
}

export function saveMicrosoftTokens(next: Partial<MicrosoftTokenRow>): MicrosoftTokenRow {
  const current = getMicrosoftTokens();
  const merged: MicrosoftTokenRow = {
    accessToken: next.accessToken ?? current?.accessToken ?? '',
    refreshToken: next.refreshToken ?? current?.refreshToken ?? '',
    expiresAt: next.expiresAt ?? current?.expiresAt ?? 0,
    userEmail: next.userEmail ?? current?.userEmail ?? '',
    displayName: next.displayName ?? current?.displayName ?? '',
    scopes: next.scopes ?? current?.scopes ?? '',
    connectedAt: next.connectedAt ?? current?.connectedAt ?? 0,
    updatedAt: next.updatedAt ?? Date.now(),
  };
  openStore()
    .prepare(
      `INSERT INTO microsoft_tokens (
         id, access_token, refresh_token, expires_at, user_email, display_name, scopes, connected_at, updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         user_email = excluded.user_email,
         display_name = excluded.display_name,
         scopes = excluded.scopes,
         connected_at = excluded.connected_at,
         updated_at = excluded.updated_at`
    )
    .run(
      merged.accessToken,
      merged.refreshToken,
      merged.expiresAt,
      merged.userEmail,
      merged.displayName,
      merged.scopes,
      merged.connectedAt,
      merged.updatedAt
    );
  return merged;
}

export function clearMicrosoftTokens(): void {
  openStore().prepare('DELETE FROM microsoft_tokens WHERE id = 1').run();
  openStore().prepare('DELETE FROM microsoft_oauth_states').run();
}

export function saveMicrosoftOauthState(state: string): void {
  const cutoff = Date.now() - 15 * 60 * 1000;
  openStore().prepare('DELETE FROM microsoft_oauth_states WHERE created_at < ?').run(cutoff);
  openStore()
    .prepare('INSERT OR REPLACE INTO microsoft_oauth_states (state, created_at) VALUES (?, ?)')
    .run(state, Date.now());
}

export function consumeMicrosoftOauthState(state: string): boolean {
  if (!state) return false;
  const row = openStore()
    .prepare('SELECT created_at FROM microsoft_oauth_states WHERE state = ?')
    .get(state) as { created_at: number } | undefined;
  openStore().prepare('DELETE FROM microsoft_oauth_states WHERE state = ?').run(state);
  if (!row) return false;
  return Date.now() - Number(row.created_at || 0) <= 15 * 60 * 1000;
}

export interface AngiProcessedMessageRow {
  graphMessageId: string;
  jobNumber: string;
  leadId: string;
  outcome: string;
  processedAt: number;
  internetMessageId?: string;
}

function angiProcessedFromRow(row: Record<string, unknown>): AngiProcessedMessageRow {
  return {
    graphMessageId: asString(row.graph_message_id),
    jobNumber: asString(row.job_number),
    leadId: asString(row.lead_id),
    outcome: asString(row.outcome),
    processedAt: asNumber(row.processed_at),
    internetMessageId: asString(row.internet_message_id) || undefined,
  };
}

export function getAngiProcessedMessage(graphMessageId: string): AngiProcessedMessageRow | null {
  const row = openStore()
    .prepare(
      `SELECT graph_message_id, job_number, lead_id, outcome, processed_at, internet_message_id
       FROM angi_processed_messages WHERE graph_message_id = ?`
    )
    .get(graphMessageId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return angiProcessedFromRow(row);
}

export function getAngiProcessedMessageByInternetMessageId(
  internetMessageId: string
): AngiProcessedMessageRow | null {
  const needle = String(internetMessageId || '').trim();
  if (!needle) return null;
  const row = openStore()
    .prepare(
      `SELECT graph_message_id, job_number, lead_id, outcome, processed_at, internet_message_id
       FROM angi_processed_messages WHERE internet_message_id = ?`
    )
    .get(needle) as Record<string, unknown> | undefined;
  if (!row) return null;
  return angiProcessedFromRow(row);
}

export function saveAngiProcessedMessage(row: AngiProcessedMessageRow): void {
  openStore()
    .prepare(
      `INSERT INTO angi_processed_messages (graph_message_id, job_number, lead_id, outcome, processed_at, internet_message_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(graph_message_id) DO UPDATE SET
         job_number = excluded.job_number,
         lead_id = excluded.lead_id,
         outcome = excluded.outcome,
         processed_at = excluded.processed_at,
         internet_message_id = COALESCE(NULLIF(excluded.internet_message_id, ''), angi_processed_messages.internet_message_id)`
    )
    .run(
      row.graphMessageId,
      row.jobNumber,
      row.leadId,
      row.outcome,
      row.processedAt,
      String(row.internetMessageId || '').trim()
    );
}

export function countImportedAngiLeads(): number {
  const row = openStore()
    .prepare(`SELECT COUNT(*) AS count FROM angi_processed_messages WHERE outcome = 'imported'`)
    .get() as { count: number };
  return Number(row?.count || 0);
}

export interface ScorpionProcessedMessageRow {
  graphMessageId: string;
  dedupeKey: string;
  leadId: string;
  outcome: string;
  processedAt: number;
  internetMessageId?: string;
}

function scorpionProcessedFromRow(row: Record<string, unknown>): ScorpionProcessedMessageRow {
  return {
    graphMessageId: asString(row.graph_message_id),
    dedupeKey: asString(row.dedupe_key),
    leadId: asString(row.lead_id),
    outcome: asString(row.outcome),
    processedAt: asNumber(row.processed_at),
    internetMessageId: asString(row.internet_message_id) || undefined,
  };
}

export function getScorpionProcessedMessage(graphMessageId: string): ScorpionProcessedMessageRow | null {
  const row = openStore()
    .prepare(
      `SELECT graph_message_id, dedupe_key, lead_id, outcome, processed_at, internet_message_id
       FROM scorpion_processed_messages WHERE graph_message_id = ?`
    )
    .get(graphMessageId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return scorpionProcessedFromRow(row);
}

export function getScorpionProcessedMessageByInternetMessageId(
  internetMessageId: string
): ScorpionProcessedMessageRow | null {
  const needle = String(internetMessageId || '').trim();
  if (!needle) return null;
  const row = openStore()
    .prepare(
      `SELECT graph_message_id, dedupe_key, lead_id, outcome, processed_at, internet_message_id
       FROM scorpion_processed_messages WHERE internet_message_id = ?`
    )
    .get(needle) as Record<string, unknown> | undefined;
  if (!row) return null;
  return scorpionProcessedFromRow(row);
}

export function saveScorpionProcessedMessage(row: ScorpionProcessedMessageRow): void {
  openStore()
    .prepare(
      `INSERT INTO scorpion_processed_messages (graph_message_id, dedupe_key, lead_id, outcome, processed_at, internet_message_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(graph_message_id) DO UPDATE SET
         dedupe_key = excluded.dedupe_key,
         lead_id = excluded.lead_id,
         outcome = excluded.outcome,
         processed_at = excluded.processed_at,
         internet_message_id = COALESCE(NULLIF(excluded.internet_message_id, ''), scorpion_processed_messages.internet_message_id)`
    )
    .run(
      row.graphMessageId,
      row.dedupeKey,
      row.leadId,
      row.outcome,
      row.processedAt,
      String(row.internetMessageId || '').trim()
    );
}

export function countImportedScorpionLeads(): number {
  const row = openStore()
    .prepare(`SELECT COUNT(*) AS count FROM scorpion_processed_messages WHERE outcome = 'imported'`)
    .get() as { count: number };
  return Number(row?.count || 0);
}

export function migrateAngiLeadsToThirdParty(): number {
  let migrated = 0;
  for (const row of listDocs('salesLeads')) {
    const source = String(row.data.source || '').toLowerCase();
    const isAngi = source === 'angi' || Boolean(row.data.angiJobNumber);
    if (!isAngi) continue;
    if (String(row.data.crmBoard || '') === 'sales_crm') continue;
    if (String(row.data.crmBoard || '') === 'third_party') continue;
    patchDoc('salesLeads', row.id, { crmBoard: 'third_party' });
    migrated += 1;
  }
  return migrated;
}
