import { deleteDoc, getMeta, listDocs, patchDoc, setMeta } from './store.ts';

export const PODIUM_CURRENT_CONTACT_UIDS_META = 'podium_current_contact_uids';
export const PODIUM_DELETED_CONTACT_UIDS_META = 'podium_deleted_contact_uids';

type JsonRecord = Record<string, unknown>;

function parseUidList(raw: string): string[] {
  if (!raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function uniqueUids(uids: Iterable<string>): string[] {
  return Array.from(new Set(Array.from(uids).map((uid) => String(uid || '').trim()).filter(Boolean)));
}

export function loadCurrentPodiumContactUids(): Set<string> {
  return new Set(parseUidList(getMeta(PODIUM_CURRENT_CONTACT_UIDS_META)));
}

export function loadDeletedPodiumContactUids(): Set<string> {
  return new Set(parseUidList(getMeta(PODIUM_DELETED_CONTACT_UIDS_META)));
}

export function saveCurrentPodiumContactUids(uids: Iterable<string>): Set<string> {
  const next = uniqueUids(uids);
  setMeta(PODIUM_CURRENT_CONTACT_UIDS_META, JSON.stringify(next));
  return new Set(next);
}

function saveDeletedPodiumContactUids(uids: Iterable<string>): Set<string> {
  const next = uniqueUids(uids);
  setMeta(PODIUM_DELETED_CONTACT_UIDS_META, JSON.stringify(next));
  return new Set(next);
}

export function rememberCurrentPodiumContactUid(uid: string): void {
  const contactUid = String(uid || '').trim();
  if (!contactUid) return;
  const current = loadCurrentPodiumContactUids();
  // Only extend a snapshot created by a full contact-list sync. A partial set
  // would hide every other still-valid Podium contact from customer search.
  if (current.size > 0) {
    current.add(contactUid);
    saveCurrentPodiumContactUids(current);
  }
  const deleted = loadDeletedPodiumContactUids();
  if (deleted.delete(contactUid)) saveDeletedPodiumContactUids(deleted);
}

export function markPodiumContactUidDeleted(uid: string): void {
  const contactUid = String(uid || '').trim();
  if (!contactUid) return;
  const current = loadCurrentPodiumContactUids();
  if (current.delete(contactUid)) saveCurrentPodiumContactUids(current);
  const deleted = loadDeletedPodiumContactUids();
  deleted.add(contactUid);
  saveDeletedPodiumContactUids(deleted);
}

export function isExplicitlyDeletedPodiumContactUid(uid: string): boolean {
  const contactUid = String(uid || '').trim();
  return Boolean(contactUid) && loadDeletedPodiumContactUids().has(contactUid);
}

export function isMissingFromCurrentPodiumContacts(uid: string): boolean {
  const contactUid = String(uid || '').trim();
  if (!contactUid) return false;
  const current = loadCurrentPodiumContactUids();
  return current.size > 0 && !current.has(contactUid);
}

export function isDeletedPodiumContactUid(uid: string): boolean {
  return isExplicitlyDeletedPodiumContactUid(uid) || isMissingFromCurrentPodiumContacts(uid);
}

export function leadHasLocalEstimates(data: JsonRecord): boolean {
  return Array.isArray(data.estimates) && data.estimates.length > 0;
}

export function isSearchablePodiumCustomer(data: JsonRecord): boolean {
  if (data.podiumDeleted === true) return false;
  const uid = String(data.podiumContactUid || data.contactUid || '').trim();
  if (!uid) return false;
  return !isDeletedPodiumContactUid(uid);
}

function hideOrRemoveDeletedLead(
  collection: 'salesLeads' | 'plumbingLeads',
  id: string,
  data: JsonRecord
): 'removed' | 'hidden' {
  markPodiumContactUidDeleted(String(data.podiumContactUid || data.contactUid || ''));
  if (leadHasLocalEstimates(data)) {
    patchDoc(collection, id, {
      podiumDeleted: true,
      podiumDeletedAt: new Date().toISOString(),
    });
    return 'hidden';
  }
  deleteDoc(collection, id);
  return 'removed';
}

export function removeDeletedPodiumContact(contactUid: string): {
  removed: number;
  hidden: number;
} {
  const uid = String(contactUid || '').trim();
  if (!uid) return { removed: 0, hidden: 0 };
  markPodiumContactUidDeleted(uid);
  let removed = 0;
  let hidden = 0;
  for (const collection of ['salesLeads', 'plumbingLeads'] as const) {
    for (const row of listDocs(collection)) {
      const rowUid = String(row.data.podiumContactUid || row.data.contactUid || '').trim();
      if (rowUid !== uid) continue;
      const result = hideOrRemoveDeletedLead(collection, row.id, row.data);
      if (result === 'removed') removed += 1;
      else hidden += 1;
    }
  }
  return { removed, hidden };
}

export function reconcileDeletedPodiumContacts(currentUids: Iterable<string>): {
  currentCount: number;
  removed: number;
  hidden: number;
} {
  const current = saveCurrentPodiumContactUids(currentUids);
  if (current.size === 0) {
    return { currentCount: 0, removed: 0, hidden: 0 };
  }
  const deleted = loadDeletedPodiumContactUids();
  for (const uid of current) deleted.delete(uid);

  let removed = 0;
  let hidden = 0;
  for (const collection of ['salesLeads', 'plumbingLeads'] as const) {
    for (const row of listDocs(collection)) {
      const uid = String(row.data.podiumContactUid || row.data.contactUid || '').trim();
      if (!uid) continue;
      if (current.has(uid)) {
        if (row.data.podiumDeleted === true) {
          patchDoc(collection, row.id, { podiumDeleted: false, podiumDeletedAt: '' });
        }
        continue;
      }
      deleted.add(uid);
      const result = hideOrRemoveDeletedLead(collection, row.id, row.data);
      if (result === 'removed') removed += 1;
      else hidden += 1;
    }
  }
  saveDeletedPodiumContactUids(deleted);
  return { currentCount: current.size, removed, hidden };
}

export function shouldSkipDeletedPodiumUpsert(contactUid: string): boolean {
  return isDeletedPodiumContactUid(contactUid);
}
