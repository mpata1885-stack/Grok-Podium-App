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
