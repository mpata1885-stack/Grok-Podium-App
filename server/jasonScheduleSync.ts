import type { Express, Request, Response } from 'express';
import {
  BLOCKED_PODIUM_RECONNECT_ERROR,
  PREFERRED_PODIUM_LOCATION_UID,
  isBlockedPodiumLocation,
} from './podiumLocationGuard.ts';
import {
  getValidPodiumAccessToken,
  isCurrentPodiumLocationBlocked,
  isPodiumSessionConnected,
  resolvePodiumLocationUid,
} from './podium.ts';
import { formatPodiumAddress } from './podiumProperties.ts';
import { getMeta, getPodiumConnection, setMeta } from './store.ts';

type JsonRecord = Record<string, unknown>;

export const JASON_SCHEDULE_CACHE_KEY = 'jason_schedule_cache';
export const JASON_SCHEDULE_REFRESH_MS = 5 * 60 * 1000;
export const JASON_SCHEDULE_LOOKBACK_DAYS = 14;
export const JASON_SCHEDULE_LOOKAHEAD_DAYS = 42;

const PODIUM_API_BASE = () => String(process.env.PODIUM_API_BASE || 'https://api.podium.com/v4').replace(/\/+$/, '');
const TECH_FIELD_CANDIDATES = [
  'assignedUserUids',
  'technicianUids',
  'assigneeUids',
  'assignedUserUid',
  'technicianUid',
  'assigneeUid',
  'userUid',
  'assignees',
  'technicians',
  'assignedUsers',
  'crew',
  'employeeUids',
  'employees',
] as const;

export interface JasonScheduleEvent {
  id: string;
  start: string;
  end: string;
  customerName: string;
  phone: string;
  address: string;
  jobType: string;
  title: string;
  jobNumber: string;
  status: string;
  notes: string;
  jobUid: string;
  visitUid: string;
  podiumUrl: string;
}

export interface JasonScheduleSnapshot {
  ok: boolean;
  connected: boolean;
  jasonUserUid: string;
  jasonName: string;
  matchSource: 'env' | 'firstName' | '';
  technicianFields: string[];
  endpointsUsed: string[];
  syncedAt: string;
  error: string | null;
  events: JasonScheduleEvent[];
}

let memoryCache: JasonScheduleSnapshot | null = null;
let refreshInFlight: Promise<JasonScheduleSnapshot> | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function extractRows(payload: JsonRecord): JsonRecord[] {
  if (Array.isArray(payload.data)) {
    return payload.data.map(asRecord).filter((row) => Object.keys(row).length > 0);
  }
  const data = asRecord(payload.data);
  if (Object.keys(data).length > 0) return [data];
  return Object.keys(payload).length > 0 ? [payload] : [];
}

function nextCursor(payload: JsonRecord): string {
  const metadata = asRecord(payload.metadata);
  return firstString(metadata.nextCursor, metadata.cursor, payload.nextCursor, payload.cursor);
}

function emptySnapshot(error: string | null, connected: boolean): JasonScheduleSnapshot {
  return {
    ok: false,
    connected,
    jasonUserUid: '',
    jasonName: '',
    matchSource: '',
    technicianFields: [],
    endpointsUsed: [],
    syncedAt: new Date().toISOString(),
    error,
    events: [],
  };
}

function readStoredSnapshot(): JasonScheduleSnapshot | null {
  if (memoryCache) return memoryCache;
  const raw = getMeta(JASON_SCHEDULE_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as JasonScheduleSnapshot;
    if (!parsed || !Array.isArray(parsed.events)) return null;
    memoryCache = parsed;
    return parsed;
  } catch {
    return null;
  }
}

function writeSnapshot(snapshot: JasonScheduleSnapshot): void {
  memoryCache = snapshot;
  setMeta(JASON_SCHEDULE_CACHE_KEY, JSON.stringify(snapshot));
}

export function jasonScheduleJobUrl(jobUid: string, locationUid = PREFERRED_PODIUM_LOCATION_UID): string {
  return `https://app.podium.com/hvac/jobs?locationUid=${encodeURIComponent(locationUid)}&_sid=${encodeURIComponent(jobUid)}`;
}

export function isJasonScheduleWebhookEvent(eventType: string): boolean {
  return /(^|[._-])(job|visit|appointment)([._-]|$)/i.test(eventType.trim());
}

export function jasonScheduleWindow(now = new Date()): { start: Date; end: Date } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - JASON_SCHEDULE_LOOKBACK_DAYS);
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  end.setDate(end.getDate() + JASON_SCHEDULE_LOOKAHEAD_DAYS);
  return { start, end };
}

function isCanceledOrDeleted(record: JsonRecord): boolean {
  if (firstString(record.deletedAt, record.archivedAt, record.deleted_at, record.archived_at)) return true;
  const status = firstString(record.status, record.state).toLowerCase();
  return status.includes('cancel') || status === 'deleted';
}

function collectUidValues(value: unknown): string[] {
  if (typeof value === 'string' || typeof value === 'number') {
    const uid = String(value).trim();
    return uid ? [uid] : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectUidValues(item));
  const record = asRecord(value);
  const nested = record.uid || record.userUid || record.id || record.technicianUid || record.assignedUserUid;
  return nested == null || nested === value ? [] : collectUidValues(nested);
}

export function technicianFieldsOnRecord(record: JsonRecord): string[] {
  return TECH_FIELD_CANDIDATES.filter((key) => record[key] != null && collectUidValues(record[key]).length > 0);
}

export function recordAssignedToUser(record: JsonRecord, userUid: string): boolean {
  if (!userUid) return false;
  return TECH_FIELD_CANDIDATES.some((key) => collectUidValues(record[key]).includes(userUid));
}

function parseTime(value: unknown): Date | null {
  const raw = firstString(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function visitStart(record: JsonRecord): Date | null {
  return parseTime(record.startAt || record.startsAt || record.scheduledAt || record.start);
}

function visitEnd(record: JsonRecord, start: Date): Date {
  return parseTime(record.endAt || record.endsAt || record.scheduledEndAt || record.end) || new Date(start.getTime() + 60 * 60 * 1000);
}

function inWindow(start: Date, window: { start: Date; end: Date }): boolean {
  return start.getTime() >= window.start.getTime() && start.getTime() <= window.end.getTime();
}

async function podiumGet(path: string): Promise<{ ok: boolean; status: number; json: JsonRecord; text: string }> {
  if (path.includes('01a29ede-b6db-77d0-9c26-f7d44b4b5380')) {
    throw new Error('Refusing to read blocked Test Location A.');
  }
  const token = await getValidPodiumAccessToken();
  const response = await fetch(`${PODIUM_API_BASE()}${path}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  const text = await response.text();
  let json: JsonRecord = {};
  if (text) {
    try {
      json = asRecord(JSON.parse(text) as unknown);
    } catch {
      json = { raw: text.slice(0, 300) };
    }
  }
  return { ok: response.ok, status: response.status, json, text };
}

async function paginateGet(path: string, maxPages = 20): Promise<{ rows: JsonRecord[]; endpoint: string; error: string | null }> {
  const rows: JsonRecord[] = [];
  let cursor = '';
  for (let page = 0; page < maxPages; page += 1) {
    const url = cursor ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : path;
    const result = await podiumGet(url);
    if (!result.ok) {
      const message =
        firstString(result.json.message, result.json.error, result.json.error_description) ||
        `Podium request failed (${result.status}) for ${path}`;
      return { rows, endpoint: path, error: message };
    }
    rows.push(...extractRows(result.json));
    const next = nextCursor(result.json);
    if (!next || extractRows(result.json).length === 0) break;
    cursor = next;
  }
  return { rows, endpoint: path, error: null };
}

function contactName(record: JsonRecord): string {
  return (
    firstString(record.name, record.fullName, record.displayName) ||
    [firstString(record.firstName), firstString(record.lastName)].filter(Boolean).join(' ')
  );
}

function contactPhone(record: JsonRecord): string {
  const phones = asArray(record.phoneNumbers || record.phones);
  const firstPhone = asRecord(phones[0]);
  return firstString(record.phone, record.phoneNumber, record.mobile, firstPhone.number, firstPhone.phone, phones[0]);
}

function pickContact(contacts: unknown[], contactUid: string): JsonRecord {
  const records = contacts.map((item) => (typeof item === 'string' ? { uid: item } : asRecord(item)));
  if (contactUid) {
    const matched = records.find((item) => firstString(item.uid, item.contactUid, item.id) === contactUid);
    if (matched) return matched;
  }
  return records[0] || {};
}

async function resolveJasonUser(locationUid: string): Promise<{
  uid: string;
  name: string;
  source: 'env' | 'firstName' | '';
  error: string | null;
}> {
  const override = String(process.env.JASON_PODIUM_USER_UID || '').trim();
  const listed = await paginateGet('/users?limit=100&includeAgents=false', 10);
  if (listed.error && !override) {
    return { uid: '', name: '', source: '', error: listed.error };
  }
  console.log('Jason schedule Podium users', {
    endpoint: '/users?limit=100&includeAgents=false',
    count: listed.rows.length,
    sampleKeys: Object.keys(listed.rows[0] || {}),
    names: listed.rows.slice(0, 20).map((row) => ({
      uid: firstString(row.uid, row.id),
      firstName: firstString(row.firstName),
      lastName: firstString(row.lastName),
    })),
  });
  if (override) {
    const matched = listed.rows.find((row) => firstString(row.uid, row.id) === override);
    const name = matched
      ? [firstString(matched.firstName), firstString(matched.lastName)].filter(Boolean).join(' ')
      : 'Jason';
    console.log('Jason schedule user match', { source: 'env', uid: override, name, locationUid });
    return { uid: override, name: name || 'Jason', source: 'env', error: null };
  }
  const jasons = listed.rows.filter((row) => firstString(row.firstName).toLowerCase() === 'jason');
  const preferred =
    jasons.find((row) => {
      const locations = asArray(row.locations).map((item) => firstString(asRecord(item).uid, asRecord(item).locationUid, item));
      return locations.length === 0 || locations.includes(locationUid);
    }) || jasons[0];
  if (!preferred) {
    return { uid: '', name: '', source: '', error: 'Could not match a Podium user whose first name is Jason.' };
  }
  const uid = firstString(preferred.uid, preferred.id);
  const name = [firstString(preferred.firstName), firstString(preferred.lastName)].filter(Boolean).join(' ') || 'Jason';
  console.log('Jason schedule user match', { source: 'firstName', uid, name, locationUid, candidateCount: jasons.length });
  return { uid, name, source: 'firstName', error: uid ? null : 'Matched Jason user is missing a uid.' };
}

async function listVisits(locationUid: string, window: { start: Date; end: Date }): Promise<{
  rows: JsonRecord[];
  endpoint: string;
  error: string | null;
}> {
  const startIso = window.start.toISOString();
  const endIso = window.end.toISOString();
  const attempts = [
    `/fsm/visits?locationUid=${encodeURIComponent(locationUid)}&limit=100&startAt=${encodeURIComponent(startIso)}&endAt=${encodeURIComponent(endIso)}`,
    `/fsm/visits?locationUid=${encodeURIComponent(locationUid)}&limit=100`,
  ];
  let lastError: string | null = null;
  for (const path of attempts) {
    const listed = await paginateGet(path, 20);
    console.log('Jason schedule visit list', {
      endpoint: path,
      ok: !listed.error,
      count: listed.rows.length,
      error: listed.error,
      sampleKeys: Object.keys(listed.rows[0] || {}),
    });
    if (!listed.error) return listed;
    lastError = listed.error;
  }
  return { rows: [], endpoint: attempts[attempts.length - 1], error: lastError };
}

async function listJobs(locationUid: string): Promise<{ rows: JsonRecord[]; endpoint: string; error: string | null }> {
  const path = `/fsm/jobs?locationUid=${encodeURIComponent(locationUid)}&limit=100`;
  const listed = await paginateGet(path, 20);
  console.log('Jason schedule job list', {
    endpoint: path,
    ok: !listed.error,
    count: listed.rows.length,
    error: listed.error,
    sampleKeys: Object.keys(listed.rows[0] || {}),
  });
  return listed;
}

async function readJob(jobUid: string): Promise<JsonRecord> {
  const path = `/fsm/jobs/${encodeURIComponent(jobUid)}`;
  const result = await podiumGet(path);
  if (!result.ok) {
    console.warn(`Jason schedule job lookup skipped for GET ${path}: ${result.status}`);
    return {};
  }
  const record = asRecord(result.json.data);
  return Object.keys(record).length > 0 ? record : result.json;
}

async function readProperty(propertyUid: string): Promise<JsonRecord> {
  if (!propertyUid) return {};
  const path = `/fsm/properties/${encodeURIComponent(propertyUid)}`;
  const result = await podiumGet(path);
  if (!result.ok) {
    console.warn(`Jason schedule property lookup skipped for GET ${path}: ${result.status}`);
    return {};
  }
  const record = asRecord(result.json.data);
  return Object.keys(record).length > 0 ? record : result.json;
}

async function readJobNotes(jobUid: string, locationUid: string): Promise<string> {
  const params = new URLSearchParams({ jobUid, limit: '20', locationUid });
  const path = `/fsm/job_notes?${params.toString()}`;
  const result = await podiumGet(path);
  if (!result.ok) return '';
  return extractRows(result.json)
    .map((row) => firstString(row.body, row.note, row.text, row.content, row.description))
    .filter(Boolean)
    .join('\n');
}

async function visitsForJob(jobUid: string, locationUid: string): Promise<JsonRecord[]> {
  const params = new URLSearchParams({ jobUid, locationUid, limit: '20' });
  const listed = await paginateGet(`/fsm/visits?${params.toString()}`, 3);
  return listed.rows;
}

export async function refreshJasonSchedule(reason = 'manual'): Promise<JasonScheduleSnapshot> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const connected = isPodiumSessionConnected();
    if (!connected) {
      const snapshot = emptySnapshot('Podium is not connected.', false);
      writeSnapshot(snapshot);
      return snapshot;
    }
    if (isCurrentPodiumLocationBlocked()) {
      const snapshot = emptySnapshot(BLOCKED_PODIUM_RECONNECT_ERROR, true);
      writeSnapshot(snapshot);
      return snapshot;
    }

    try {
      const locationUid = await resolvePodiumLocationUid();
      if (isBlockedPodiumLocation(locationUid) || locationUid !== PREFERRED_PODIUM_LOCATION_UID) {
        const snapshot = emptySnapshot('Jason schedule sync only reads the Monomoy Mechanical Podium location.', true);
        writeSnapshot(snapshot);
        return snapshot;
      }

      const window = jasonScheduleWindow();
      const jason = await resolveJasonUser(locationUid);
      if (!jason.uid) {
        const snapshot = {
          ...emptySnapshot(jason.error || 'Could not match Jason in Podium users.', true),
          endpointsUsed: ['/users'],
        };
        writeSnapshot(snapshot);
        return snapshot;
      }

      const endpointsUsed = ['/users'];
      const technicianFields = new Set<string>();
      let visits = await listVisits(locationUid, window);
      if (!visits.error) endpointsUsed.push(visits.endpoint.split('?')[0]);

      const jobsByUid = new Map<string, JsonRecord>();
      if (visits.error || visits.rows.length === 0) {
        const jobs = await listJobs(locationUid);
        if (!jobs.error) endpointsUsed.push('/fsm/jobs');
        for (const job of jobs.rows) {
          const uid = firstString(job.uid, job.id);
          if (uid) jobsByUid.set(uid, job);
        }
        if (visits.rows.length === 0) {
          const collected: JsonRecord[] = [];
          for (const job of jobs.rows) {
            const jobUid = firstString(job.uid, job.id);
            if (!jobUid) continue;
            const jobVisits = await visitsForJob(jobUid, locationUid);
            collected.push(...jobVisits.map((visit) => ({ ...visit, jobUid: firstString(visit.jobUid, jobUid) })));
          }
          if (collected.length > 0) endpointsUsed.push('/fsm/visits');
          visits = { rows: collected, endpoint: '/fsm/visits', error: jobs.error };
        }
      }

      const events: JasonScheduleEvent[] = [];
      for (const visit of visits.rows) {
        for (const field of technicianFieldsOnRecord(visit)) technicianFields.add(`visit.${field}`);
        const jobUid = firstString(visit.jobUid, visit.job_uid, asRecord(visit.job).uid);
        let job = jobsByUid.get(jobUid) || {};
        if (jobUid && Object.keys(job).length === 0) {
          job = await readJob(jobUid);
          if (Object.keys(job).length > 0) jobsByUid.set(jobUid, job);
          if (!endpointsUsed.includes('/fsm/jobs/{uid}')) endpointsUsed.push('/fsm/jobs/{uid}');
        }
        for (const field of technicianFieldsOnRecord(job)) technicianFields.add(`job.${field}`);

        const visitLocation = firstString(visit.locationUid, job.locationUid);
        if (visitLocation && (isBlockedPodiumLocation(visitLocation) || visitLocation !== PREFERRED_PODIUM_LOCATION_UID)) {
          continue;
        }
        if (isCanceledOrDeleted(visit) || isCanceledOrDeleted(job)) continue;

        const assigned = recordAssignedToUser(visit, jason.uid) || recordAssignedToUser(job, jason.uid);
        if (!assigned) continue;

        const start = visitStart(visit);
        if (!start || !inWindow(start, window)) continue;
        const end = visitEnd(visit, start);

        const propertyUid = firstString(job.propertyUid, visit.propertyUid);
        const property = propertyUid ? await readProperty(propertyUid) : {};
        if (propertyUid && !endpointsUsed.includes('/fsm/properties/{uid}')) endpointsUsed.push('/fsm/properties/{uid}');
        const contact = pickContact(asArray(property.contacts), firstString(job.contactUid, visit.contactUid));
        const notes = [firstString(job.description, visit.description, visit.notes), await readJobNotes(jobUid, locationUid)]
          .filter(Boolean)
          .join('\n');
        if (jobUid && !endpointsUsed.includes('/fsm/job_notes')) endpointsUsed.push('/fsm/job_notes');

        events.push({
          id: firstString(visit.uid, visit.id, `${jobUid}-${start.toISOString()}`),
          start: start.toISOString(),
          end: end.toISOString(),
          customerName: contactName(contact) || firstString(job.title) || 'Customer',
          phone: contactPhone(contact),
          address: formatPodiumAddress(job.address) || formatPodiumAddress(property.address) || firstString(job.address),
          jobType: firstString(job.title, job.jobType, visit.title),
          title: firstString(job.title, visit.title),
          jobNumber: firstString(job.number, job.jobNumber),
          status: firstString(visit.status, job.status),
          notes,
          jobUid,
          visitUid: firstString(visit.uid, visit.id),
          podiumUrl: jobUid ? jasonScheduleJobUrl(jobUid, locationUid) : '',
        });
      }

      events.sort((a, b) => a.start.localeCompare(b.start));
      const snapshot: JasonScheduleSnapshot = {
        ok: true,
        connected: true,
        jasonUserUid: jason.uid,
        jasonName: jason.name,
        matchSource: jason.source,
        technicianFields: [...technicianFields],
        endpointsUsed,
        syncedAt: new Date().toISOString(),
        error: null,
        events,
      };
      console.log('Jason schedule sync complete', {
        reason,
        locationUid,
        jasonUserUid: jason.uid,
        jasonName: jason.name,
        matchSource: jason.source,
        technicianFields: snapshot.technicianFields,
        endpointsUsed,
        eventCount: events.length,
        windowStart: window.start.toISOString(),
        windowEnd: window.end.toISOString(),
      });
      writeSnapshot(snapshot);
      return snapshot;
    } catch (err) {
      const snapshot = emptySnapshot(err instanceof Error ? err.message : 'Unable to sync Jason schedule.', true);
      console.warn('Jason schedule sync failed:', snapshot.error);
      writeSnapshot(snapshot);
      return snapshot;
    }
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export function refreshJasonScheduleFromWebhook(eventType: string): void {
  if (!isJasonScheduleWebhookEvent(eventType)) return;
  console.log('Jason schedule webhook refresh queued', { eventType });
  void refreshJasonSchedule(`webhook:${eventType}`);
}

function filterEvents(events: JasonScheduleEvent[], startRaw: string, endRaw: string): JasonScheduleEvent[] {
  const start = startRaw ? new Date(startRaw) : null;
  const end = endRaw ? new Date(endRaw) : null;
  return events.filter((event) => {
    const eventStart = new Date(event.start);
    if (start && !Number.isNaN(start.getTime()) && eventStart < start) return false;
    if (end && !Number.isNaN(end.getTime()) && eventStart > end) return false;
    return true;
  });
}

export function readJasonSchedule(start = '', end = ''): JasonScheduleSnapshot {
  const cached = readStoredSnapshot();
  if (!cached) {
    return emptySnapshot(isPodiumSessionConnected() ? null : 'Podium is not connected.', isPodiumSessionConnected());
  }
  return { ...cached, events: filterEvents(cached.events, start, end) };
}

export function registerJasonScheduleRoutes(app: Express): void {
  app.get('/api/jasons-schedule', async (req: Request, res: Response) => {
    const start = String(req.query.start || '');
    const end = String(req.query.end || '');
    const refresh = String(req.query.refresh || '') === '1';
    try {
      if (refresh || !readStoredSnapshot()) {
        await refreshJasonSchedule(refresh ? 'page' : 'cache-miss');
      }
      res.json(readJasonSchedule(start, end));
    } catch (err) {
      res.status(500).json({
        ...emptySnapshot(err instanceof Error ? err.message : 'Unable to load Jason schedule.', isPodiumSessionConnected()),
      });
    }
  });

  app.post('/api/jasons-schedule/refresh', async (_req: Request, res: Response) => {
    try {
      const snapshot = await refreshJasonSchedule('manual');
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        ...emptySnapshot(err instanceof Error ? err.message : 'Unable to refresh Jason schedule.', isPodiumSessionConnected()),
      });
    }
  });
}

export function startJasonSchedulePoller(): void {
  if (refreshTimer) return;
  void refreshJasonSchedule('startup');
  refreshTimer = setInterval(() => {
    void refreshJasonSchedule('interval');
  }, JASON_SCHEDULE_REFRESH_MS);
  refreshTimer.unref?.();
}

export function resetJasonScheduleCacheForTests(): void {
  memoryCache = null;
  refreshInFlight = null;
}

export function connectedLocationUidForTests(): string {
  return String(getPodiumConnection()?.locationUid || '');
}
