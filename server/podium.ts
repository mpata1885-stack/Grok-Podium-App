import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import type { CustomerSearchHit } from '../src/types/estimates.ts';
import { VALIDATION_LIMITS } from '../src/types/hvac.ts';
import {
  contactTextMatchesQuery,
  formatPodiumOptOutMessage,
  isPodiumOptOutError,
  isValidEmailAddress,
  normalizePhoneForPodium,
  resolvePodiumSendChannel,
  sanitizePhoneDisplay,
  type PodiumSendChannel,
} from '../src/utils/phone.ts';
import { podiumContactUrl } from '../src/utils/podium.ts';
import {
  BLOCKED_PODIUM_LOCATION_REJECT_ERROR,
  BLOCKED_PODIUM_OAUTH_ERROR,
  BLOCKED_PODIUM_RECONNECT_ERROR,
  PREFERRED_PODIUM_LOCATION_UID,
  filterAllowedPodiumLocations,
  isBlockedPodiumLocation,
  selectPreferredPodiumLocation,
} from './podiumLocationGuard.ts';
import {
  PODIUM_CONTACT_LIST_FALLBACK_PATH,
  PODIUM_CONTACT_LIST_PATH,
  PODIUM_CONTACT_SYNC_LIMIT,
  PODIUM_CONTACT_SYNC_MAX_PAGES,
  PODIUM_CONVERSATION_PAGE_LIMIT,
  PODIUM_CONVERSATION_SYNC_MAX_PAGES,
  formatPodiumContactSyncSummary,
  localLeadRecencyMs,
  mergePodiumRecencyMs,
  podiumContactSyncKey,
  podiumConversationMessagesPath,
  podiumIdTimestampMs,
  podiumRecordRecencyMs,
  selectMostRecentPodiumContacts,
  sortPodiumRecordsNewestFirst,
} from './podiumContactSync.ts';
import {
  isSearchablePodiumCustomer,
  reconcileDeletedPodiumContacts,
  rememberCurrentPodiumContactUid,
  removeDeletedPodiumContact,
  saveCurrentPodiumContactUids,
  shouldSkipDeletedPodiumUpsert,
} from './podiumContactReconcile.ts';
import {
  isPodiumLeadIntakePaused,
  podiumLeadIntakeStatus,
  setPodiumLeadIntakePaused,
} from './podiumLeadIntake.ts';
import {
  addressFromProperties,
  formatPodiumAddress,
  indexPropertiesByContactUid,
  mergeContactProperties,
  parseStoredProperties,
  propertiesFromContactRecord,
  propertiesFromUnknown,
  type PodiumContactProperty,
} from './podiumProperties.ts';
import { clampPhone, clampStr, defaultTodayStr, makeDocId, nowIso } from './sanitize.ts';
import {
  clearPodiumConnection,
  consumePodiumOauthState,
  countPodiumWebhookEvents,
  getDoc,
  getPodiumConnection,
  insertPodiumWebhookEvent,
  countPricebookItems,
  getMeta,
  getPricebookItemByPodiumUid,
  listDocs,
  listEstimates,
  listRecentPodiumWebhookEvents,
  markPodiumWebhookEventProcessed,
  patchDoc,
  putDoc,
  savePodiumConnection,
  savePodiumOauthState,
  setMeta,
  SHARED_WORKSPACE_ID,
  upsertPricebookItem,
  type PodiumConnectionRow,
  type PricebookItemRow,
} from './store.ts';

export const DEFAULT_PODIUM_LOCATION_UID = PREFERRED_PODIUM_LOCATION_UID;
export {
  BLOCKED_PODIUM_LOCATION_REJECT_ERROR,
  BLOCKED_PODIUM_OAUTH_ERROR,
  BLOCKED_PODIUM_RECONNECT_ERROR,
  isBlockedPodiumLocation,
  selectPreferredPodiumLocation,
} from './podiumLocationGuard.ts';
export const PODIUM_OAUTH_SCOPES = [
  'read_contacts',
  'write_contacts',
  'read_messages',
  'write_messages',
  'read_locations',
  'read_users',
  'write_appointments',
  'read_products',
  'read_fsm_customers',
  'read_fsm_jobs',
] as const;

const WEBHOOK_EVENT_SCOPES: Record<string, string[]> = {
  'contact.created': ['read_contacts'],
  'contact.updated': ['read_contacts'],
  'contact.deleted': ['read_contacts'],
  'contact.merged': ['read_contacts'],
  'message.received': ['read_messages'],
  'message.sent': ['read_messages'],
  'call.received': ['read_calls', 'read_phones'],
  'call.missed': ['read_calls', 'read_phones'],
  'call.completed': ['read_calls', 'read_phones'],
  'call.voicemail_left': ['read_calls', 'read_phones'],
};

export const PODIUM_WEBHOOK_EVENT_TYPES = [
  'contact.created',
  'contact.updated',
  'contact.deleted',
  'contact.merged',
  'message.received',
  'message.sent',
  'call.received',
  'call.missed',
  'call.completed',
  'call.voicemail_left',
] as const;

export function parseScopeList(raw: string | string[] | undefined | null): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || '').trim()).filter(Boolean);
  }
  return String(raw || '')
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function webhookEventsForScopes(grantedScopes: string[]): string[] {
  const granted = new Set(grantedScopes.map((scope) => scope.trim()).filter(Boolean));
  if (granted.size === 0) {
    return [
      'contact.created',
      'contact.updated',
      'contact.deleted',
      'contact.merged',
      'message.received',
      'message.sent',
    ];
  }
  return PODIUM_WEBHOOK_EVENT_TYPES.filter((eventType) => {
    const required = WEBHOOK_EVENT_SCOPES[eventType] || [];
    return required.some((scope) => granted.has(scope));
  });
}

const PODIUM_AUTHORIZE_URL = 'https://api.podium.com/oauth/authorize';
const PODIUM_TOKEN_URL = 'https://api.podium.com/oauth/token';
const DEFAULT_PODIUM_API_BASE = 'https://api.podium.com/v4';

function podiumApiBase(): string {
  return envTrim('PODIUM_API_BASE') || DEFAULT_PODIUM_API_BASE;
}
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_TTL_MS = 10 * 60 * 60 * 1000;
const SYSTEM_OWNER_ID = 'podium';
const CONTACT_SYNC_MAX_PAGES = PODIUM_CONTACT_SYNC_MAX_PAGES;
const CONTACT_PAGE_DELAY_MS = 80;
const PODIUM_429_MAX_RETRIES = 5;
const LIVE_SEARCH_HYDRATE_LIMIT = 10;
const LIVE_SEARCH_HYDRATE_CONCURRENCY = 3;

type JsonRecord = Record<string, unknown>;

export interface PodiumRequest extends Request {
  rawBody?: Buffer;
}

function envTrim(name: string): string {
  return String(process.env[name] || '').trim();
}

export function getPodiumClientId(): string {
  return envTrim('PODIUM_CLIENT_ID');
}

export function getPodiumClientSecret(): string {
  return envTrim('PODIUM_CLIENT_SECRET');
}

export function getPodiumWebhookSecret(): string {
  return envTrim('PODIUM_WEBHOOK_SECRET');
}

export function getPodiumLocationUid(): string {
  const stored = String(getPodiumConnection()?.locationUid || '').trim();
  if (stored) return stored;
  return envTrim('PODIUM_LOCATION_UID') || DEFAULT_PODIUM_LOCATION_UID;
}

export function isPodiumConfigured(): boolean {
  return Boolean(getPodiumClientId() && getPodiumClientSecret());
}

export function resolveAppBaseUrl(req: Request): string {
  const configured = envTrim('APP_BASE_URL').replace(/\/+$/, '');
  if (configured) return configured;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || req.protocol || 'http';
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || String(req.headers.host || 'localhost').trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

export function podiumRedirectUri(req: Request): string {
  return `${resolveAppBaseUrl(req)}/api/podium/callback`;
}

export function podiumWebhookUrl(req: Request): string {
  return `${resolveAppBaseUrl(req)}/api/podium/webhook`;
}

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

function normalizePhone(value: string): string {
  const digits = sanitizePhoneDisplay(value).replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

export class PodiumSendError extends Error {
  status: number;
  optedOut: boolean;
  channel: PodiumSendChannel;
  identifier: string;

  constructor(
    message: string,
    options: { status?: number; optedOut?: boolean; channel: PodiumSendChannel; identifier: string }
  ) {
    super(message);
    this.name = 'PodiumSendError';
    this.status = options.status ?? 502;
    this.optedOut = Boolean(options.optedOut);
    this.channel = options.channel;
    this.identifier = options.identifier;
  }
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPodiumConnected(): boolean {
  const connection = getPodiumConnection();
  return Boolean(connection?.accessToken || connection?.refreshToken);
}

function decodeJwtExpiryMs(token: string): number {
  const parts = token.split('.');
  if (parts.length < 2) return 0;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: unknown;
    };
    const exp = Number(payload.exp);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function tokenExpiryMs(tokenPayload: JsonRecord, accessToken: string): number {
  const expiresIn = Number(tokenPayload.expires_in);
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    return Date.now() + expiresIn * 1000;
  }
  const jwtExp = decodeJwtExpiryMs(accessToken);
  if (jwtExp > 0) return jwtExp;
  return Date.now() + DEFAULT_TOKEN_TTL_MS;
}

async function podiumFetchJson(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; json: JsonRecord; text: string }> {
  const response = await fetch(url, init);
  const text = await response.text();
  let json: JsonRecord = {};
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      json = asRecord(parsed);
    } catch {
      json = { raw: text.slice(0, 500) };
    }
  }
  return { ok: response.ok, status: response.status, json, text };
}

async function exchangeToken(body: JsonRecord): Promise<JsonRecord> {
  const result = await podiumFetchJson(PODIUM_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!result.ok) {
    const message =
      firstString(result.json.error_description, result.json.error, result.json.message) ||
      `Podium token request failed (${result.status}).`;
    throw new Error(message);
  }
  return result.json;
}

export async function getValidPodiumAccessToken(): Promise<string> {
  const connection = getPodiumConnection();
  if (!connection?.accessToken && !connection?.refreshToken) {
    throw new Error('Podium is not connected.');
  }
  const expiresSoon =
    !connection.expiresAt || connection.expiresAt - Date.now() <= TOKEN_REFRESH_SKEW_MS;
  if (connection.accessToken && !expiresSoon) {
    return connection.accessToken;
  }
  if (!connection.refreshToken) {
    throw new Error('Podium access token expired and no refresh token is stored.');
  }
  if (!isPodiumConfigured()) {
    throw new Error('Podium client credentials are not configured.');
  }
  const refreshed = await exchangeToken({
    client_id: getPodiumClientId(),
    client_secret: getPodiumClientSecret(),
    grant_type: 'refresh_token',
    refresh_token: connection.refreshToken,
  });
  const accessToken = firstString(refreshed.access_token);
  if (!accessToken) {
    throw new Error('Podium refresh response did not include an access token.');
  }
  savePodiumConnection({
    accessToken,
    refreshToken: firstString(refreshed.refresh_token) || connection.refreshToken,
    expiresAt: tokenExpiryMs(refreshed, accessToken),
    tokenType: firstString(refreshed.token_type) || connection.tokenType || 'Bearer',
    scopes: firstString(refreshed.scope) || connection.scopes,
  });
  return accessToken;
}

async function podiumApi(
  path: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; json: JsonRecord; text: string }> {
  const token = await getValidPodiumAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const send = async (accessToken: string) => {
    headers.set('Authorization', `Bearer ${accessToken}`);
    return podiumFetchJson(`${podiumApiBase()}${path}`, { ...init, headers });
  };

  let result = await send(token);
  if (result.status === 401 && getPodiumConnection()?.refreshToken) {
    savePodiumConnection({ expiresAt: 0 });
    const retryToken = await getValidPodiumAccessToken();
    result = await send(retryToken);
  }

  for (let attempt = 0; result.status === 429 && attempt < PODIUM_429_MAX_RETRIES; attempt += 1) {
    const backoffMs = Math.min(8000, 400 * 2 ** attempt) + Math.floor(Math.random() * 200);
    console.warn(`Podium rate limited ${path}; retrying in ${backoffMs}ms (attempt ${attempt + 1}).`);
    await sleep(backoffMs);
    result = await send(await getValidPodiumAccessToken());
  }
  return result;
}

function podiumApiErrorMessage(
  result: { status: number; json: JsonRecord; text?: string },
  path: string
): string {
  const nestedError = asRecord(result.json.error);
  const errors = asArray(result.json.errors);
  const firstListedError = errors.length
    ? typeof errors[0] === 'string'
      ? errors[0]
      : firstString(asRecord(errors[0]).message, asRecord(errors[0]).error, asRecord(errors[0]).detail)
    : '';
  const detail = firstString(
    result.json.message,
    typeof result.json.error === 'string' ? result.json.error : '',
    nestedError.message,
    nestedError.error,
    result.json.error_description,
    result.json.detail,
    result.json.title,
    firstListedError,
    result.json.raw,
    result.text && result.text.length < 300 ? result.text : ''
  );
  return detail
    ? `Podium request failed (${result.status}) for ${path}: ${detail}`
    : `Podium request failed (${result.status}) for ${path}.`;
}

interface PodiumLocation {
  uid: string;
  name: string;
  archived: boolean;
}

let cachedLocations: { fetchedAt: number; locations: PodiumLocation[] } | null = null;
const LOCATION_CACHE_MS = 60 * 1000;

function locationFromUnknown(value: unknown): PodiumLocation | null {
  const location = asRecord(value);
  const uid = firstString(location.uid, location.id);
  if (!uid) return null;
  return {
    uid,
    name: firstString(location.displayName, location.name),
    archived: Boolean(location.archived),
  };
}

function allowedLocationPool(locations: PodiumLocation[]): PodiumLocation[] {
  const allowed = filterAllowedPodiumLocations(locations);
  const active = allowed.filter((location) => !location.archived);
  return active.length > 0 ? active : allowed;
}

function locationNameForUid(uid: string, locations = cachedLocations?.locations || []): string {
  return locations.find((location) => location.uid === uid)?.name || '';
}

export function isCurrentPodiumLocationBlocked(): boolean {
  const stored = String(getPodiumConnection()?.locationUid || '').trim();
  if (!stored) return false;
  return isBlockedPodiumLocation({
    uid: stored,
    name: locationNameForUid(stored),
  });
}

function assertPodiumLocationAllowed(locationUid: string, locationName = ''): void {
  if (isBlockedPodiumLocation({ uid: locationUid, name: locationName }) || isCurrentPodiumLocationBlocked()) {
    throw new Error(BLOCKED_PODIUM_RECONNECT_ERROR);
  }
}

async function fetchPodiumLocationsWithAccessToken(accessToken: string): Promise<PodiumLocation[]> {
  const items: JsonRecord[] = [];
  let cursor = '';
  const seenCursors = new Set<string>();
  for (let page = 0; page < 10; page += 1) {
    const path = cursor
      ? `/locations?limit=100&cursor=${encodeURIComponent(cursor)}`
      : '/locations?limit=100';
    const result = await podiumFetchJson(`${podiumApiBase()}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    if (!result.ok) {
      throw new Error(podiumApiErrorMessage(result, '/locations'));
    }
    const pageItems = extractDataArray(result.json);
    items.push(...pageItems);
    const next = nextCursor(result.json);
    if (!next || pageItems.length === 0) break;
    if (seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  const locations = items.map(locationFromUnknown).filter((item): item is PodiumLocation => Boolean(item));
  cachedLocations = { fetchedAt: Date.now(), locations };
  return locations;
}

async function fetchPodiumLocations(forceRefresh = false): Promise<PodiumLocation[]> {
  if (!forceRefresh && cachedLocations && Date.now() - cachedLocations.fetchedAt < LOCATION_CACHE_MS) {
    return cachedLocations.locations;
  }
  const rows = await paginatePodium('/locations?limit=100', 10);
  const locations = rows.map(locationFromUnknown).filter((item): item is PodiumLocation => Boolean(item));
  cachedLocations = { fetchedAt: Date.now(), locations };
  return locations;
}

export async function resolvePodiumLocationUid(forceRefresh = false): Promise<string> {
  const explicit = envTrim('PODIUM_LOCATION_UID');
  const stored = String(getPodiumConnection()?.locationUid || '').trim();
  try {
    const locations = await fetchPodiumLocations(forceRefresh);
    const pool = allowedLocationPool(locations);
    if (locations.length > 0 && pool.length === 0) {
      throw new Error(BLOCKED_PODIUM_RECONNECT_ERROR);
    }
    const valid = new Set(pool.map((location) => location.uid));
    const storedAllowed =
      stored && !isBlockedPodiumLocation({ uid: stored, name: locationNameForUid(stored, locations) })
        ? stored
        : '';
    const explicitAllowed =
      explicit && !isBlockedPodiumLocation({ uid: explicit, name: locationNameForUid(explicit, locations) })
        ? explicit
        : '';
    const preferred = selectPreferredPodiumLocation(pool);
    const chosen =
      (explicitAllowed && valid.has(explicitAllowed) ? explicitAllowed : '') ||
      (storedAllowed && valid.has(storedAllowed) ? storedAllowed : '') ||
      preferred?.uid ||
      '';
    if (chosen) {
      if (isBlockedPodiumLocation({ uid: chosen, name: locationNameForUid(chosen, locations) })) {
        throw new Error(BLOCKED_PODIUM_RECONNECT_ERROR);
      }
      if (chosen !== stored) savePodiumConnection({ locationUid: chosen });
      return chosen;
    }
  } catch (err) {
    if (err instanceof Error && err.message === BLOCKED_PODIUM_RECONNECT_ERROR) {
      throw err;
    }
    console.warn(
      'Podium location discovery failed:',
      err instanceof Error ? err.message : err
    );
  }
  if (isBlockedPodiumLocation(stored) || isBlockedPodiumLocation(explicit) || isCurrentPodiumLocationBlocked()) {
    throw new Error(BLOCKED_PODIUM_RECONNECT_ERROR);
  }
  if (stored && stored !== DEFAULT_PODIUM_LOCATION_UID) return stored;
  if (explicit && explicit !== DEFAULT_PODIUM_LOCATION_UID) return explicit;
  const fallback = stored || explicit || DEFAULT_PODIUM_LOCATION_UID;
  if (isBlockedPodiumLocation(fallback)) {
    throw new Error(BLOCKED_PODIUM_RECONNECT_ERROR);
  }
  return fallback;
}

export async function listPodiumLocations(forceRefresh = false): Promise<{
  currentLocationUid: string;
  currentLocationName: string;
  blockedCurrentLocation: boolean;
  locations: PodiumLocation[];
}> {
  const locations = isPodiumConnected() ? await fetchPodiumLocations(forceRefresh) : [];
  const storedUid = String(getPodiumConnection()?.locationUid || '').trim();
  const storedName = locationNameForUid(storedUid, locations);
  const blockedCurrentLocation = isBlockedPodiumLocation({ uid: storedUid, name: storedName });
  let currentLocationUid = storedUid || getPodiumLocationUid();
  if (isPodiumConnected()) {
    try {
      currentLocationUid = await resolvePodiumLocationUid(forceRefresh);
    } catch (err) {
      if (!(err instanceof Error) || err.message !== BLOCKED_PODIUM_RECONNECT_ERROR) {
        throw err;
      }
    }
  }
  const current = locations.find((location) => location.uid === currentLocationUid);
  return {
    currentLocationUid,
    currentLocationName: current?.name || storedName,
    blockedCurrentLocation:
      blockedCurrentLocation ||
      isBlockedPodiumLocation({ uid: currentLocationUid, name: current?.name || storedName }),
    locations: filterAllowedPodiumLocations(locations),
  };
}

export interface PodiumCompanyDirectoryUser {
  uid: string;
  email: string;
  name: string;
}

function podiumUserLocationUids(user: JsonRecord): string[] {
  return asArray(user.locations)
    .map((item) => firstString(asRecord(item).uid, asRecord(item).locationUid, item))
    .filter(Boolean);
}

export function podiumUserBelongsToAllowedLocation(user: JsonRecord, locationUid: string): boolean {
  const locations = podiumUserLocationUids(user);
  if (locations.some((uid) => isBlockedPodiumLocation(uid))) {
    const allowed = locations.filter((uid) => !isBlockedPodiumLocation(uid));
    if (allowed.length === 0) return false;
  }
  if (!locationUid || locations.length === 0) return true;
  return locations.includes(locationUid);
}

export function mapPodiumCompanyDirectoryUser(user: JsonRecord): PodiumCompanyDirectoryUser | null {
  if (user.archived === true) return null;
  const email = firstString(user.email).trim();
  if (!email) return null;
  const name = [firstString(user.firstName), firstString(user.lastName)].filter(Boolean).join(' ').trim();
  return {
    uid: firstString(user.uid, user.id),
    email,
    name: name || email,
  };
}

export async function listPodiumCompanyDirectoryUsers(): Promise<{
  ok: boolean;
  users: PodiumCompanyDirectoryUser[];
  error: string | null;
}> {
  if (!isPodiumConnected()) {
    return { ok: false, users: [], error: 'Podium is not connected.' };
  }
  if (isCurrentPodiumLocationBlocked()) {
    return { ok: false, users: [], error: BLOCKED_PODIUM_RECONNECT_ERROR };
  }
  try {
    const locationUid = await resolvePodiumLocationUid();
    if (isBlockedPodiumLocation(locationUid)) {
      return { ok: false, users: [], error: BLOCKED_PODIUM_RECONNECT_ERROR };
    }
    const allowedLocationUid =
      locationUid === PREFERRED_PODIUM_LOCATION_UID ? locationUid : PREFERRED_PODIUM_LOCATION_UID;
    const rows = await paginatePodium('/users?limit=100&includeAgents=false', 10);
    const users: PodiumCompanyDirectoryUser[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!podiumUserBelongsToAllowedLocation(row, allowedLocationUid)) continue;
      const mapped = mapPodiumCompanyDirectoryUser(row);
      if (!mapped) continue;
      const key = mapped.email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      users.push(mapped);
    }
    return { ok: true, users, error: null };
  } catch (err) {
    return {
      ok: false,
      users: [],
      error: err instanceof Error ? err.message : 'Unable to list Podium users.',
    };
  }
}

export async function switchPodiumLocation(
  req: Request,
  locationUid: string
): Promise<{
  ok: boolean;
  locationUid: string;
  locationName: string;
  webhookStatus: string;
  webhookError: string | null;
  syncStarted: boolean;
}> {
  const uid = locationUid.trim();
  if (!uid) {
    throw new Error('locationUid is required.');
  }
  if (isBlockedPodiumLocation(uid)) {
    throw new Error(BLOCKED_PODIUM_LOCATION_REJECT_ERROR);
  }
  if (!isPodiumConnected()) {
    throw new Error('Connect Podium before switching locations.');
  }
  const locations = await fetchPodiumLocations(true);
  const match =
    locations.find((location) => location.uid === uid && !location.archived) ||
    locations.find((location) => location.uid === uid);
  if (!match) {
    throw new Error('That Podium location is not available on this account.');
  }
  if (isBlockedPodiumLocation(match)) {
    throw new Error(BLOCKED_PODIUM_LOCATION_REJECT_ERROR);
  }
  savePodiumConnection({ locationUid: uid });
  const webhook = await registerPodiumWebhook(req);
  startPodiumContactSync();
  return {
    ok: true,
    locationUid: uid,
    locationName: match.name,
    webhookStatus: getPodiumConnection()?.webhookStatus || (webhook.ok ? 'registered' : 'error'),
    webhookError: webhook.ok ? null : webhook.error || getPodiumConnection()?.webhookError || null,
    syncStarted: true,
  };
}

function extractUid(payload: JsonRecord): string {
  const data = asRecord(payload.data);
  return firstString(payload.uid, data.uid, payload.id, data.id);
}

function grantedScopesFromConnection(): string[] {
  const connection = getPodiumConnection();
  const stored = parseScopeList(connection?.scopes);
  return stored.length > 0 ? stored : [...PODIUM_OAUTH_SCOPES];
}

export async function registerPodiumWebhook(req: Request): Promise<{
  ok: boolean;
  eventTypes: string[];
  error?: string;
}> {
  const locationUid = await resolvePodiumLocationUid(true);
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  const secret = getPodiumWebhookSecret();
  const eventTypes = webhookEventsForScopes(grantedScopesFromConnection());
  if (eventTypes.length === 0) {
    const message = 'No webhook event types match the granted Podium scopes.';
    savePodiumConnection({
      webhookStatus: 'error',
      webhookError: message,
    });
    return { ok: false, eventTypes, error: message };
  }
  const body: JsonRecord = {
    eventTypes,
    locationUid,
    url: podiumWebhookUrl(req),
  };
  if (secret) body.secret = secret;

  const existingUid = getPodiumConnection()?.webhookUid;
  if (existingUid) {
    try {
      await podiumApi(`/webhooks/${encodeURIComponent(existingUid)}`, { method: 'DELETE' });
    } catch {
      // Recreate even if the previous webhook is already gone.
    }
  }

  const result = await podiumApi('/webhooks', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!result.ok) {
    const message = podiumApiErrorMessage(result, '/webhooks');
    savePodiumConnection({
      webhookStatus: 'error',
      webhookError: message.slice(0, 300),
    });
    return { ok: false, eventTypes, error: message };
  }
  savePodiumConnection({
    webhookUid: extractUid(result.json),
    webhookStatus: 'registered',
    webhookError: '',
    locationUid,
  });
  return { ok: true, eventTypes };
}

function contactChannelValue(item: unknown): string {
  if (typeof item === 'string' || typeof item === 'number') return String(item).trim();
  const rec = asRecord(item);
  return firstString(rec.identifier, rec.email, rec.address, rec.phoneNumber, rec.phone, rec.value);
}

function addressFromUnknown(value: unknown): string {
  return formatPodiumAddress(value);
}

export type { PodiumContactProperty };

function attributeValue(source: JsonRecord, labels: string[]): string {
  const wanted = new Set(labels.map((label) => label.toLowerCase()));
  for (const item of asArray(source.attributes).map(asRecord)) {
    const label = firstString(item.label, item.name).toLowerCase();
    if (!wanted.has(label)) continue;
    const value = item.value;
    if (typeof value === 'string' && value.trim()) return value.trim();
    const nested = addressFromUnknown(value);
    if (nested) return nested;
  }
  return '';
}

export function contactFromUnknown(value: unknown): {
  uid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  properties: PodiumContactProperty[];
} {
  const contact = asRecord(value);
  const after = asRecord(contact.after);
  const before = asRecord(contact.before);
  const nested = asRecord(contact.contact);
  const source =
    Object.keys(after).length > 0
      ? after
      : Object.keys(nested).length > 0
        ? nested
        : Object.keys(before).length > 0
          ? before
          : contact;
  const phones = [...asArray(source.phoneNumbers), ...asArray(source.phones)]
    .map(contactChannelValue)
    .filter(Boolean);
  const emails = [...asArray(source.emails), ...asArray(source.emailAddresses)]
    .map(contactChannelValue)
    .filter(Boolean);
  const channels = asArray(source.channels).map(asRecord);
  for (const channel of channels) {
    const type = String(channel.type || '').toLowerCase();
    const identifier = contactChannelValue(channel);
    if (!identifier) continue;
    if ((type === 'phone' || type === 'sms' || type === 'text') && !phones.includes(identifier)) {
      phones.push(identifier);
    }
    if ((type === 'email' || identifier.includes('@')) && !emails.includes(identifier)) {
      emails.push(identifier);
    }
  }
  const looksLikeConversation = Boolean(contact.contactName || contact.channel || contact.locationUid) &&
    !source.phoneNumbers &&
    !source.emails &&
    source !== contact;
  const uid = firstString(
    source.uid,
    contact.contactUid,
    nested.uid,
    looksLikeConversation ? '' : contact.uid
  );
  const properties = propertiesFromContactRecord(contact);
  const fallbackAddress =
    addressFromUnknown(source.address) ||
    addressFromUnknown(contact.address) ||
    firstString(source.streetAddress, contact.streetAddress) ||
    attributeValue(source, ['address', 'street address', 'service address', 'property address']);
  return {
    uid,
    name: firstString(
      source.name,
      source.displayName,
      source.fullName,
      [firstString(source.firstName, source.first_name), firstString(source.lastName, source.last_name)]
        .filter(Boolean)
        .join(' '),
      contact.contactName,
      contact.name,
      contact.displayName
    ),
    phone: phones[0] || firstString(source.phoneNumber, source.phone, contact.phoneNumber, contact.phone),
    email:
      emails[0] ||
      firstString(source.email, contact.email) ||
      attributeValue(source, ['email', 'e-mail', 'email address']),
    properties,
    address: addressFromProperties(properties, fallbackAddress),
  };
}

function contactFromConversation(conversation: JsonRecord): {
  uid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  properties: PodiumContactProperty[];
  conversationUid: string;
} {
  const nested = asRecord(conversation.contact);
  const mapped = Object.keys(nested).length > 0 ? contactFromUnknown(nested) : contactFromUnknown({});
  const channel = asRecord(conversation.channel);
  const channelType = String(channel.type || '').toLowerCase();
  const channelId = firstString(channel.identifier);
  const properties = mergeContactProperties(mapped.properties, propertiesFromContactRecord(conversation));
  return {
    uid: mapped.uid || firstString(conversation.contactUid, nested.uid),
    name: mapped.name || firstString(conversation.contactName, conversation.name),
    phone:
      mapped.phone ||
      (channelType === 'phone' || channelType === 'sms' || channelType === 'text' || channelId.startsWith('+')
        ? channelId
        : ''),
    email:
      mapped.email ||
      (channelType === 'email' || channelType === 'fallback_email' || channelId.includes('@') ? channelId : ''),
    properties,
    address: addressFromProperties(properties, mapped.address),
    conversationUid: firstString(conversation.uid),
  };
}

type MappedPodiumContact = {
  uid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  properties: PodiumContactProperty[];
};

async function lookupMappedContact(identifier: string): Promise<MappedPodiumContact | null> {
  const result = await podiumApi(`/contacts/${encodeURIComponent(identifier)}`);
  if (!result.ok) return null;
  const payload = asRecord(result.json.data);
  const mapped = contactFromUnknown(Object.keys(payload).length > 0 ? payload : result.json);
  if (mapped.uid || mapped.phone || mapped.email || mapped.address || mapped.name || mapped.properties.length > 0) {
    return mapped;
  }
  return null;
}

const FSM_LIST_MAX_PAGES = 50;

function fsmListPath(
  resource: 'properties' | 'accounts',
  locationUid: string,
  filters: Record<string, string> = {}
): string {
  const params = new URLSearchParams({
    limit: '100',
    archived: 'false',
    locationUid,
    ...filters,
  });
  return `/fsm/${resource}?${params.toString()}`;
}

async function fetchFsmAccountRows(
  locationUid: string,
  filters: Record<string, string> = {}
): Promise<JsonRecord[]> {
  try {
    return await paginatePodium(fsmListPath('accounts', locationUid, { type: 'customer', ...filters }), FSM_LIST_MAX_PAGES);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('Podium account lookup skipped:', message);
    return [];
  }
}

async function fetchFsmPropertiesForContact(
  contactUid: string,
  input: { phone?: string; email?: string } = {}
): Promise<PodiumContactProperty[]> {
  const uid = contactUid.trim();
  if (!uid || !isPodiumConnected()) return [];
  try {
    const locationUid = await resolvePodiumLocationUid();
    if (isBlockedPodiumLocation(locationUid) || isCurrentPodiumLocationBlocked()) return [];
    const collected: PodiumContactProperty[] = [];
    try {
      const linkedRows = await paginatePodium(
        fsmListPath('properties', locationUid, { contactUid: uid }),
        10
      );
      collected.push(...propertiesFromUnknown(linkedRows));
    } catch (err) {
      console.warn(
        'Podium contact property lookup skipped:',
        err instanceof Error ? err.message : err
      );
    }

    const accountFilters: Array<{ filters: Record<string, string>; requireContactUid: boolean }> = [
      { filters: { contactUid: uid }, requireContactUid: false },
    ];
    const phone = normalizePhoneForPodium(input.phone || '');
    const email = String(input.email || '').trim().toLowerCase();
    if (phone) accountFilters.push({ filters: { phone }, requireContactUid: true });
    if (email) accountFilters.push({ filters: { email }, requireContactUid: true });

    const seenAccounts = new Set<string>();
    for (const { filters, requireContactUid } of accountFilters) {
      const accounts = await fetchFsmAccountRows(locationUid, filters);
      for (const account of accounts) {
        const accountUid = firstString(account.uid, account.id);
        if (!accountUid || seenAccounts.has(accountUid)) continue;
        const accountContacts = asArray(account.contacts)
          .map((item) => firstString(asRecord(item).contactUid, asRecord(item).uid, item))
          .filter(Boolean);
        if (requireContactUid && !accountContacts.includes(uid)) continue;
        if (accountContacts.length > 0 && !accountContacts.includes(uid)) continue;
        seenAccounts.add(accountUid);
        try {
          const accountRows = await paginatePodium(
            fsmListPath('properties', locationUid, { accountUid }),
            10
          );
          collected.push(...propertiesFromUnknown(accountRows));
        } catch (err) {
          console.warn(
            'Podium account property lookup skipped:',
            err instanceof Error ? err.message : err
          );
        }
      }
    }
    return mergeContactProperties(collected);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('Podium property lookup skipped:', message);
    return [];
  }
}

async function fetchFsmPropertiesByContactUid(): Promise<Map<string, PodiumContactProperty[]>> {
  try {
    const locationUid = await resolvePodiumLocationUid();
    if (isBlockedPodiumLocation(locationUid) || isCurrentPodiumLocationBlocked()) {
      return new Map();
    }
    const rows = await paginatePodium(fsmListPath('properties', locationUid), FSM_LIST_MAX_PAGES);
    const accounts = await fetchFsmAccountRows(locationUid);
    return indexPropertiesByContactUid(rows, accounts);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('Podium property list skipped:', message);
    return new Map();
  }
}

function withContactProperties<T extends MappedPodiumContact>(
  contact: T,
  extra: PodiumContactProperty[] = []
): T {
  const properties = mergeContactProperties(contact.properties, extra);
  return {
    ...contact,
    properties,
    address: addressFromProperties(properties, properties.length > 1 ? '' : contact.address),
  };
}

async function attachFsmProperties(
  contact: MappedPodiumContact,
  input: { phone?: string; email?: string } = {}
): Promise<MappedPodiumContact> {
  if (!contact.uid) return contact;
  const fsmProperties = await fetchFsmPropertiesForContact(contact.uid, {
    phone: contact.phone || input.phone,
    email: contact.email || input.email,
  });
  return withContactProperties(contact, fsmProperties);
}

function contactLookupIdentifiers(input: {
  contactUid?: string;
  phone?: string;
  email?: string;
  conversationUid?: string;
}): string[] {
  const phone = String(input.phone || '').trim();
  const normalizedPhone = normalizePhoneForPodium(phone);
  return [input.contactUid, input.conversationUid, normalizedPhone, phone, input.email]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index);
}

async function fetchPodiumContactDetails(input: {
  contactUid?: string;
  phone?: string;
  email?: string;
  conversationUid?: string;
}): Promise<MappedPodiumContact | null> {
  const contactUid = String(input.contactUid || '').trim();
  const identifiers = contactLookupIdentifiers(input);
  for (const identifier of identifiers) {
    try {
      const mapped = await lookupMappedContact(identifier);
      if (!mapped) continue;
      if (contactUid && mapped.uid && mapped.uid !== contactUid) continue;
      return attachFsmProperties(
        { ...mapped, uid: mapped.uid || contactUid },
        { phone: input.phone, email: input.email }
      );
    } catch (err) {
      console.warn('Podium contact lookup skipped:', err instanceof Error ? err.message : err);
    }
  }
  if (!contactUid) return null;
  const properties = await fetchFsmPropertiesForContact(contactUid, {
    phone: input.phone,
    email: input.email,
  });
  if (properties.length === 0) return null;
  return {
    uid: contactUid,
    name: '',
    phone: String(input.phone || '').trim(),
    email: String(input.email || '').trim(),
    properties,
    address: addressFromProperties(properties),
  };
}

export async function hydrateStoredLeadFromPodium(leadId: string): Promise<boolean> {
  const sales = getDoc('salesLeads', leadId);
  const plumbing = sales ? null : getDoc('plumbingLeads', leadId);
  const collection = sales ? 'salesLeads' : plumbing ? 'plumbingLeads' : null;
  const data = sales || plumbing;
  if (!collection || !data) return false;
  const missingEmail = !String(data.customerEmail || data.email || '').trim();
  const missingAddress = !String(data.address || data.customerAddress || '').trim();
  const missingPhone = !String(data.customerPhone || data.phone || '').trim();
  const storedProperties = parseStoredProperties(data.podiumProperties);
  const missingProperties = Boolean(String(data.podiumContactUid || '').trim()) && storedProperties.length === 0;
  if (!missingEmail && !missingAddress && !missingPhone && !missingProperties) return false;
  if (!getPodiumConnection()?.refreshToken && !getPodiumConnection()?.accessToken) return false;

  const details = await fetchPodiumContactDetails({
    contactUid: String(data.podiumContactUid || ''),
    phone: String(data.customerPhone || data.phone || ''),
    email: String(data.customerEmail || data.email || ''),
    conversationUid: String(data.podiumConversationUid || ''),
  });
  if (!details) return false;

  const updates: JsonRecord = {};
  if (details.uid) updates.podiumContactUid = clampStr(details.uid, 80);
  if (shouldOverwriteCustomerName(String(data.customerName || ''), details.name)) {
    updates.customerName = clampStr(details.name, VALIDATION_LIMITS.nameMax);
  }
  if (details.phone && missingPhone) {
    updates.customerPhone = clampPhone(details.phone, VALIDATION_LIMITS.phoneMax);
  }
  if (details.email && missingEmail) {
    updates.customerEmail = clampStr(details.email, VALIDATION_LIMITS.emailMax);
  }
  if (details.properties.length > 0) {
    updates.podiumProperties = details.properties;
  }
  if (details.address && (missingAddress || details.properties.length === 1)) {
    updates.address = clampStr(details.address, VALIDATION_LIMITS.addressMax);
  }
  if (Object.keys(updates).length === 0) return false;
  if (collection === 'salesLeads' && isPodiumLeadIntakePaused()) return false;
  patchDoc(collection, leadId, updates);
  return true;
}

function normalizePersonName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function customerHitCompleteness(hit: CustomerSearchHit): number {
  return (
    (hit.customerEmail ? 4 : 0) +
    (hit.customerAddress ? 4 : 0) +
    (hit.customerPhone ? 2 : 0) +
    (hit.podiumContactUid ? 1 : 0)
  );
}

function hitsConflict(left: CustomerSearchHit, right: CustomerSearchHit): boolean {
  if (left.customerPhone && right.customerPhone && !phonesMatch(left.customerPhone, right.customerPhone)) {
    return true;
  }
  if (
    left.customerEmail &&
    right.customerEmail &&
    normalizeEmail(left.customerEmail) !== normalizeEmail(right.customerEmail)
  ) {
    return true;
  }
  return false;
}

function canMergeCustomerHits(left: CustomerSearchHit, right: CustomerSearchHit): boolean {
  if (left.podiumContactUid && right.podiumContactUid && left.podiumContactUid === right.podiumContactUid) {
    return true;
  }
  if (left.podiumContactUid && right.podiumContactUid && left.podiumContactUid !== right.podiumContactUid) {
    return false;
  }
  if (left.customerPhone && right.customerPhone && phonesMatch(left.customerPhone, right.customerPhone)) {
    return true;
  }
  if (
    left.customerEmail &&
    right.customerEmail &&
    normalizeEmail(left.customerEmail) === normalizeEmail(right.customerEmail)
  ) {
    return true;
  }
  const leftName = normalizePersonName(left.customerName);
  const rightName = normalizePersonName(right.customerName);
  if (!leftName || leftName !== rightName || leftName === 'podium lead') return false;
  return !hitsConflict(left, right);
}

export function mergeCustomerSearchHits(hits: CustomerSearchHit[]): CustomerSearchHit[] {
  const parent = hits.map((_, index) => index);
  const find = (index: number): number => {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  };
  const union = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent[b] = a;
  };
  for (let i = 0; i < hits.length; i += 1) {
    for (let j = i + 1; j < hits.length; j += 1) {
      if (canMergeCustomerHits(hits[i], hits[j])) union(i, j);
    }
  }
  const groups = new Map<number, CustomerSearchHit[]>();
  hits.forEach((hit, index) => {
    const root = find(index);
    const group = groups.get(root) || [];
    group.push(hit);
    groups.set(root, group);
  });
  return Array.from(groups.values()).map((group) => {
    const ranked = [...group].sort((a, b) => customerHitCompleteness(b) - customerHitCompleteness(a));
    const primary = ranked[0];
    const firstFilled = (...values: string[]) => values.map((value) => value.trim()).find(Boolean) || '';
    const podiumContactUid = firstFilled(...ranked.map((item) => item.podiumContactUid));
    const recencyMs = Math.max(
      0,
      ...group.map((item) => Number((item as CustomerSearchHit & { recencyMs?: number }).recencyMs) || 0)
    );
    return {
      ...primary,
      customerName: firstFilled(...ranked.map((item) => item.customerName)),
      customerPhone: firstFilled(...ranked.map((item) => item.customerPhone)),
      customerEmail: firstFilled(...ranked.map((item) => item.customerEmail)),
      customerAddress: firstFilled(...ranked.map((item) => item.customerAddress)),
      podiumContactUid,
      podiumUrl: firstFilled(...ranked.map((item) => item.podiumUrl)) || podiumContactUrl(podiumContactUid),
      properties: mergeContactProperties(...ranked.map((item) => item.properties || [])),
      ...(recencyMs ? { recencyMs } : {}),
    } as CustomerSearchHit;
  });
}

function leadRowToHit(id: string, data: JsonRecord, source: string): CustomerSearchHit | null {
  const customerName = clampStr(firstString(data.customerName, data.name), VALIDATION_LIMITS.nameMax);
  if (!customerName) return null;
  const podiumContactUid = clampStr(firstString(data.podiumContactUid, data.contactUid), 80);
  return {
    id,
    customerName,
    customerPhone: clampPhone(firstString(data.customerPhone, data.phone), VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(firstString(data.customerEmail, data.email), VALIDATION_LIMITS.emailMax),
    customerAddress: clampStr(
      firstString(data.address, data.customerAddress, data.streetAddress),
      VALIDATION_LIMITS.addressMax
    ),
    podiumContactUid,
    podiumUrl: podiumContactUrl(podiumContactUid),
    properties: parseStoredProperties(data.podiumProperties),
    source,
  };
}

function mappedContactToHit(
  mapped: MappedPodiumContact,
  leadId: string,
  source: string
): CustomerSearchHit | null {
  const customerName = clampStr(mapped.name, VALIDATION_LIMITS.nameMax);
  if (!customerName && !mapped.phone && !mapped.email && !mapped.uid) return null;
  return {
    id: leadId,
    customerName: customerName || mapped.phone || mapped.email || 'Podium contact',
    customerPhone: clampPhone(mapped.phone, VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(mapped.email, VALIDATION_LIMITS.emailMax),
    customerAddress: clampStr(mapped.address, VALIDATION_LIMITS.addressMax),
    podiumContactUid: clampStr(mapped.uid, 80),
    podiumUrl: podiumContactUrl(mapped.uid),
    properties: mapped.properties,
    source,
  };
}

function salesLeadHitsNewestFirst(): Array<CustomerSearchHit & { recencyMs: number }> {
  const hits: Array<CustomerSearchHit & { recencyMs: number }> = [];
  for (const row of listDocs('salesLeads')) {
    if (!isSearchablePodiumCustomer(row.data)) continue;
    const hit = leadRowToHit(row.id, row.data, 'Podium / Sales');
    if (!hit) continue;
    hits.push({ ...hit, recencyMs: localLeadRecencyMs(row.data) });
  }
  return hits.sort((left, right) => {
    if (right.recencyMs !== left.recencyMs) return right.recencyMs - left.recencyMs;
    return left.customerName.localeCompare(right.customerName);
  });
}

function localSalesLeadHits(query: string): CustomerSearchHit[] {
  const q = query.trim().toLowerCase();
  const hits = salesLeadHitsNewestFirst().filter((hit) => {
    if (!q) return true;
    const haystack = [hit.customerName, hit.customerPhone, hit.customerEmail, hit.customerAddress, hit.podiumContactUid]
      .join(' ');
    const digits = normalizePhone(q);
    const phoneHit = Boolean(digits && normalizePhone(hit.customerPhone).includes(digits));
    return contactTextMatchesQuery(haystack, q) || phoneHit;
  });
  return hits.slice(0, PODIUM_CONTACT_SYNC_LIMIT);
}

function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function looksLikePhone(value: string): boolean {
  const cleaned = sanitizePhoneDisplay(value);
  const digits = normalizePhone(cleaned);
  return digits.length >= 7 && digits.length <= 15 && /^[\d\s()+.\-]+$/.test(cleaned);
}

async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const run = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index]);
    }
  };
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, () => run());
  await Promise.all(runners);
  return results;
}

export function podiumQueryLooksLikeIdentifier(query: string): boolean {
  const q = query.trim();
  return looksLikeEmail(q) || looksLikePhone(q);
}

export async function lookupPodiumContactByIdentifier(query: string): Promise<JsonRecord | null> {
  const q = query.trim();
  if (!q || !podiumQueryLooksLikeIdentifier(q) || !isPodiumConnected()) return null;
  const identifier = looksLikePhone(q) && !q.startsWith('+') ? `+1${normalizePhone(q)}` : q;
  try {
    const result = await podiumApi(`/contacts/${encodeURIComponent(identifier)}`);
    if (result.ok) {
      const payload = asRecord(result.json.data);
      const contact = Object.keys(payload).length > 0 ? payload : result.json;
      if (firstString(contact.uid, contact.name, contact.email, contact.phoneNumber, contact.phone)) {
        return contact;
      }
    } else {
      console.warn(
        `Podium identifier lookup unsupported or empty for ${identifier}: ${podiumApiErrorMessage(result, '/contacts/{identifier}')}`
      );
    }
  } catch (err) {
    console.warn('Podium identifier lookup skipped:', err instanceof Error ? err.message : err);
  }
  return null;
}

async function searchPodiumContactsLive(query: string): Promise<JsonRecord[]> {
  const contact = await lookupPodiumContactByIdentifier(query);
  return contact ? [contact] : [];
}

async function hydrateMappedContacts(contacts: MappedPodiumContact[]): Promise<MappedPodiumContact[]> {
  const targets = contacts
    .filter(
      (contact) =>
        contact.uid &&
        (!contact.email || !contact.address || !contact.phone || contact.properties.length === 0)
    )
    .slice(0, LIVE_SEARCH_HYDRATE_LIMIT);
  if (targets.length === 0) return contacts;
  const hydrated = await mapPool(targets, LIVE_SEARCH_HYDRATE_CONCURRENCY, async (contact) => {
    const details = await fetchPodiumContactDetails({
      contactUid: contact.uid,
      phone: contact.phone,
      email: contact.email,
    });
    if (!details) return contact;
    return withContactProperties(
      {
        uid: details.uid || contact.uid,
        name: details.name || contact.name,
        phone: details.phone || contact.phone,
        email: details.email || contact.email,
        address: details.address || contact.address,
        properties: mergeContactProperties(contact.properties, details.properties),
      },
      details.properties
    );
  });
  const byUid = new Map(hydrated.map((item) => [item.uid, item]));
  return contacts.map((contact) => byUid.get(contact.uid) || contact);
}

export async function searchLocalAndPodiumContacts(query: string): Promise<{
  customers: CustomerSearchHit[];
  localCount: number;
  podiumCount: number;
  podiumQueried: boolean;
  podiumError: string | null;
}> {
  const q = query.trim();
  const localHits = mergeCustomerSearchHits(localSalesLeadHits(q));
  if (q.length < 2 || !isPodiumConnected()) {
    return {
      customers: localHits.slice(0, PODIUM_CONTACT_SYNC_LIMIT).map((hit) => {
        const { recencyMs: _recencyMs, ...rest } = hit as CustomerSearchHit & { recencyMs?: number };
        return rest;
      }),
      localCount: localHits.length,
      podiumCount: 0,
      podiumQueried: false,
      podiumError: null,
    };
  }

  let podiumError: string | null = null;
  let liveContacts: JsonRecord[] = [];
  try {
    liveContacts = await searchPodiumContactsLive(q);
  } catch (err) {
    podiumError = err instanceof Error ? err.message : 'Podium contact search failed.';
    console.warn('Live Podium contact search failed:', podiumError);
  }

  let mapped = liveContacts
    .map((contact) => contactFromUnknown(contact))
    .filter((contact) => contact.uid || contact.name || contact.phone || contact.email);
  mapped = await hydrateMappedContacts(mapped);

  const podiumHits: CustomerSearchHit[] = [];
  for (const contact of mapped) {
    if (!contact.uid && !contact.phone && !contact.email && !contact.name) continue;
    rememberCurrentPodiumContactUid(contact.uid);
    const upserted = upsertLeadFromPodium({
      contactUid: contact.uid,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      address: contact.address,
      properties: contact.properties,
      note: 'Discovered via live Podium contact search.',
      podiumRecencyMs: mergePodiumRecencyMs(podiumIdTimestampMs(contact.uid)),
    });
    const hit = mappedContactToHit(contact, upserted.leadId || contact.uid, 'Podium live');
    if (hit) podiumHits.push(hit);
  }

  const customers = mergeCustomerSearchHits([...localHits, ...podiumHits, ...localSalesLeadHits(q)])
    .sort((a, b) => {
      const recency =
        Number((b as CustomerSearchHit & { recencyMs?: number }).recencyMs || 0) -
        Number((a as CustomerSearchHit & { recencyMs?: number }).recencyMs || 0);
      if (recency !== 0) return recency;
      return a.customerName.localeCompare(b.customerName);
    })
    .slice(0, PODIUM_CONTACT_SYNC_LIMIT)
    .map((hit) => {
      const { recencyMs: _recencyMs, ...rest } = hit as CustomerSearchHit & { recencyMs?: number };
      return rest;
    });

  return {
    customers,
    localCount: localHits.length,
    podiumCount: podiumHits.length,
    podiumQueried: true,
    podiumError,
  };
}

function contactLookupHints(contactUid: string): {
  phone: string;
  email: string;
  conversationUid: string;
} {
  const lead = listDocs('salesLeads').find((row) => String(row.data.podiumContactUid || '') === contactUid);
  const estimate = listEstimates().find((row) => String(row.data.podiumContactUid || '') === contactUid);
  return {
    phone: firstString(lead?.data.customerPhone, lead?.data.phone, estimate?.data.customerPhone),
    email: firstString(lead?.data.customerEmail, lead?.data.email, estimate?.data.customerEmail),
    conversationUid: firstString(lead?.data.podiumConversationUid, estimate?.data.podiumConversationUid),
  };
}

export async function hydratePodiumContactByUid(
  uid: string,
  hints: { phone?: string; email?: string; conversationUid?: string } = {}
): Promise<CustomerSearchHit | null> {
  const contactUid = uid.trim();
  if (!contactUid) return null;
  if (shouldSkipDeletedPodiumUpsert(contactUid)) return null;
  if (!isPodiumConnected()) {
    const existing = listDocs('salesLeads').find(
      (row) => String(row.data.podiumContactUid || '') === contactUid
    );
    if (!existing || !isSearchablePodiumCustomer(existing.data)) return null;
    const hit = leadRowToHit(existing.id, existing.data, 'Podium / Sales');
    return hit ? mergeCustomerSearchHits([hit, ...localSalesLeadHits(hit.customerName)])[0] || hit : null;
  }
  const storedHints = contactLookupHints(contactUid);
  const details = await fetchPodiumContactDetails({
    contactUid,
    phone: firstString(hints.phone, storedHints.phone),
    email: firstString(hints.email, storedHints.email),
    conversationUid: firstString(hints.conversationUid, storedHints.conversationUid),
  });
  if (!details) {
    const existing = listDocs('salesLeads').find(
      (row) => String(row.data.podiumContactUid || '') === contactUid
    );
    if (!existing || !isSearchablePodiumCustomer(existing.data)) return null;
    const hit = leadRowToHit(existing.id, existing.data, 'Podium / Sales');
    return hit ? mergeCustomerSearchHits([hit, ...localSalesLeadHits(hit.customerName)])[0] || hit : null;
  }
  rememberCurrentPodiumContactUid(details.uid || contactUid);
  const upserted = upsertLeadFromPodium({
    contactUid: details.uid || contactUid,
    name: details.name,
    phone: details.phone,
    email: details.email,
    address: details.address,
    properties: details.properties,
    note: 'Hydrated from Podium contact details.',
  });
  const stored = upserted.leadId ? getDoc(upserted.collection, upserted.leadId) : null;
  const hit = stored
    ? leadRowToHit(upserted.leadId, stored, 'Podium live')
    : mappedContactToHit(details, upserted.leadId || details.uid || contactUid, 'Podium live');
  if (!hit) return null;
  return mergeCustomerSearchHits([hit, ...localSalesLeadHits(hit.customerName)])[0] || hit;
}

function eventPodiumRecencyMs(payload: JsonRecord, contactUid: string): number {
  const data = asRecord(payload.data);
  return mergePodiumRecencyMs(
    podiumRecordRecencyMs(data),
    podiumRecordRecencyMs(asRecord(data.contact)),
    podiumRecordRecencyMs(asRecord(data.conversation)),
    podiumRecordRecencyMs(asRecord(data.after)),
    podiumRecordRecencyMs(payload),
    podiumIdTimestampMs(contactUid)
  );
}

function contactUidFromDeletedEvent(payload: JsonRecord): string {
  const data = asRecord(payload.data);
  const before = asRecord(data.before);
  const after = asRecord(data.after);
  return firstString(before.uid, data.uid, after.uid, payload.uid);
}

function extractLeadFromEvent(eventType: string, payload: JsonRecord): {
  contactUid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  properties: PodiumContactProperty[];
  note: string;
  conversationUid: string;
  podiumRecencyMs: number;
} {
  const data = asRecord(payload.data);
  const metadata = asRecord(payload.metadata);
  const resolvedType =
    eventType ||
    firstString(metadata.eventType, metadata.event_type, payload.eventType, payload.event_type);

  if (resolvedType.startsWith('contact.')) {
    const contact = contactFromUnknown(data);
    return {
      contactUid: contact.uid,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      address: contact.address,
      properties: contact.properties,
      note: `Podium ${resolvedType}${contact.name ? ` for ${contact.name}` : ''}.`,
      conversationUid: firstString(asRecord(asArray(asRecord(data.after).conversations)[0]).uid),
      podiumRecencyMs: eventPodiumRecencyMs(payload, contact.uid),
    };
  }

  const contact = contactFromUnknown(data.contact || data);
  const conversation = asRecord(data.conversation);
  const channel = asRecord(conversation.channel || data.channel);
  const channelType = String(channel.type || '').toLowerCase();
  const channelId = firstString(channel.identifier);
  const phone =
    contact.phone ||
    (channelType === 'phone' || channelType === 'sms' || channelId.startsWith('+') ? channelId : '');
  const email = contact.email || (channelType === 'email' || channelId.includes('@') ? channelId : '');
  const body = firstString(data.body, data.transcript, data.voicemailTranscript, data.summary);
  const direction =
    resolvedType === 'message.sent'
      ? 'Outbound message'
      : resolvedType === 'message.received'
        ? 'Inbound message'
        : resolvedType.startsWith('call.')
          ? resolvedType.replace('.', ' ')
          : resolvedType || 'Podium event';
  const noteParts = [
    `Podium ${direction}`,
    body ? `: ${body}` : '',
    phone ? ` (${phone})` : email ? ` (${email})` : '',
  ];
  const contactUid = contact.uid || firstString(data.contactUid);
  return {
    contactUid,
    name: contact.name || firstString(data.contactName, data.customerName),
    phone,
    email,
    address: contact.address,
    properties: contact.properties,
    note: noteParts.join('').trim(),
    conversationUid: firstString(conversation.uid, data.conversationUid),
    podiumRecencyMs: eventPodiumRecencyMs(payload, contactUid),
  };
}

function appendNote(existing: string, addition: string): string {
  const nextLine = addition.trim();
  if (!nextLine) return existing;
  if (existing.includes(nextLine)) return existing;
  const stamped = `[${new Date().toISOString()}] ${nextLine}`;
  const combined = existing.trim() ? `${existing.trim()}\n${stamped}` : stamped;
  return combined.slice(-VALIDATION_LIMITS.leadNotesMax);
}

function phonesMatch(a: string, b: string): boolean {
  const left = normalizePhone(a);
  const right = normalizePhone(b);
  if (!left || !right) return false;
  return left === right || left.endsWith(right) || right.endsWith(left);
}

interface MatchedLead {
  collection: 'salesLeads' | 'plumbingLeads';
  id: string;
  data: JsonRecord;
}

function findExistingLead(input: {
  contactUid: string;
  phone: string;
  email: string;
}): MatchedLead | null {
  const sales = listDocs('salesLeads');
  const plumbing = listDocs('plumbingLeads');
  const email = normalizeEmail(input.email);

  const matchIn = (
    rows: Array<{ id: string; data: JsonRecord }>,
    collection: MatchedLead['collection']
  ): MatchedLead | null => {
    if (input.contactUid) {
      const byUid = rows.find((row) => String(row.data.podiumContactUid || '') === input.contactUid);
      if (byUid) return { collection, id: byUid.id, data: byUid.data };
    }
    const uidCompatible = (row: { data: JsonRecord }) => {
      const existingUid = String(row.data.podiumContactUid || '').trim();
      if (!input.contactUid || !existingUid) return true;
      return existingUid === input.contactUid;
    };
    if (input.phone) {
      const byPhone = rows.find(
        (row) => uidCompatible(row) && phonesMatch(String(row.data.customerPhone || ''), input.phone)
      );
      if (byPhone) return { collection, id: byPhone.id, data: byPhone.data };
    }
    if (email) {
      const byEmail = rows.find(
        (row) => uidCompatible(row) && normalizeEmail(String(row.data.customerEmail || '')) === email
      );
      if (byEmail) return { collection, id: byEmail.id, data: byEmail.data };
    }
    return null;
  };

  return matchIn(sales, 'salesLeads') || matchIn(plumbing, 'plumbingLeads');
}

const PLACEHOLDER_CUSTOMER_NAMES = new Set(['podium lead', 'podium contact', 'unknown']);

export function isPlaceholderCustomerName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return !normalized || PLACEHOLDER_CUSTOMER_NAMES.has(normalized);
}

export function shouldOverwriteCustomerName(existingName: string, incomingName: string): boolean {
  const incoming = incomingName.trim();
  if (!incoming || isPlaceholderCustomerName(incoming)) return false;
  return true;
}

export function repairPlaceholderPodiumLeadNames(): number {
  let repaired = 0;
  const collections: Array<'salesLeads' | 'plumbingLeads'> = isPodiumLeadIntakePaused()
    ? ['plumbingLeads']
    : ['salesLeads', 'plumbingLeads'];
  for (const collection of collections) {
    for (const row of listDocs(collection)) {
      const currentName = String(row.data.customerName || '').trim();
      if (currentName !== 'Podium Lead') continue;
      const notes = String(row.data.notes || '');
      const match = notes.match(/contact\.updated for ([^\n]+)/i);
      if (!match) continue;
      const recovered = match[1].replace(/\.\s*$/, '').trim();
      if (!recovered || isPlaceholderCustomerName(recovered)) continue;
      patchDoc(collection, row.id, { customerName: clampStr(recovered, VALIDATION_LIMITS.nameMax) });
      repaired += 1;
    }
  }
  return repaired;
}

function ensureSharedWorkspace(): void {
  if (getDoc('workspace', SHARED_WORKSPACE_ID)) return;
  const ts = nowIso();
  putDoc('workspace', SHARED_WORKSPACE_ID, {
    ownerId: SYSTEM_OWNER_ID,
    companyName: 'Monomoy Mechanical',
    hqAddress: '21 Fruean Ave Unit L, South Yarmouth, MA 02664',
    hqLat: 0,
    hqLng: 0,
    hasHq: false,
    seeded: true,
    createdAt: ts,
    updatedAt: ts,
  });
}

function nextStoredPodiumRecencyMs(
  contactUid: string,
  incomingRecencyMs: number | undefined,
  existing?: JsonRecord | null
): number {
  return mergePodiumRecencyMs(
    incomingRecencyMs,
    existing?.podiumRecencyMs,
    existing?.podiumRecencyAt,
    podiumIdTimestampMs(contactUid),
    podiumIdTimestampMs(String(existing?.podiumContactUid || ''))
  );
}

export function upsertLeadFromPodium(input: {
  contactUid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  properties?: PodiumContactProperty[];
  note: string;
  podiumRecencyMs?: number;
}): { leadId: string; collection: 'salesLeads' | 'plumbingLeads'; created: boolean } {
  ensureSharedWorkspace();
  if (isPodiumLeadIntakePaused()) {
    const existingPaused = findExistingLead(input);
    return {
      leadId: existingPaused?.id || '',
      collection: existingPaused?.collection || 'salesLeads',
      created: false,
    };
  }
  if (shouldSkipDeletedPodiumUpsert(input.contactUid)) {
    const existingDeleted = findExistingLead(input);
    return {
      leadId: existingDeleted?.id || '',
      collection: existingDeleted?.collection || 'salesLeads',
      created: false,
    };
  }
  const existing = findExistingLead(input);
  const ts = nowIso();
  const podiumRecencyMs = nextStoredPodiumRecencyMs(input.contactUid, input.podiumRecencyMs, existing?.data);
  if (existing) {
    const existingNotes = String(existing.data.notes || '');
    const nextNotes = appendNote(existingNotes, input.note);
    const updates: JsonRecord = {};
    if (nextNotes !== existingNotes) updates.notes = nextNotes;
    if (String(existing.data.source || '') !== 'Podium') updates.source = 'Podium';
    if (input.contactUid) {
      const existingUid = String(existing.data.podiumContactUid || '').trim();
      if (!existingUid || existingUid === input.contactUid) {
        const nextUid = clampStr(input.contactUid, 80);
        if (nextUid !== existingUid) updates.podiumContactUid = nextUid;
      }
    }
    if (shouldOverwriteCustomerName(String(existing.data.customerName || ''), input.name)) {
      const nextName = clampStr(input.name, VALIDATION_LIMITS.nameMax);
      if (nextName !== String(existing.data.customerName || '')) updates.customerName = nextName;
    }
    if (input.phone && !String(existing.data.customerPhone || '').trim()) {
      updates.customerPhone = clampPhone(input.phone, VALIDATION_LIMITS.phoneMax);
    }
    if (input.email && !String(existing.data.customerEmail || '').trim()) {
      updates.customerEmail = clampStr(input.email, VALIDATION_LIMITS.emailMax);
    }
    const incomingProperties = mergeContactProperties(
      parseStoredProperties(existing.data.podiumProperties),
      input.properties || []
    );
    if ((input.properties || []).length > 0) {
      updates.podiumProperties = incomingProperties;
    }
    const nextAddress =
      incomingProperties.length === 1
        ? incomingProperties[0]?.address || input.address
        : incomingProperties.length > 1
          ? String(existing.data.address || '').trim()
          : input.address;
    if (nextAddress && !String(existing.data.address || '').trim()) {
      updates.address = clampStr(nextAddress, VALIDATION_LIMITS.addressMax);
    } else if (incomingProperties.length === 1 && nextAddress) {
      updates.address = clampStr(nextAddress, VALIDATION_LIMITS.addressMax);
    }
    const existingRecency = mergePodiumRecencyMs(existing.data.podiumRecencyMs, existing.data.podiumRecencyAt);
    if (podiumRecencyMs > existingRecency) updates.podiumRecencyMs = podiumRecencyMs;
    if (existing.collection === 'salesLeads') {
      if (input.note.toLowerCase().includes('inbound message') && existing.data.texted !== true) {
        updates.texted = true;
      }
      if (input.note.toLowerCase().includes('call') && existing.data.called !== true) updates.called = true;
      if (input.note.toLowerCase().includes('voicemail') && existing.data.voicemail !== true) {
        updates.voicemail = true;
      }
    }
    if (Object.keys(updates).length === 0) {
      return { leadId: existing.id, collection: existing.collection, created: false };
    }
    updates.podiumSyncedAt = ts;
    patchDoc(existing.collection, existing.id, updates);
    rememberCurrentPodiumContactUid(input.contactUid);
    return { leadId: existing.id, collection: existing.collection, created: false };
  }

  const id = makeDocId('lead');
  putDoc('salesLeads', id, {
    ownerId: SYSTEM_OWNER_ID,
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: clampStr(input.name, VALIDATION_LIMITS.nameMax) || 'Podium Lead',
    customerPhone: clampPhone(input.phone, VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(input.email, VALIDATION_LIMITS.emailMax),
    address: clampStr(
      addressFromProperties(input.properties || [], input.address),
      VALIDATION_LIMITS.addressMax
    ),
    podiumProperties: input.properties || [],
    createdDate: defaultTodayStr(),
    notes: appendNote('Source: Podium', input.note),
    estimatePageUrl: '',
    estimates: [],
    status: 'open',
    leadTag: 'no_estimate',
    source: 'Podium',
    podiumContactUid: clampStr(input.contactUid, 80),
    podiumRecencyMs,
    podiumSyncedAt: ts,
    createdAt: ts,
    updatedAt: ts,
  });
  rememberCurrentPodiumContactUid(input.contactUid);
  return { leadId: id, collection: 'salesLeads', created: true };
}

function eventDedupeId(payload: JsonRecord, rawBody: string): string {
  const metadata = asRecord(payload.metadata);
  const data = asRecord(payload.data);
  const explicit = firstString(
    metadata.eventUid,
    metadata.event_uid,
    payload.eventUid,
    data.uid && firstString(metadata.eventType, metadata.event_type)
      ? `${firstString(metadata.eventType, metadata.event_type)}:${firstString(data.uid)}:${firstString(data.createdAt, data.updatedAt)}`
      : '',
    data.uid
  );
  if (explicit) return clampStr(explicit, 180);
  return crypto.createHash('sha256').update(rawBody).digest('hex');
}

function verifyPodiumSignature(req: PodiumRequest, rawBody: string): { ok: boolean; error?: string } {
  const secret = getPodiumWebhookSecret();
  if (!secret) return { ok: true };
  const timestamp = String(req.headers['podium-timestamp'] || '').trim();
  const signature = String(req.headers['podium-signature'] || '').trim();
  if (!timestamp || !signature) {
    return { ok: false, error: 'Missing Podium webhook signature headers.' };
  }
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const provided = signature.replace(/^sha256=/i, '').trim();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return { ok: false, error: 'Invalid Podium webhook signature.' };
  }
  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, error: 'Invalid Podium webhook signature.' };
  }
  return { ok: true };
}

function extractDataArray(payload: JsonRecord): JsonRecord[] {
  if (Array.isArray(payload.data)) {
    return payload.data.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object');
  }
  if (Array.isArray(payload)) {
    return (payload as unknown[]).filter(
      (item): item is JsonRecord => Boolean(item) && typeof item === 'object'
    );
  }
  return [];
}

function nextCursor(payload: JsonRecord): string {
  const metadata = asRecord(payload.metadata);
  const pagination = asRecord(payload.pagination);
  const links = asRecord(payload.links);
  const nextLink = firstString(links.next, metadata.next, pagination.next);
  let fromLink = '';
  if (nextLink) {
    try {
      fromLink = new URL(nextLink, podiumApiBase()).searchParams.get('cursor') || '';
    } catch {
      fromLink = '';
    }
  }
  return firstString(
    payload.nextCursor,
    payload.next_cursor,
    metadata.nextCursor,
    metadata.next_cursor,
    metadata.cursor,
    payload.cursor,
    pagination.nextCursor,
    pagination.next_cursor,
    pagination.cursor,
    fromLink
  );
}

interface PaginateOptions {
  delayMs?: number;
  maxItems?: number;
  onPage?: (info: { page: number; pageCount: number; total: number; cursor: string }) => void;
}

async function paginatePodium(
  path: string,
  maxPages = 5,
  options: PaginateOptions = {}
): Promise<JsonRecord[]> {
  const items: JsonRecord[] = [];
  let cursor = '';
  const seenCursors = new Set<string>();
  let previousPageKey = '';
  const maxItems = options.maxItems && options.maxItems > 0 ? options.maxItems : 0;
  for (let page = 0; page < maxPages; page += 1) {
    const url = cursor
      ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`
      : path;
    const result = await podiumApi(url);
    if (!result.ok) {
      throw new Error(podiumApiErrorMessage(result, path));
    }
    const pageItems = extractDataArray(result.json);
    const pageKey = pageItems
      .slice(0, 3)
      .map((item) => firstString(item.uid, item.id, item.name))
      .join('|');
    if (page > 0 && pageKey && pageKey === previousPageKey) {
      console.warn(`Podium pagination for ${path} repeated the previous page; stopping.`);
      break;
    }
    previousPageKey = pageKey;
    items.push(...pageItems);
    const next = nextCursor(result.json);
    options.onPage?.({ page: page + 1, pageCount: pageItems.length, total: items.length, cursor: next });
    if (maxItems && items.length >= maxItems) break;
    if (!next || pageItems.length === 0) break;
    if (seenCursors.has(next)) {
      console.warn(`Podium pagination for ${path} repeated cursor ${next}; stopping.`);
      break;
    }
    seenCursors.add(next);
    cursor = next;
    if (options.delayMs && options.delayMs > 0) {
      await sleep(options.delayMs);
    }
  }
  return maxItems ? items.slice(0, maxItems) : items;
}

async function fetchPodiumContactsForSync(): Promise<JsonRecord[]> {
  const attempts = [PODIUM_CONTACT_LIST_PATH, PODIUM_CONTACT_LIST_FALLBACK_PATH];
  let lastError: unknown;
  for (const path of attempts) {
    try {
      return await paginatePodium(path, CONTACT_SYNC_MAX_PAGES, {
        delayMs: CONTACT_PAGE_DELAY_MS,
        onPage: ({ page, total }) => {
          podiumSyncProgress.syncPagesProcessed = page;
          podiumSyncProgress.syncContactsScanned = total;
        },
      });
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : '';
      if (path === PODIUM_CONTACT_LIST_PATH && /\b(400|404|422)\b/.test(message)) {
        console.warn(`Podium contact list rejected ${path}; retrying with a smaller page size. ${message}`);
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Podium contact sync failed.');
}

async function fetchPodiumConversationsForSync(locationUid: string): Promise<JsonRecord[]> {
  const attempts = [
    `/conversations?limit=${PODIUM_CONVERSATION_PAGE_LIMIT}&locationUid=${encodeURIComponent(locationUid)}&order=desc`,
    `/conversations?limit=${PODIUM_CONVERSATION_PAGE_LIMIT}&locationUid=${encodeURIComponent(locationUid)}`,
  ];
  let lastError: unknown;
  for (const path of attempts) {
    try {
      return await paginatePodium(path, PODIUM_CONVERSATION_SYNC_MAX_PAGES, {
        delayMs: CONTACT_PAGE_DELAY_MS,
      });
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : '';
      if (path.includes('order=desc') && /\b(400|404|422)\b/.test(message)) {
        console.warn(`Podium conversation list rejected order=desc; retrying without sort. ${message}`);
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Podium conversation sync failed.');
}

export interface PodiumSyncProgress {
  syncInProgress: boolean;
  syncContactsProcessed: number;
  syncContactsScanned: number;
  syncPagesProcessed: number;
  syncConversationsProcessed: number;
  syncLeadsCreated: number;
  syncLeadsUpdated: number;
  syncMessage: string | null;
  syncError: string | null;
  syncStartedAt: string | null;
  syncFinishedAt: string | null;
}

const podiumSyncProgress: PodiumSyncProgress = {
  syncInProgress: false,
  syncContactsProcessed: 0,
  syncContactsScanned: 0,
  syncPagesProcessed: 0,
  syncConversationsProcessed: 0,
  syncLeadsCreated: 0,
  syncLeadsUpdated: 0,
  syncMessage: null,
  syncError: null,
  syncStartedAt: null,
  syncFinishedAt: null,
};

let podiumSyncJob: Promise<void> | null = null;

export function getPodiumSyncProgress(): PodiumSyncProgress {
  return { ...podiumSyncProgress };
}

export async function syncPodiumIntoDispatchFlow(): Promise<{
  contactsProcessed: number;
  contactsScanned: number;
  conversationsProcessed: number;
  leadsCreated: number;
  leadsUpdated: number;
  message: string;
}> {
  const locationUid = await resolvePodiumLocationUid();
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  let leadsCreated = 0;
  let leadsUpdated = 0;
  podiumSyncProgress.syncContactsProcessed = 0;
  podiumSyncProgress.syncContactsScanned = 0;
  podiumSyncProgress.syncPagesProcessed = 0;
  podiumSyncProgress.syncConversationsProcessed = 0;
  podiumSyncProgress.syncLeadsCreated = 0;
  podiumSyncProgress.syncLeadsUpdated = 0;
  podiumSyncProgress.syncMessage = null;

  const listedContacts = await fetchPodiumContactsForSync();
  const conversations = await fetchPodiumConversationsForSync(locationUid);
  const contactsScanned = listedContacts.length;
  podiumSyncProgress.syncContactsScanned = contactsScanned;
  const currentContactUids = new Set(
    listedContacts
      .map((contact) => contactFromUnknown(contact).uid)
      .filter(Boolean)
  );
  if (currentContactUids.size > 0 && !isPodiumLeadIntakePaused()) {
    saveCurrentPodiumContactUids(currentContactUids);
  }

  type SyncCandidate = {
    kind: 'contact' | 'conversation';
    contact: JsonRecord;
    conversation: JsonRecord | null;
  };
  const rankedCandidates: Array<{ key: string; recencyMs: number; value: SyncCandidate }> = [
    ...listedContacts.map((contact) => {
      const mapped = contactFromUnknown(contact);
      return {
        key: podiumContactSyncKey(mapped),
        recencyMs: podiumRecordRecencyMs(contact),
        value: { kind: 'contact' as const, contact, conversation: null },
      };
    }),
    ...conversations.flatMap((conversation) => {
      const mapped = contactFromConversation(conversation);
      if (currentContactUids.size > 0 && (!mapped.uid || !currentContactUids.has(mapped.uid))) {
        return [];
      }
      if (mapped.uid && shouldSkipDeletedPodiumUpsert(mapped.uid)) return [];
      return [
        {
          key: podiumContactSyncKey(mapped),
          recencyMs: podiumRecordRecencyMs(conversation),
          value: { kind: 'conversation' as const, contact: conversation, conversation },
        },
      ];
    }),
  ];
  const selectedContacts = selectMostRecentPodiumContacts(rankedCandidates, PODIUM_CONTACT_SYNC_LIMIT);
  const recentKeys = new Set(selectedContacts.map((item) => item.key));
  const recentUids = new Set<string>();
  podiumSyncProgress.syncContactsProcessed = selectedContacts.length;
  const propertiesByContact = await fetchFsmPropertiesByContactUid();

  for (const candidate of selectedContacts) {
    const mapped = withContactProperties(
      candidate.value.kind === 'conversation'
        ? contactFromConversation(candidate.value.conversation || candidate.value.contact)
        : contactFromUnknown(candidate.value.contact),
      propertiesByContact.get(
        candidate.value.kind === 'conversation'
          ? contactFromConversation(candidate.value.conversation || candidate.value.contact).uid
          : contactFromUnknown(candidate.value.contact).uid
      ) || []
    );
    if (mapped.uid) recentUids.add(mapped.uid);
    if (!mapped.uid && !mapped.phone && !mapped.email && !mapped.name) continue;
    if (!isPodiumLeadIntakePaused()) {
      const result = upsertLeadFromPodium({
        contactUid: mapped.uid,
        name: mapped.name,
        phone: mapped.phone,
        email: mapped.email,
        address: mapped.address,
        properties: mapped.properties,
        note: 'Synced from Podium contacts.',
        podiumRecencyMs: mergePodiumRecencyMs(candidate.recencyMs, podiumIdTimestampMs(mapped.uid)),
      });
      if (result.created) leadsCreated += 1;
      else leadsUpdated += 1;
      podiumSyncProgress.syncLeadsCreated = leadsCreated;
      podiumSyncProgress.syncLeadsUpdated = leadsUpdated;
    }
  }

  for (const conversation of conversations) {
    let contact = contactFromConversation(conversation);
    const conversationKey = podiumContactSyncKey(contact);
    const inRecentBatch =
      (conversationKey && recentKeys.has(conversationKey)) ||
      (contact.uid && recentUids.has(contact.uid));
    if (!inRecentBatch) continue;
    if (currentContactUids.size > 0 && (!contact.uid || !currentContactUids.has(contact.uid))) continue;
    if (contact.uid && shouldSkipDeletedPodiumUpsert(contact.uid)) continue;
    contact = withContactProperties(contact, propertiesByContact.get(contact.uid) || []);
    if (!contact.email || !contact.address || !contact.uid || contact.properties.length === 0) {
      const hydrated = await fetchPodiumContactDetails({
        contactUid: contact.uid,
        phone: contact.phone,
        email: contact.email,
        conversationUid: contact.conversationUid,
      });
      if (hydrated) {
        contact = {
          ...contact,
          uid: hydrated.uid || contact.uid,
          name: hydrated.name || contact.name,
          phone: hydrated.phone || contact.phone,
          email: hydrated.email || contact.email,
          properties: mergeContactProperties(contact.properties, hydrated.properties),
          address: addressFromProperties(
            mergeContactProperties(contact.properties, hydrated.properties),
            hydrated.address || contact.address
          ),
        };
      }
    }
    const lastItem = asRecord(conversation.lastItem || conversation.lastMessage);
    const body = firstString(lastItem.body, conversation.lastItemBody, conversation.snippet);
    let conversationRecencyMs = mergePodiumRecencyMs(
      podiumRecordRecencyMs(conversation),
      podiumRecordRecencyMs(lastItem),
      podiumIdTimestampMs(contact.uid)
    );
    if (!isPodiumLeadIntakePaused()) {
      const result = upsertLeadFromPodium({
        contactUid: contact.uid,
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        address: contact.address,
        properties: contact.properties,
        note: body
          ? `Synced Podium conversation: ${body}`
          : `Synced Podium conversation ${contact.conversationUid}.`,
        podiumRecencyMs: conversationRecencyMs,
      });
      if (result.created) leadsCreated += 1;
      else leadsUpdated += 1;
      podiumSyncProgress.syncLeadsCreated = leadsCreated;
      podiumSyncProgress.syncLeadsUpdated = leadsUpdated;
    }
    podiumSyncProgress.syncConversationsProcessed += 1;

    const conversationUid = contact.conversationUid;
    if (!conversationUid) continue;
    if (isPodiumLeadIntakePaused()) continue;
    try {
      const messages = sortPodiumRecordsNewestFirst(
        await paginatePodium(podiumConversationMessagesPath(conversationUid), 3)
      ).slice(0, 20);
      for (const message of messages.slice(0, 5)) {
        const messageBody = firstString(message.body);
        if (!messageBody) continue;
        conversationRecencyMs = mergePodiumRecencyMs(conversationRecencyMs, podiumRecordRecencyMs(message));
        upsertLeadFromPodium({
          contactUid: contact.uid,
          name: contact.name,
          phone: contact.phone,
          email: contact.email,
          address: contact.address,
          properties: contact.properties,
          note: `Podium message: ${messageBody}`,
          podiumRecencyMs: conversationRecencyMs,
        });
      }
    } catch (err) {
      console.warn(
        'Podium conversation message sync skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }

  if (!isPodiumLeadIntakePaused()) {
    repairPlaceholderPodiumLeadNames();
    if (currentContactUids.size > 0) {
      const reconciled = reconcileDeletedPodiumContacts(currentContactUids);
      if (reconciled.removed || reconciled.hidden) {
        console.log(
          `Removed ${reconciled.removed} and hid ${reconciled.hidden} Podium contacts that no longer exist.`
        );
      }
    }
  }
  const message = isPodiumLeadIntakePaused()
    ? `${formatPodiumContactSyncSummary(selectedContacts.length, contactsScanned)} Podium lead import is paused.`
    : formatPodiumContactSyncSummary(selectedContacts.length, contactsScanned);
  savePodiumConnection({ lastSyncAt: Date.now(), locationUid });
  setMeta('podium_last_contact_sync_scanned', String(contactsScanned));
  setMeta('podium_last_contact_sync_kept', String(selectedContacts.length));
  setMeta('podium_last_contact_sync_message', message);
  podiumSyncProgress.syncMessage = message;
  return {
    contactsProcessed: selectedContacts.length,
    contactsScanned,
    conversationsProcessed: podiumSyncProgress.syncConversationsProcessed,
    leadsCreated,
    leadsUpdated,
    message,
  };
}

export function startPodiumContactSync(): PodiumSyncProgress {
  if (podiumSyncProgress.syncInProgress && podiumSyncJob) {
    return getPodiumSyncProgress();
  }
  podiumSyncProgress.syncInProgress = true;
  podiumSyncProgress.syncError = null;
  podiumSyncProgress.syncStartedAt = new Date().toISOString();
  podiumSyncProgress.syncFinishedAt = null;
  podiumSyncProgress.syncContactsProcessed = 0;
  podiumSyncProgress.syncContactsScanned = 0;
  podiumSyncProgress.syncPagesProcessed = 0;
  podiumSyncProgress.syncMessage = null;
  podiumSyncJob = syncPodiumIntoDispatchFlow()
    .then((result) => {
      podiumSyncProgress.syncContactsProcessed = result.contactsProcessed;
      podiumSyncProgress.syncContactsScanned = result.contactsScanned;
      podiumSyncProgress.syncConversationsProcessed = result.conversationsProcessed;
      podiumSyncProgress.syncLeadsCreated = result.leadsCreated;
      podiumSyncProgress.syncLeadsUpdated = result.leadsUpdated;
      podiumSyncProgress.syncMessage = result.message;
      podiumSyncProgress.syncError = null;
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : 'Podium sync failed.';
      podiumSyncProgress.syncError = message;
      console.error('Podium background sync failed:', message);
    })
    .finally(() => {
      podiumSyncProgress.syncInProgress = false;
      podiumSyncProgress.syncFinishedAt = new Date().toISOString();
      podiumSyncJob = null;
    });
  return getPodiumSyncProgress();
}

function parseProductPrice(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.replace(/[$,]/g, ''));
    return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
  }
  const rec = asRecord(value);
  const amount = rec.amount ?? rec.value ?? rec.price;
  if (amount !== undefined) return parseProductPrice(amount);
  return 0;
}

function parseProductImages(value: unknown): string[] {
  const items = Array.isArray(value) ? value : value ? [value] : [];
  return items
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      const rec = asRecord(item);
      return firstString(rec.url, rec.src, rec.href, rec.imageUrl);
    })
    .filter((item) => /^https?:\/\//i.test(item))
    .slice(0, 12);
}

function productFromUnknown(value: unknown): PricebookItemRow | null {
  const product = asRecord(value);
  const uid = firstString(product.uid, product.id);
  const name = firstString(product.name, product.title);
  if (!uid && !name) return null;
  const categoryValue = product.category;
  const category =
    typeof categoryValue === 'string'
      ? categoryValue
      : firstString(asRecord(categoryValue).name, asRecord(categoryValue).title);
  const ts = nowIso();
  const existing = uid ? getPricebookItemByPodiumUid(uid) : null;
  return {
    id: existing?.id || (uid ? `pb_${uid}` : makeDocId('pb')),
    uid,
    xid: firstString(product.xid, product.sku, product.externalId),
    name: name || 'Podium product',
    description: firstString(product.description, product.details),
    price: parseProductPrice(product.price ?? product.unitPrice ?? product.amount),
    images: parseProductImages(product.images ?? product.image ?? product.imageUrls),
    category,
    source: 'podium',
    archived: false,
    createdAt: existing?.createdAt || ts,
    updatedAt: ts,
  };
}

export async function syncPodiumProducts(): Promise<{
  ok: boolean;
  productsProcessed: number;
  upserted: number;
  count: number;
  lastSyncAt: string | null;
  message: string;
  needsReconnect: boolean;
}> {
  if (!isPodiumConfigured()) {
    throw new Error('Podium client credentials are not configured.');
  }
  if (!getPodiumConnection()?.refreshToken && !getPodiumConnection()?.accessToken) {
    throw new Error('Connect Podium before syncing the Pricebook.');
  }
  const granted = grantedScopesFromConnection();
  if (granted.length > 0 && !granted.includes('read_products')) {
    const message =
      'This Podium connection does not include read_products. Reconnect Podium OAuth to grant Pricebook access.';
    setMeta('pricebook_last_sync_error', message);
    throw new Error(message);
  }

  const locationUid = await resolvePodiumLocationUid(true);
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  let products: JsonRecord[] = [];
  try {
    try {
      products = await paginatePodium(
        `/products?limit=100&locationUid=${encodeURIComponent(locationUid)}`,
        50
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (!/\b(403|404)\b/.test(message)) throw err;
      products = await paginatePodium('/products?limit=100', 50);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Podium product sync failed.';
    const granted = grantedScopesFromConnection();
    const missingScope = granted.length > 0 && !granted.includes('read_products');
    const friendly = missingScope
      ? `${message} Reconnect Podium OAuth to pick up the read_products scope.`
      : message;
    setMeta('pricebook_last_sync_error', friendly.slice(0, 400));
    throw new Error(friendly);
  }

  let upserted = 0;
  for (const product of products) {
    const mapped = productFromUnknown(product);
    if (!mapped) continue;
    upsertPricebookItem(mapped);
    upserted += 1;
  }
  const syncedAt = new Date().toISOString();
  setMeta('pricebook_last_sync_at', syncedAt);
  setMeta('pricebook_last_sync_count', String(products.length));
  setMeta('pricebook_last_sync_error', '');
  const count = countPricebookItems(false);
  const message =
    products.length === 0
      ? 'Podium returned 0 products. Add HVAC items manually or import a CSV/JSON Pricebook, then reconnect OAuth if read_products was just added.'
      : `Synced ${upserted} Podium product${upserted === 1 ? '' : 's'} into the Pricebook.`;
  return {
    ok: true,
    productsProcessed: products.length,
    upserted,
    count,
    lastSyncAt: syncedAt,
    message,
    needsReconnect: false,
  };
}

export async function sendPodiumEstimateMessage(input: {
  body: string;
  contactName: string;
  phone: string;
  email: string;
  locationUid: string;
  channel?: PodiumSendChannel;
}): Promise<{ uid: string; channel: PodiumSendChannel; identifier: string }> {
  if (isBlockedPodiumLocation(input.locationUid) || isCurrentPodiumLocationBlocked()) {
    throw new PodiumSendError(BLOCKED_PODIUM_RECONNECT_ERROR, {
      status: 400,
      channel: resolvePodiumSendChannel(input.channel, input.phone, input.email),
      identifier: input.phone || input.email,
    });
  }
  const phone = sanitizePhoneDisplay(input.phone);
  const email = input.email.trim();
  const sendChannel = resolvePodiumSendChannel(input.channel, phone, email);
  const identifier =
    sendChannel === 'phone' ? normalizePhoneForPodium(phone) : email;
  if (sendChannel === 'phone' && !identifier) {
    throw new PodiumSendError('Add a valid customer phone number before sending a Podium text.', {
      status: 400,
      channel: sendChannel,
      identifier: phone,
    });
  }
  if (sendChannel === 'email' && !isValidEmailAddress(identifier)) {
    throw new PodiumSendError('Add a valid customer email before sending through Podium email.', {
      status: 400,
      channel: sendChannel,
      identifier: email,
    });
  }
  const channel = { type: sendChannel, identifier };
  const payload: JsonRecord = {
    body: input.body,
    locationUid: input.locationUid,
    channel,
    contactName: input.contactName || undefined,
    senderName: 'Monomoy Mechanical',
    setOpenInbox: true,
  };
  if (channel.type === 'email') {
    payload.subject = 'Your Monomoy Mechanical HVAC estimate';
  }
  const result = await podiumApi('/messages', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!result.ok) {
    const rawMessage = podiumApiErrorMessage(result, '/messages');
    if (isPodiumOptOutError(rawMessage)) {
      throw new PodiumSendError(formatPodiumOptOutMessage(sendChannel, identifier), {
        status: 409,
        optedOut: true,
        channel: sendChannel,
        identifier,
      });
    }
    throw new PodiumSendError(rawMessage, {
      status: 502,
      channel: sendChannel,
      identifier,
    });
  }
  return { uid: extractUid(result.json), channel: sendChannel, identifier };
}

export const PODIUM_ESTIMATE_ATTRIBUTE_LABELS = {
  latestEstimateNumber: 'Latest Estimate #',
  estimateStatus: 'Estimate Status',
  estimateLink: 'Estimate Link',
  approvedEstimatePrice: 'Approved Estimate Price',
} as const;

export const PODIUM_ESTIMATE_LINK_MISSING_ERROR =
  'Podium custom field "Estimate Link" was not found or is not writable with this API connection. Create it in Podium as a Link field; DispatchFlow will not create a plain-text replacement.';

export type PodiumEstimateAttributeKey = keyof typeof PODIUM_ESTIMATE_ATTRIBUTE_LABELS;
type PodiumWritableEstimateAttributeKey = 'latestEstimateNumber' | 'estimateStatus' | 'approvedEstimatePrice';

const PODIUM_WRITABLE_ESTIMATE_ATTRIBUTE_TYPES: Record<PodiumWritableEstimateAttributeKey, string> = {
  latestEstimateNumber: 'STRING',
  estimateStatus: 'STRING',
  approvedEstimatePrice: 'FLOAT',
};

const DEFAULT_ENABLED_PODIUM_ESTIMATE_FIELDS: readonly PodiumEstimateAttributeKey[] = ['estimateLink'];
const ALL_PODIUM_ESTIMATE_FIELD_KEYS = Object.keys(
  PODIUM_ESTIMATE_ATTRIBUTE_LABELS
) as PodiumEstimateAttributeKey[];

export const PODIUM_DISABLED_ESTIMATE_FIELD_LABELS = [
  PODIUM_ESTIMATE_ATTRIBUTE_LABELS.latestEstimateNumber,
  PODIUM_ESTIMATE_ATTRIBUTE_LABELS.estimateStatus,
  PODIUM_ESTIMATE_ATTRIBUTE_LABELS.approvedEstimatePrice,
] as const;

export const PODIUM_REMOVE_DISABLED_FIELDS_CONFIRM = 'DELETE_PODIUM_ESTIMATE_FIELDS';

function parseEnabledPodiumEstimateFieldToken(token: string): PodiumEstimateAttributeKey | null {
  const normalized = token.trim().toLowerCase();
  if (!normalized) return null;
  for (const key of ALL_PODIUM_ESTIMATE_FIELD_KEYS) {
    if (key.toLowerCase() === normalized) return key;
    if (PODIUM_ESTIMATE_ATTRIBUTE_LABELS[key].toLowerCase() === normalized) return key;
  }
  return null;
}

export function enabledPodiumEstimateAttributeKeys(): PodiumEstimateAttributeKey[] {
  const raw = envTrim('PODIUM_ESTIMATE_FIELDS_ENABLED');
  const enabled = new Set<PodiumEstimateAttributeKey>(['estimateLink']);
  if (!raw) {
    for (const key of DEFAULT_ENABLED_PODIUM_ESTIMATE_FIELDS) enabled.add(key);
    return ALL_PODIUM_ESTIMATE_FIELD_KEYS.filter((key) => enabled.has(key));
  }
  const lowered = raw.toLowerCase();
  if (lowered === 'true' || lowered === '1' || lowered === 'all' || lowered === '*') {
    return [...ALL_PODIUM_ESTIMATE_FIELD_KEYS];
  }
  if (lowered === 'false' || lowered === '0' || lowered === 'none') {
    return ALL_PODIUM_ESTIMATE_FIELD_KEYS.filter((key) => enabled.has(key));
  }
  for (const token of raw.split(',')) {
    const key = parseEnabledPodiumEstimateFieldToken(token);
    if (key) enabled.add(key);
  }
  return ALL_PODIUM_ESTIMATE_FIELD_KEYS.filter((key) => enabled.has(key));
}

export function enabledPodiumEstimateFieldLabels(): string[] {
  return enabledPodiumEstimateAttributeKeys().map((key) => PODIUM_ESTIMATE_ATTRIBUTE_LABELS[key]);
}

export function isPodiumEstimateAttributeEnabled(key: PodiumEstimateAttributeKey): boolean {
  return enabledPodiumEstimateAttributeKeys().includes(key);
}

export interface PodiumEstimateContactAttributes {
  latestEstimateNumber: string;
  estimateStatus: string;
  estimateLink: string;
  approvedEstimatePrice: string;
}

interface PodiumContactAttributeDefinition {
  uid: string;
  label: string;
  dataType: string;
  ownerResourceType: string;
}

const PODIUM_ESTIMATE_ATTRIBUTE_META_KEY = 'podium_estimate_contact_attributes';
let cachedEstimateContactAttributes: {
  locationUid: string;
  attributes: PodiumEstimateContactAttributes;
} | null = null;

export function resetPodiumEstimateAttributeCache(): void {
  cachedEstimateContactAttributes = null;
}

export function isPodiumSessionConnected(): boolean {
  return isPodiumConnected();
}

function podiumWriteGuard(): void {
  if (isCurrentPodiumLocationBlocked()) {
    throw new Error(BLOCKED_PODIUM_RECONNECT_ERROR);
  }
}

function contactAttributeFromUnknown(value: unknown): PodiumContactAttributeDefinition | null {
  const rec = asRecord(value);
  const uid = firstString(rec.uid, rec.id);
  const label = firstString(rec.label, rec.name);
  if (!uid || !label) return null;
  const owner = asRecord(rec.ownerResource);
  return {
    uid,
    label,
    dataType: firstString(rec.dataType),
    ownerResourceType: firstString(owner.type, rec.ownerResourceType),
  };
}

function labelsMatch(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function cachedEstimateAttributesAreComplete(attributes: PodiumEstimateContactAttributes): boolean {
  if (!attributes.estimateLink) return false;
  for (const key of enabledPodiumEstimateAttributeKeys()) {
    if (key === 'approvedEstimatePrice') continue;
    if (!attributes[key]) return false;
  }
  return true;
}

function readCachedEstimateAttributes(locationUid: string): PodiumEstimateContactAttributes | null {
  if (
    cachedEstimateContactAttributes &&
    cachedEstimateContactAttributes.locationUid === locationUid &&
    cachedEstimateAttributesAreComplete(cachedEstimateContactAttributes.attributes)
  ) {
    return cachedEstimateContactAttributes.attributes;
  }
  const raw = getMeta(PODIUM_ESTIMATE_ATTRIBUTE_META_KEY);
  if (!raw) return null;
  try {
    const parsed = asRecord(JSON.parse(raw) as unknown);
    if (firstString(parsed.locationUid) !== locationUid) return null;
    const attributes = {
      latestEstimateNumber: firstString(parsed.latestEstimateNumber),
      estimateStatus: firstString(parsed.estimateStatus),
      estimateLink: firstString(parsed.estimateLink),
      approvedEstimatePrice: firstString(parsed.approvedEstimatePrice),
    };
    if (!cachedEstimateAttributesAreComplete(attributes)) {
      return null;
    }
    cachedEstimateContactAttributes = { locationUid, attributes };
    return attributes;
  } catch {
    return null;
  }
}

function writeCachedEstimateAttributes(locationUid: string, attributes: PodiumEstimateContactAttributes): void {
  cachedEstimateContactAttributes = { locationUid, attributes };
  setMeta(
    PODIUM_ESTIMATE_ATTRIBUTE_META_KEY,
    JSON.stringify({
      locationUid,
      ...attributes,
    })
  );
}

async function listPodiumContactAttributes(
  path = '/contact_attributes?limit=100'
): Promise<PodiumContactAttributeDefinition[]> {
  const rows = await paginatePodium(path, 10);
  return rows
    .map(contactAttributeFromUnknown)
    .filter((item): item is PodiumContactAttributeDefinition => Boolean(item));
}

async function listOrganizationPodiumContactAttributes(): Promise<PodiumContactAttributeDefinition[]> {
  try {
    return await listPodiumContactAttributes('/contact_attributes?limit=100&ownerResourceType=ORGANIZATION');
  } catch (err) {
    console.warn(
      'Podium organization contact attribute lookup skipped:',
      err instanceof Error ? err.message : err
    );
    return [];
  }
}

function mergeContactAttributes(
  ...groups: PodiumContactAttributeDefinition[][]
): PodiumContactAttributeDefinition[] {
  const merged: PodiumContactAttributeDefinition[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const item of group) {
      if (seen.has(item.uid)) continue;
      seen.add(item.uid);
      merged.push(item);
    }
  }
  return merged;
}

function findAttributeByLabel(
  listed: PodiumContactAttributeDefinition[],
  label: string
): PodiumContactAttributeDefinition | undefined {
  return listed.find((item) => labelsMatch(item.label, label));
}

function findEstimateLinkAttribute(
  listed: PodiumContactAttributeDefinition[]
): PodiumContactAttributeDefinition | undefined {
  const matches = listed.filter((item) => labelsMatch(item.label, PODIUM_ESTIMATE_ATTRIBUTE_LABELS.estimateLink));
  if (matches.length === 0) return undefined;
  const clickable = matches.find((item) => item.dataType && item.dataType.toUpperCase() !== 'STRING');
  return clickable || matches[0];
}

function overlayEstimateAttributesFromContact(
  attributes: PodiumEstimateContactAttributes,
  contactAttributes: PodiumContactAttributeDefinition[]
): PodiumEstimateContactAttributes {
  if (contactAttributes.length === 0) return attributes;
  const next = { ...attributes };
  if (isPodiumEstimateAttributeEnabled('latestEstimateNumber')) {
    const latestEstimateNumber = findAttributeByLabel(
      contactAttributes,
      PODIUM_ESTIMATE_ATTRIBUTE_LABELS.latestEstimateNumber
    );
    if (latestEstimateNumber) next.latestEstimateNumber = latestEstimateNumber.uid;
  }
  if (isPodiumEstimateAttributeEnabled('estimateStatus')) {
    const estimateStatus = findAttributeByLabel(contactAttributes, PODIUM_ESTIMATE_ATTRIBUTE_LABELS.estimateStatus);
    if (estimateStatus) next.estimateStatus = estimateStatus.uid;
  }
  if (isPodiumEstimateAttributeEnabled('approvedEstimatePrice')) {
    const approvedEstimatePrice = findAttributeByLabel(
      contactAttributes,
      PODIUM_ESTIMATE_ATTRIBUTE_LABELS.approvedEstimatePrice
    );
    if (approvedEstimatePrice) next.approvedEstimatePrice = approvedEstimatePrice.uid;
  }
  const estimateLink = findEstimateLinkAttribute(contactAttributes);
  if (estimateLink) next.estimateLink = estimateLink.uid;
  return next;
}

async function listAttributesFromContact(
  identifiers: string[]
): Promise<PodiumContactAttributeDefinition[]> {
  let fallback: PodiumContactAttributeDefinition[] = [];
  for (const identifier of identifiers) {
    try {
      const result = await podiumApi(`/contacts/${encodeURIComponent(identifier)}`);
      if (!result.ok) continue;
      const payload = asRecord(result.json.data);
      const source = Object.keys(payload).length > 0 ? payload : result.json;
      const attributes = asArray(source.attributes)
        .map(contactAttributeFromUnknown)
        .filter((item): item is PodiumContactAttributeDefinition => Boolean(item));
      if (findEstimateLinkAttribute(attributes)) return attributes;
      if (attributes.length > 0) fallback = attributes;
    } catch (err) {
      console.warn(
        'Podium contact attribute lookup skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }
  return fallback;
}

async function createPodiumContactAttribute(
  label: string,
  dataType = 'STRING'
): Promise<PodiumContactAttributeDefinition> {
  const result = await podiumApi('/contact_attributes', {
    method: 'POST',
    body: JSON.stringify({
      dataType,
      label,
      ownerResourceType: 'PRODUCT',
      isEncrypted: false,
    }),
  });
  if (!result.ok) {
    throw new Error(podiumApiErrorMessage(result, '/contact_attributes'));
  }
  const payload = asRecord(result.json.data);
  const mapped = contactAttributeFromUnknown(Object.keys(payload).length > 0 ? payload : result.json);
  if (!mapped) {
    throw new Error(`Podium did not return a uid for contact attribute "${label}".`);
  }
  return mapped;
}

async function resolveOrCreateWritableEstimateAttribute(
  listed: PodiumContactAttributeDefinition[],
  key: PodiumWritableEstimateAttributeKey
): Promise<{ uid: string; listed: PodiumContactAttributeDefinition[] }> {
  const label = PODIUM_ESTIMATE_ATTRIBUTE_LABELS[key];
  const existing = findAttributeByLabel(listed, label);
  if (existing) return { uid: existing.uid, listed };
  try {
    const created = await createPodiumContactAttribute(label, PODIUM_WRITABLE_ESTIMATE_ATTRIBUTE_TYPES[key]);
    return { uid: created.uid, listed: mergeContactAttributes(listed, [created]) };
  } catch (err) {
    const refreshed = mergeContactAttributes(
      await listPodiumContactAttributes(),
      await listOrganizationPodiumContactAttributes()
    );
    const recovered = findAttributeByLabel(refreshed, label);
    if (!recovered) {
      throw err instanceof Error ? err : new Error(`Unable to create Podium contact attribute "${label}".`);
    }
    return { uid: recovered.uid, listed: mergeContactAttributes(listed, refreshed) };
  }
}

async function resolveEstimateLinkAttribute(
  listed: PodiumContactAttributeDefinition[],
  identifiers: string[] = []
): Promise<PodiumContactAttributeDefinition | undefined> {
  const fromList = findEstimateLinkAttribute(listed);
  if (fromList) return fromList;
  const organizationListed = await listOrganizationPodiumContactAttributes();
  const fromOrganization = findEstimateLinkAttribute(organizationListed);
  if (fromOrganization) return fromOrganization;
  if (identifiers.length === 0) return undefined;
  return findEstimateLinkAttribute(await listAttributesFromContact(identifiers));
}

function isMissingPodiumAttributeError(message: string): boolean {
  return /custom field definition not found|attribute .* not found|\b404\b/i.test(message);
}

function clearPodiumEstimateAttributeCache(): void {
  resetPodiumEstimateAttributeCache();
  setMeta(PODIUM_ESTIMATE_ATTRIBUTE_META_KEY, '');
}

export async function ensurePodiumEstimateContactAttributes(
  identifiers: string[] = [],
  options: { forceRefresh?: boolean; contactAttributes?: PodiumContactAttributeDefinition[] } = {}
): Promise<PodiumEstimateContactAttributes> {
  podiumWriteGuard();
  const locationUid = await resolvePodiumLocationUid();
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  const contactAttributes = options.contactAttributes || [];
  const priceEnabled = isPodiumEstimateAttributeEnabled('approvedEstimatePrice');
  if (!options.forceRefresh) {
    const cached = readCachedEstimateAttributes(locationUid);
    if (cached && (!priceEnabled || cached.approvedEstimatePrice)) {
      return overlayEstimateAttributesFromContact(cached, contactAttributes);
    }
    if (cached) {
      try {
        const listed = mergeContactAttributes(
          contactAttributes,
          await listPodiumContactAttributes(),
          await listOrganizationPodiumContactAttributes()
        );
        const resolvedPrice = await resolveOrCreateWritableEstimateAttribute(listed, 'approvedEstimatePrice');
        const next = overlayEstimateAttributesFromContact(
          { ...cached, approvedEstimatePrice: resolvedPrice.uid },
          contactAttributes
        );
        writeCachedEstimateAttributes(locationUid, next);
        return next;
      } catch (err) {
        console.warn(
          'Podium Approved Estimate Price field lookup skipped:',
          err instanceof Error ? err.message : err
        );
        return overlayEstimateAttributesFromContact(cached, contactAttributes);
      }
    }
  } else {
    clearPodiumEstimateAttributeCache();
  }

  let listed = mergeContactAttributes(
    contactAttributes,
    await listPodiumContactAttributes(),
    await listOrganizationPodiumContactAttributes()
  );
  const attributes: PodiumEstimateContactAttributes = {
    latestEstimateNumber: '',
    estimateStatus: '',
    estimateLink: '',
    approvedEstimatePrice: '',
  };
  for (const key of ['latestEstimateNumber', 'estimateStatus'] as PodiumWritableEstimateAttributeKey[]) {
    if (!isPodiumEstimateAttributeEnabled(key)) continue;
    const resolved = await resolveOrCreateWritableEstimateAttribute(listed, key);
    listed = resolved.listed;
    attributes[key] = resolved.uid;
  }
  if (priceEnabled) {
    try {
      const resolvedPrice = await resolveOrCreateWritableEstimateAttribute(listed, 'approvedEstimatePrice');
      listed = resolvedPrice.listed;
      attributes.approvedEstimatePrice = resolvedPrice.uid;
    } catch (err) {
      console.warn(
        'Podium Approved Estimate Price field lookup skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }

  const estimateLink = await resolveEstimateLinkAttribute(listed, identifiers);
  if (estimateLink) {
    attributes.estimateLink = estimateLink.uid;
    if (estimateLink.dataType) {
      console.info(
        `Podium Estimate Link attribute ${estimateLink.uid} dataType=${estimateLink.dataType}` +
          (estimateLink.ownerResourceType ? ` ownerResourceType=${estimateLink.ownerResourceType}` : '')
      );
    }
    writeCachedEstimateAttributes(locationUid, attributes);
  }
  return overlayEstimateAttributesFromContact(attributes, contactAttributes);
}

function contactIdentifiers(input: {
  contactUid?: string;
  conversationUid?: string;
  phone?: string;
  email?: string;
}): string[] {
  const phone = normalizePhoneForPodium(input.phone || '');
  const email = normalizeEmail(input.email || '');
  return [input.contactUid, input.conversationUid, phone, email]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index);
}

function documentedContactWriteIdentifiers(input: {
  conversationUid?: string;
  phone?: string;
  email?: string;
  contactUid?: string;
}): string[] {
  const phone = normalizePhoneForPodium(input.phone || '');
  const email = normalizeEmail(input.email || '');
  // Podium documents /contacts/{identifier} as a conversation uid, email, or phone.
  // Contact uid is tried last because some tenants reject it for attribute writes.
  return [input.conversationUid, email, phone, input.contactUid]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index);
}

async function resolveLinkedContactWriteTargets(input: {
  contactUid?: string;
  conversationUid?: string;
  phone?: string;
  email?: string;
}): Promise<{ identifiers: string[]; contactAttributes: PodiumContactAttributeDefinition[] }> {
  const linkedUid = String(input.contactUid || '').trim();
  const pending = documentedContactWriteIdentifiers(input);
  const seen = new Set<string>();
  const identifiers: string[] = [];
  let contactAttributes: PodiumContactAttributeDefinition[] = [];

  while (pending.length > 0) {
    const identifier = pending.shift() || '';
    if (!identifier || seen.has(identifier)) continue;
    seen.add(identifier);
    try {
      const result = await podiumApi(`/contacts/${encodeURIComponent(identifier)}`);
      if (!result.ok) continue;
      const payload = asRecord(result.json.data);
      const source = Object.keys(payload).length > 0 ? payload : result.json;
      const mapped = contactFromUnknown(source);
      if (linkedUid && mapped.uid && mapped.uid !== linkedUid) continue;
      if (linkedUid && !mapped.uid && identifier !== linkedUid) continue;
      identifiers.push(identifier);
      if (contactAttributes.length === 0) {
        contactAttributes = asArray(source.attributes)
          .map(contactAttributeFromUnknown)
          .filter((item): item is PodiumContactAttributeDefinition => Boolean(item));
      }
      const conversationUid = conversationUidFromContact(source);
      if (conversationUid && !seen.has(conversationUid)) {
        pending.unshift(conversationUid);
      }
    } catch (err) {
      console.warn(
        'Podium contact write identifier lookup skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }

  return { identifiers, contactAttributes };
}

async function setPodiumContactAttributeValue(
  identifiers: string[],
  attributeUid: string,
  value: string
): Promise<void> {
  let lastError = 'Unable to update the Podium contact attribute.';
  for (const identifier of identifiers) {
    const path = `/contacts/${encodeURIComponent(identifier)}/attributes/${encodeURIComponent(attributeUid)}`;
    const created = await podiumApi(path, {
      method: 'POST',
      body: JSON.stringify({ value }),
    });
    if (created.ok || created.status === 202) return;
    const updated = await podiumApi(path, {
      method: 'PATCH',
      body: JSON.stringify({ value }),
    });
    if (updated.ok || updated.status === 202) return;
    lastError = podiumApiErrorMessage(updated.ok ? created : updated, path);
  }
  throw new Error(lastError);
}

async function clearPodiumContactAttributeValue(identifiers: string[], attributeUid: string): Promise<void> {
  let lastError = 'Unable to clear the Podium contact attribute.';
  for (const identifier of identifiers) {
    const path = `/contacts/${encodeURIComponent(identifier)}/attributes/${encodeURIComponent(attributeUid)}`;
    const removed = await podiumApi(path, { method: 'DELETE' });
    if (removed.ok || removed.status === 202 || removed.status === 404) return;
    lastError = podiumApiErrorMessage(removed, path);
  }
  throw new Error(lastError);
}

async function syncApprovedEstimatePriceBestEffort(
  identifiers: string[],
  attributeUid: string,
  value: string
): Promise<void> {
  if (!attributeUid) {
    console.warn('Podium Approved Estimate Price field was not available; other estimate fields were still written.');
    return;
  }
  try {
    if (value) {
      // Podium write endpoints document FLOAT values as strings, e.g. "14500.00".
      await setPodiumContactAttributeValue(identifiers, attributeUid, value);
      return;
    }
    // Empty string is not a documented FLOAT value, so unsell removes the attribute from the contact.
    await clearPodiumContactAttributeValue(identifiers, attributeUid);
  } catch (err) {
    console.warn(
      'Podium Approved Estimate Price sync skipped:',
      err instanceof Error ? err.message : err
    );
  }
}

export async function updatePodiumContactEstimateAttributes(input: {
  contactUid?: string;
  conversationUid?: string;
  phone?: string;
  email?: string;
  latestEstimateNumber: string;
  estimateStatus: string;
  estimateLink: string;
  approvedEstimatePrice: string;
}): Promise<void> {
  podiumWriteGuard();
  const locationUid = await resolvePodiumLocationUid();
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  const linkedUid = String(input.contactUid || '').trim();
  let targets = linkedUid
    ? await resolveLinkedContactWriteTargets(input)
    : { identifiers: contactIdentifiers(input), contactAttributes: [] as PodiumContactAttributeDefinition[] };
  if (targets.identifiers.length === 0) {
    throw new Error(
      linkedUid
        ? 'The linked Podium contact could not be reached with a conversation uid, email, or phone. DispatchFlow will not write this estimate onto a different contact.'
        : 'A Podium contact identifier is required to update estimate attributes.'
    );
  }

  const writeAll = async (attributes: PodiumEstimateContactAttributes) => {
    if (isPodiumEstimateAttributeEnabled('latestEstimateNumber') && attributes.latestEstimateNumber) {
      await setPodiumContactAttributeValue(
        targets.identifiers,
        attributes.latestEstimateNumber,
        input.latestEstimateNumber
      );
    }
    if (isPodiumEstimateAttributeEnabled('estimateStatus') && attributes.estimateStatus) {
      await setPodiumContactAttributeValue(targets.identifiers, attributes.estimateStatus, input.estimateStatus);
    }
    if (!attributes.estimateLink) {
      throw new Error(PODIUM_ESTIMATE_LINK_MISSING_ERROR);
    }
    try {
      await setPodiumContactAttributeValue(targets.identifiers, attributes.estimateLink, input.estimateLink);
    } catch (err) {
      const message = err instanceof Error ? err.message : PODIUM_ESTIMATE_LINK_MISSING_ERROR;
      throw new Error(`${PODIUM_ESTIMATE_LINK_MISSING_ERROR} ${message}`);
    }
    if (isPodiumEstimateAttributeEnabled('approvedEstimatePrice')) {
      await syncApprovedEstimatePriceBestEffort(
        targets.identifiers,
        attributes.approvedEstimatePrice,
        input.approvedEstimatePrice
      );
    }
  };

  try {
    await writeAll(
      await ensurePodiumEstimateContactAttributes(targets.identifiers, {
        contactAttributes: targets.contactAttributes,
      })
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (!isMissingPodiumAttributeError(message)) {
      throw err instanceof Error ? err : new Error(message || 'Unable to update Podium estimate attributes.');
    }
    clearPodiumEstimateAttributeCache();
    if (linkedUid) {
      targets = await resolveLinkedContactWriteTargets(input);
    }
    await writeAll(
      await ensurePodiumEstimateContactAttributes(targets.identifiers, {
        forceRefresh: true,
        contactAttributes: targets.contactAttributes,
      })
    );
  }
}

function isExactDisabledEstimateFieldLabel(label: string): boolean {
  return (PODIUM_DISABLED_ESTIMATE_FIELD_LABELS as readonly string[]).includes(label);
}

export async function listPodiumContactAttributeDefinitions(): Promise<PodiumContactAttributeDefinition[]> {
  return mergeContactAttributes(
    await listPodiumContactAttributes(),
    await listOrganizationPodiumContactAttributes()
  );
}

export interface PodiumDisabledEstimateFieldRemoval {
  dryRun: boolean;
  locationUid: string;
  matched: Array<{ uid: string; label: string; dataType: string }>;
  deleted: Array<{ uid: string; label: string }>;
}

export async function removeDisabledPodiumEstimateFieldDefinitions(
  options: { dryRun?: boolean } = {}
): Promise<PodiumDisabledEstimateFieldRemoval> {
  podiumWriteGuard();
  const locationUid = await resolvePodiumLocationUid();
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  if (locationUid !== PREFERRED_PODIUM_LOCATION_UID) {
    throw new Error(
      'Disabled estimate field deletion is only allowed for the Monomoy Mechanical Podium location.'
    );
  }
  const listed = await listPodiumContactAttributeDefinitions();
  const matched = listed
    .filter((item) => isExactDisabledEstimateFieldLabel(item.label))
    .map((item) => ({ uid: item.uid, label: item.label, dataType: item.dataType }));
  if (options.dryRun) {
    return { dryRun: true, locationUid, matched, deleted: [] };
  }
  const deleted: Array<{ uid: string; label: string }> = [];
  for (const item of matched) {
    const path = `/contact_attributes/${encodeURIComponent(item.uid)}`;
    const result = await podiumApi(path, { method: 'DELETE' });
    if (!result.ok && result.status !== 404) {
      throw new Error(podiumApiErrorMessage(result, path));
    }
    deleted.push({ uid: item.uid, label: item.label });
  }
  if (deleted.length > 0) {
    clearPodiumEstimateAttributeCache();
  }
  return { dryRun: false, locationUid, matched, deleted };
}

export interface PodiumContactSnapshot {
  uid: string;
  name: string;
  phone: string;
  email: string;
  conversationUid: string;
}

function conversationUidFromContact(value: unknown): string {
  const contact = asRecord(value);
  const nested = asRecord(contact.data);
  const source = Object.keys(nested).length > 0 ? nested : contact;
  for (const item of asArray(source.conversations)) {
    const uid = firstString(asRecord(item).uid, item);
    if (uid) return uid;
  }
  return firstString(source.conversationUid, contact.conversationUid);
}

export async function fetchPodiumContactSnapshot(input: {
  contactUid?: string;
  conversationUid?: string;
  phone?: string;
  email?: string;
}): Promise<PodiumContactSnapshot | null> {
  const contactUid = String(input.contactUid || '').trim();
  const storedHints = contactUid ? contactLookupHints(contactUid) : { phone: '', email: '', conversationUid: '' };
  const lookupInput = {
    contactUid,
    conversationUid: String(input.conversationUid || storedHints.conversationUid || '').trim(),
    phone: String(input.phone || storedHints.phone || '').trim(),
    email: String(input.email || storedHints.email || '').trim(),
  };
  const identifiers = contactUid
    ? contactLookupIdentifiers(lookupInput)
    : contactIdentifiers(lookupInput);
  for (const identifier of identifiers) {
    try {
      const result = await podiumApi(`/contacts/${encodeURIComponent(identifier)}`);
      if (!result.ok) continue;
      const payload = asRecord(result.json.data);
      const source = Object.keys(payload).length > 0 ? payload : result.json;
      const mapped = contactFromUnknown(source);
      if (!mapped.uid && !mapped.phone && !mapped.email && !mapped.name) continue;
      if (contactUid && mapped.uid && mapped.uid !== contactUid) continue;
      return {
        uid: mapped.uid || contactUid,
        name: mapped.name,
        phone: mapped.phone,
        email: mapped.email,
        conversationUid: conversationUidFromContact(source) || String(input.conversationUid || '').trim(),
      };
    } catch (err) {
      console.warn('Podium contact snapshot skipped:', err instanceof Error ? err.message : err);
    }
  }
  return null;
}

function conversationMatchesContact(
  conversation: JsonRecord,
  input: { contactUid?: string; phone?: string; email?: string }
): boolean {
  const mapped = contactFromConversation(conversation);
  const contactUid = String(input.contactUid || '').trim();
  if (contactUid && mapped.uid && mapped.uid === contactUid) return true;
  if (input.phone && mapped.phone && phonesMatch(mapped.phone, input.phone)) return true;
  const email = normalizeEmail(input.email || '');
  if (email && mapped.email && normalizeEmail(mapped.email) === email) return true;
  return false;
}

export async function resolvePodiumConversationUid(input: {
  conversationUid?: string;
  contactUid?: string;
  phone?: string;
  email?: string;
}): Promise<string> {
  const stored = String(input.conversationUid || '').trim();
  if (stored) return stored;

  const snapshot = await fetchPodiumContactSnapshot(input);
  if (snapshot?.conversationUid) return snapshot.conversationUid;

  try {
    const locationUid = await resolvePodiumLocationUid();
    if (isBlockedPodiumLocation(locationUid) || isCurrentPodiumLocationBlocked()) return '';
    const conversations = await fetchPodiumConversationsForSync(locationUid);
    const match = conversations.find((conversation) => conversationMatchesContact(conversation, input));
    return match ? firstString(match.uid) : '';
  } catch (err) {
    console.warn('Podium conversation lookup skipped:', err instanceof Error ? err.message : err);
    return '';
  }
}

export class PodiumReadError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PodiumReadError';
    this.status = status;
  }
}

export interface PodiumPlumbingMessage {
  uid: string;
  body: string;
  createdAt: string;
  inbound: boolean;
}

export interface PodiumPlumbingCustomField {
  label: string;
  value: string;
}

export interface PodiumPlumbingReadResult {
  contactUid: string;
  conversationUid: string;
  locationUid: string;
  name: string;
  phone: string;
  email: string;
  extraPhones: string[];
  extraEmails: string[];
  address: string;
  properties: PodiumContactProperty[];
  customFields: PodiumPlumbingCustomField[];
  createdAt: string;
  messages: PodiumPlumbingMessage[];
  podiumUrl: string;
}

function unwrapPodiumRecord(payload: JsonRecord): JsonRecord {
  const data = asRecord(payload.data);
  return Object.keys(data).length > 0 ? data : payload;
}

async function podiumGetRecord(path: string): Promise<JsonRecord | null> {
  const result = await podiumApi(path);
  if (result.status === 404) return null;
  if (!result.ok) {
    throw new PodiumReadError(result.status >= 400 ? result.status : 502, podiumApiErrorMessage(result, path));
  }
  const record = unwrapPodiumRecord(result.json);
  return Object.keys(record).length > 0 ? record : null;
}

function locationUidFromRecord(record: JsonRecord | null | undefined): string {
  if (!record) return '';
  return firstString(record.locationUid, record.location_uid, asRecord(record.location).uid);
}

function assertPreferredPodiumReadLocation(locationUid: string, locationName = ''): void {
  if (
    isBlockedPodiumLocation({ uid: locationUid, name: locationName }) ||
    isCurrentPodiumLocationBlocked()
  ) {
    throw new PodiumReadError(409, BLOCKED_PODIUM_RECONNECT_ERROR);
  }
  if (locationUid && locationUid !== PREFERRED_PODIUM_LOCATION_UID) {
    throw new PodiumReadError(
      409,
      'Podium plumbing autofill is only available for the Monomoy Mechanical location.'
    );
  }
}

function customFieldsFromUnknown(value: unknown): PodiumPlumbingCustomField[] {
  const source = asRecord(value);
  const nested = asRecord(source.data);
  const record = Object.keys(nested).length > 0 ? nested : source;
  const fields: PodiumPlumbingCustomField[] = [];
  const seen = new Set<string>();
  const collections = [
    ...asArray(record.attributes),
    ...asArray(record.customFields),
    ...asArray(record.custom_fields),
    ...asArray(source.attributes),
  ];
  for (const item of collections.map(asRecord)) {
    const label = firstString(item.label, item.name, item.key);
    const rawValue = item.value ?? item.values ?? item.text;
    const value =
      typeof rawValue === 'string' || typeof rawValue === 'number'
        ? String(rawValue).trim()
        : addressFromUnknown(rawValue);
    if (!label || !value) continue;
    const key = `${label.toLowerCase()}::${value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fields.push({ label, value });
  }
  return fields;
}

function extraChannels(record: JsonRecord, mappedPhone: string, mappedEmail: string): {
  extraPhones: string[];
  extraEmails: string[];
} {
  const mapped = contactFromUnknown(record);
  const phones = asArray(record.phoneNumbers).map(contactChannelValue).filter(Boolean);
  const emails = asArray(record.emails).map(contactChannelValue).filter(Boolean);
  if (mapped.phone && !phones.includes(mapped.phone)) phones.unshift(mapped.phone);
  if (mapped.email && !emails.includes(mapped.email)) emails.unshift(mapped.email);
  return {
    extraPhones: phones.filter((phone) => phone && phone !== mappedPhone),
    extraEmails: emails.filter((email) => email && email !== mappedEmail),
  };
}

function messageBodyFromUnknown(message: JsonRecord): string {
  const direct = firstString(message.body, message.text, message.content);
  if (direct) return direct;
  for (const item of asArray(message.items).map(asRecord)) {
    const body = firstString(item.body, item.text, item.content);
    if (body) return body;
  }
  return '';
}

function messageLooksInbound(message: JsonRecord): boolean {
  const direction = firstString(message.direction, message.type, asRecord(message.sender).type).toLowerCase();
  if (direction.includes('out') || direction === 'user' || direction === 'employee') return false;
  if (direction.includes('in') || direction === 'contact' || direction === 'customer') return true;
  const sender = asRecord(message.sender);
  if (firstString(sender.userUid, sender.user_uid, message.userUid)) return false;
  return true;
}

function mapPodiumMessages(rows: JsonRecord[]): PodiumPlumbingMessage[] {
  return rows
    .map((row) => ({
      uid: firstString(row.uid, row.id),
      body: messageBodyFromUnknown(row),
      createdAt: firstString(row.createdAt, row.created_at, row.insertedAt),
      inbound: messageLooksInbound(row),
    }))
    .filter((row) => row.body);
}

async function fetchConversationMessages(conversationUid: string): Promise<PodiumPlumbingMessage[]> {
  const uid = conversationUid.trim();
  if (!uid) return [];
  try {
    const rows = await paginatePodium(podiumConversationMessagesPath(uid), 3);
    return mapPodiumMessages(rows).slice(0, 40);
  } catch (err) {
    console.warn(
      'Podium conversation messages skipped:',
      err instanceof Error ? err.message : err
    );
    return [];
  }
}

/**
 * Read-only Podium lookup for plumbing autofill.
 * Does not write to Podium, Sales CRM, or plumbing records.
 */
export async function readPodiumPlumbingSource(input: {
  conversationUid?: string;
  contactUid?: string;
  rawUid?: string;
  locationUid?: string;
}): Promise<PodiumPlumbingReadResult> {
  if (!isPodiumConnected()) {
    throw new PodiumReadError(409, 'Podium is not connected.');
  }
  if (isCurrentPodiumLocationBlocked()) {
    throw new PodiumReadError(409, BLOCKED_PODIUM_RECONNECT_ERROR);
  }

  const connectedLocationUid = await resolvePodiumLocationUid();
  assertPreferredPodiumReadLocation(connectedLocationUid);
  if (input.locationUid) {
    assertPreferredPodiumReadLocation(input.locationUid);
  }

  let conversationUid = String(input.conversationUid || '').trim();
  let contactUid = String(input.contactUid || '').trim();
  const rawUid = String(input.rawUid || '').trim();
  let conversation: JsonRecord | null = null;
  let contactRecord: JsonRecord | null = null;

  const tryConversation = async (uid: string): Promise<JsonRecord | null> => {
    if (!uid) return null;
    return podiumGetRecord(`/conversations/${encodeURIComponent(uid)}`);
  };
  const tryContact = async (identifier: string): Promise<JsonRecord | null> => {
    if (!identifier) return null;
    return podiumGetRecord(`/contacts/${encodeURIComponent(identifier)}`);
  };

  if (conversationUid) {
    conversation = await tryConversation(conversationUid);
  }
  if (!conversation && rawUid && !contactUid) {
    conversation = await tryConversation(rawUid);
    if (conversation) conversationUid = firstString(conversation.uid, rawUid);
  }
  if (conversation) {
    conversationUid = firstString(conversation.uid, conversationUid);
    contactUid =
      contactUid ||
      firstString(conversation.contactUid, asRecord(conversation.contact).uid);
    const conversationLocation = locationUidFromRecord(conversation);
    if (conversationLocation) assertPreferredPodiumReadLocation(conversationLocation);
  }

  if (contactUid) {
    contactRecord = await tryContact(contactUid);
  }
  if (!contactRecord && conversationUid) {
    contactRecord = await tryContact(conversationUid);
  }
  if (!contactRecord && rawUid) {
    contactRecord = await tryContact(rawUid);
    if (contactRecord && !contactUid) {
      contactUid = firstString(contactRecord.uid, rawUid);
    }
  }
  if (!conversation && contactUid) {
    const snapshot = await fetchPodiumContactSnapshot({ contactUid });
    if (snapshot?.conversationUid) {
      conversationUid = snapshot.conversationUid;
      conversation = await tryConversation(conversationUid);
      const conversationLocation = locationUidFromRecord(conversation);
      if (conversationLocation) assertPreferredPodiumReadLocation(conversationLocation);
    }
  }
  if (!conversationUid) {
    conversationUid = await resolvePodiumConversationUid({
      contactUid,
      conversationUid,
    });
    if (conversationUid && !conversation) {
      conversation = await tryConversation(conversationUid);
      const conversationLocation = locationUidFromRecord(conversation);
      if (conversationLocation) assertPreferredPodiumReadLocation(conversationLocation);
    }
  }

  const mappedFromConversation = conversation ? contactFromConversation(conversation) : null;
  const mappedFromContact = contactRecord ? contactFromUnknown(contactRecord) : null;
  contactUid =
    contactUid ||
    mappedFromContact?.uid ||
    mappedFromConversation?.uid ||
    '';

  const details = await fetchPodiumContactDetails({
    contactUid,
    conversationUid,
    phone: mappedFromContact?.phone || mappedFromConversation?.phone,
    email: mappedFromContact?.email || mappedFromConversation?.email,
  });

  const name = firstString(details?.name, mappedFromContact?.name, mappedFromConversation?.name);
  const phone = firstString(details?.phone, mappedFromContact?.phone, mappedFromConversation?.phone);
  const email = firstString(details?.email, mappedFromContact?.email, mappedFromConversation?.email);
  const properties = mergeContactProperties(
    details?.properties || [],
    mappedFromContact?.properties || [],
    mappedFromConversation?.properties || []
  );
  const address = firstString(
    details?.address,
    addressFromProperties(properties, mappedFromContact?.address || mappedFromConversation?.address || '')
  );
  const extras = extraChannels(contactRecord || conversation || {}, phone, email);
  const customFields = [
    ...customFieldsFromUnknown(contactRecord || {}),
    ...customFieldsFromUnknown(conversation || {}),
  ].filter((field, index, all) => {
    const key = `${field.label.toLowerCase()}::${field.value.toLowerCase()}`;
    return all.findIndex((item) => `${item.label.toLowerCase()}::${item.value.toLowerCase()}` === key) === index;
  });
  const messages = await fetchConversationMessages(conversationUid);
  const createdAt = firstString(conversation?.createdAt, conversation?.created_at, contactRecord?.createdAt);
  const locationUid =
    locationUidFromRecord(conversation) || connectedLocationUid || PREFERRED_PODIUM_LOCATION_UID;
  assertPreferredPodiumReadLocation(locationUid);

  if (!contactUid && !conversationUid && !name && !phone && !email) {
    throw new PodiumReadError(404, 'Could not find that Podium conversation or contact.');
  }

  const podiumUrl = conversationUid
    ? `https://app.podium.com/inbox/redirect-messages/${encodeURIComponent(conversationUid)}`
    : contactUid
      ? podiumContactUrl(contactUid)
      : '';

  return {
    contactUid,
    conversationUid,
    locationUid,
    name,
    phone,
    email,
    extraPhones: extras.extraPhones,
    extraEmails: extras.extraEmails,
    address,
    properties,
    customFields,
    createdAt,
    messages,
    podiumUrl,
  };
}

export const PODIUM_JOB_LINK_UNAVAILABLE_ERROR =
  "This is a Podium job link. Podium's API doesn't expose jobs to the app yet. Open the customer's conversation in Podium and paste that link instead.";

export interface PodiumJobReadResult {
  uid: string;
  contactUid: string;
  accountUid: string;
  propertyUid: string;
  conversationUid: string;
  locationUid: string;
  address: string;
  title: string;
  description: string;
  jobType: string;
  scheduledDate: string;
  notes: string;
  createdAt: string;
  endpoint: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
}

const JOB_CONTACT_LIST_MAX_PAGES = 10;

function recordsFromPodiumPayload(payload: JsonRecord): JsonRecord[] {
  if (Array.isArray(payload.data)) {
    return payload.data
      .map(asRecord)
      .filter((item) => Object.keys(item).length > 0);
  }
  const unwrapped = unwrapPodiumRecord(payload);
  return Object.keys(unwrapped).length > 0 ? [unwrapped] : [];
}

async function podiumGetProbe(path: string): Promise<{
  ok: boolean;
  status: number;
  record: JsonRecord | null;
  rows: JsonRecord[];
  payload: JsonRecord;
}> {
  const result = await podiumApi(path);
  const rows = recordsFromPodiumPayload(result.json);
  const record = rows[0] || (Object.keys(result.json).length > 0 ? result.json : null);
  return {
    ok: result.ok,
    status: result.status,
    record: result.ok ? record : null,
    rows: result.ok ? rows : [],
    payload: result.json,
  };
}

function logPodiumLookup(path: string, status: number, payload: JsonRecord): void {
  const data = payload.data;
  console.log('Podium job customer lookup', {
    path,
    status,
    topLevel: Object.keys(payload),
    data: Array.isArray(data) ? ['<array>'] : Object.keys(asRecord(data)),
    data0: Array.isArray(data) ? Object.keys(asRecord(data[0])) : [],
  });
}

function jobAddressFromRecord(record: JsonRecord): string {
  return (
    formatPodiumAddress(record.address) ||
    firstString(record.serviceAddress, record.propertyAddress, record.streetAddress)
  );
}

function dateOnlyFromUnknown(value: unknown): string {
  const raw = firstString(value);
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

async function readJobNotes(jobUid: string, locationUid: string): Promise<string> {
  const params = new URLSearchParams({ jobUid, limit: '20' });
  if (locationUid) params.set('locationUid', locationUid);
  try {
    const probe = await podiumGetProbe(`/fsm/job_notes?${params.toString()}`);
    if (!probe.ok) return '';
    const rows = probe.rows.length > 0 ? probe.rows : extractDataArray(probe.record || {});
    const notes = rows
      .map((row) => firstString(row.body, row.note, row.text, row.content, row.description))
      .filter(Boolean);
    if (notes.length > 0) return notes.join('\n');
    const single = firstString(probe.record?.body, probe.record?.note, probe.record?.text);
    return single;
  } catch (err) {
    console.warn('Podium job notes lookup skipped:', err instanceof Error ? err.message : err);
    return '';
  }
}

async function readJobScheduledDate(jobUid: string, locationUid: string): Promise<string> {
  const params = new URLSearchParams({ jobUid, limit: '20', order: 'asc' });
  if (locationUid) params.set('locationUid', locationUid);
  try {
    const probe = await podiumGetProbe(`/fsm/visits?${params.toString()}`);
    if (!probe.ok) return '';
    const visitRows = probe.rows.length > 0 ? probe.rows : extractDataArray(probe.record || {});
    for (const row of visitRows) {
      const date = dateOnlyFromUnknown(firstString(row.startAt, row.startsAt, row.scheduledAt, row.start));
      if (date) return date;
    }
    return '';
  } catch (err) {
    console.warn('Podium job visit lookup skipped:', err instanceof Error ? err.message : err);
    return '';
  }
}

function objectKeys(value: unknown): string[] {
  return Object.keys(asRecord(value));
}

function logPodiumJobShape(path: string, payload: JsonRecord): void {
  const unwrapped = unwrapPodiumRecord(payload);
  const nestedContact = asRecord(unwrapped.contact);
  const nestedCustomer = asRecord(unwrapped.customer);
  const nestedClient = asRecord(unwrapped.client);
  const firstContact = asRecord(asArray(unwrapped.contacts)[0]);
  console.log('Podium job response keys', {
    path,
    topLevel: Object.keys(payload),
    data: objectKeys(payload.data),
    unwrapped: Object.keys(unwrapped),
    contact: Object.keys(nestedContact),
    customer: Object.keys(nestedCustomer),
    client: Object.keys(nestedClient),
    contacts0: Object.keys(firstContact),
  });
}

function personNameFromRecord(record: JsonRecord): string {
  const first = firstString(record.firstName, record.first_name, record.givenName, record.given_name);
  const last = firstString(record.lastName, record.last_name, record.familyName, record.family_name);
  return firstString(
    record.name,
    record.fullName,
    record.full_name,
    record.contactName,
    record.customerName,
    record.displayName,
    [first, last].filter(Boolean).join(' ')
  );
}

function nestedJobPeople(record: JsonRecord): JsonRecord[] {
  const people: JsonRecord[] = [];
  const push = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) push(item);
      return;
    }
    const rec = asRecord(value);
    if (Object.keys(rec).length === 0) return;
    people.push(rec);
    push(rec.contact);
    push(rec.customer);
    push(rec.client);
  };
  const data = asRecord(record.data);
  for (const source of [record, data]) {
    if (Object.keys(source).length === 0) continue;
    push(source.contact);
    push(source.customer);
    push(source.client);
    push(source.contacts);
    push(source.customers);
    push(source.clients);
  }
  return people;
}

function contactFieldsFromJobRecord(record: JsonRecord): {
  contactUid: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
} {
  const mappedSelf = contactFromUnknown(record);
  let contactUid = firstString(
    record.contactUid,
    record.contact_uid,
    record.customerUid,
    record.customer_uid,
    mappedSelf.uid && mappedSelf.uid !== firstString(record.uid, record.jobUid) ? mappedSelf.uid : ''
  );
  let customerName = firstString(
    record.contactName,
    record.customerName,
    record.clientName
  );
  let customerPhone = firstString(record.contactPhone, record.customerPhone, record.phoneNumber, record.phone);
  let customerEmail = firstString(record.contactEmail, record.customerEmail, record.email);

  for (const person of nestedJobPeople(record)) {
    const mapped = contactFromUnknown(person);
    contactUid = contactUid || firstString(person.contactUid, person.uid, mapped.uid);
    customerName = customerName || personNameFromRecord(person) || mapped.name;
    customerPhone =
      customerPhone ||
      mapped.phone ||
      firstString(person.phoneNumber, person.phone, asArray(person.phoneNumbers)[0]);
    customerEmail = customerEmail || mapped.email || firstString(person.email, asArray(person.emails)[0]);
    const identifiers = asArray(person.identifiers).concat(asArray(person.channels));
    for (const item of identifiers) {
      const value = contactChannelValue(item);
      if (!customerPhone && /\d{7,}/.test(value)) customerPhone = value;
      if (!customerEmail && value.includes('@')) customerEmail = value;
    }
  }

  return { contactUid, customerName, customerPhone, customerEmail };
}

function uidFromUnknown(value: unknown): string {
  const direct = firstString(value);
  if (direct) return direct;
  const record = asRecord(value);
  return firstString(record.uid, record.id, record.accountUid, record.propertyUid, record.contactUid);
}

function uidFromRecord(record: JsonRecord, keys: string[]): string {
  for (const key of keys) {
    const uid = uidFromUnknown(record[key]);
    if (uid) return uid;
  }
  return '';
}

function jobFromUnknown(record: JsonRecord, endpoint: string): PodiumJobReadResult | null {
  const source = Object.keys(asRecord(record.data)).length > 0 && !record.uid ? asRecord(record.data) : record;
  const uid = firstString(source.uid, source.id, source.jobUid, record.uid, record.jobUid);
  const contact = contactFieldsFromJobRecord(source);
  if (
    !uid &&
    !contact.contactUid &&
    !jobAddressFromRecord(source) &&
    !firstString(source.description, source.title)
  ) {
    return null;
  }
  return {
    uid,
    contactUid: contact.contactUid,
    accountUid:
      uidFromRecord(source, ['accountUid', 'account_uid', 'account']) ||
      uidFromRecord(record, ['accountUid', 'account_uid', 'account']),
    propertyUid:
      uidFromRecord(source, ['propertyUid', 'property_uid', 'property']) ||
      uidFromRecord(record, ['propertyUid', 'property_uid', 'property']),
    conversationUid: '',
    locationUid: locationUidFromRecord(source) || locationUidFromRecord(record),
    address: jobAddressFromRecord(source) || jobAddressFromRecord(record),
    title: firstString(source.title, record.title),
    description: firstString(source.description, source.jobDescription, source.summary, record.description),
    jobType: firstString(
      source.jobType,
      asRecord(source.jobType).name,
      source.jobTypeName,
      record.jobTypeName
    ),
    scheduledDate: dateOnlyFromUnknown(
      firstString(source.scheduledDate, source.startAt, source.startsAt, source.appointmentAt)
    ),
    notes: firstString(source.notes, source.note, record.notes, record.note),
    createdAt: firstString(source.createdAt, source.created_at, record.createdAt),
    endpoint,
    customerName: contact.customerName,
    customerPhone: contact.customerPhone,
    customerEmail: contact.customerEmail,
  };
}

function jobCustomerFieldsComplete(job: PodiumJobReadResult): boolean {
  return Boolean(job.customerName && job.customerPhone && job.customerEmail);
}

function linkedContactUidsFromRecord(record: JsonRecord): string[] {
  const uids = [
    firstString(record.primaryContactUid, record.primary_contact_uid),
    firstString(record.invoiceBillToContactUid, record.estimateBillToContactUid),
    ...asArray(record.contactUids).map((item) => firstString(item, asRecord(item).contactUid, asRecord(item).uid)),
    ...asArray(record.contacts).map((item) =>
      firstString(asRecord(item).contactUid, asRecord(item).uid, item)
    ),
  ];
  return uids.filter(Boolean).filter((uid, index, all) => all.indexOf(uid) === index);
}

function localSyncedPodiumContact(contactUid: string): {
  name: string;
  phone: string;
  email: string;
  conversationUid: string;
} | null {
  const uid = contactUid.trim();
  if (!uid) return null;
  for (const collection of ['salesLeads', 'plumbingLeads'] as const) {
    const row = listDocs(collection).find(
      (item) => String(item.data.podiumContactUid || item.data.contactUid || '').trim() === uid
    );
    if (!row) continue;
    const mapped = {
      name: firstString(row.data.customerName, row.data.name),
      phone: firstString(row.data.customerPhone, row.data.phone),
      email: firstString(row.data.customerEmail, row.data.email),
      conversationUid: firstString(row.data.podiumConversationUid, row.data.conversationUid),
    };
    if (mapped.name || mapped.phone || mapped.email || mapped.conversationUid) return mapped;
  }
  const estimate = listEstimates().find((row) => String(row.data.podiumContactUid || '').trim() === uid);
  if (!estimate) return null;
  const mapped = {
    name: firstString(estimate.data.customerName, estimate.data.name),
    phone: firstString(estimate.data.customerPhone, estimate.data.phone),
    email: firstString(estimate.data.customerEmail, estimate.data.email),
    conversationUid: firstString(estimate.data.podiumConversationUid, estimate.data.conversationUid),
  };
  return mapped.name || mapped.phone || mapped.email || mapped.conversationUid ? mapped : null;
}

function contactRecordMatchesUid(record: JsonRecord, contactUid: string): boolean {
  const mapped = contactFromUnknown(record);
  return [mapped.uid, firstString(record.uid, record.id, record.contactUid)].includes(contactUid);
}

function propertyContactUid(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  const record = asRecord(value);
  return firstString(record.uid, record.contactUid, record.contact_uid, record.id);
}

function pickPropertyContact(contacts: unknown[], contactUid: string): unknown {
  if (contactUid) {
    const matched = contacts.find((item) => propertyContactUid(item) === contactUid);
    if (matched) return matched;
  }
  const primary = contacts.find((item) => {
    const record = asRecord(item);
    const role = firstString(record.role, record.type, record.kind).toLowerCase();
    return record.primary === true || record.isPrimary === true || role === 'primary' || role === 'owner';
  });
  return primary || contacts[0];
}

function recentContactsUpdatedAt(createdAt: string): string {
  const parsed = Date.parse(createdAt);
  const base = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(base - 2 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function contactListLooksOldestFirst(rows: JsonRecord[]): boolean {
  const uids = rows.map((row) => firstString(row.uid, row.id)).filter(Boolean);
  if (uids.length < 2) return false;
  return uids[0] < uids[uids.length - 1];
}

async function findPodiumContactInList(
  contactUid: string,
  locationUid: string,
  createdAt = ''
): Promise<JsonRecord | null> {
  const uid = contactUid.trim();
  if (!uid) return null;
  const withLocation = new URLSearchParams({ limit: '100' });
  if (locationUid) withLocation.set('locationUid', locationUid);
  const updatedAt = recentContactsUpdatedAt(createdAt);
  const attempts = [
    `/contacts?${withLocation.toString()}&sort=-createdAt`,
    `/contacts?${withLocation.toString()}&order=desc`,
    `/contacts?limit=100&updated_at=${encodeURIComponent(updatedAt)}`,
    `/contacts?${withLocation.toString()}`,
    '/contacts?limit=100',
  ].filter((path, index, all) => all.indexOf(path) === index);

  for (const path of attempts) {
    let cursor = '';
    let pathWorked = false;
    for (let page = 0; page < JOB_CONTACT_LIST_MAX_PAGES; page += 1) {
      const url = cursor ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : path;
      try {
        const result = await podiumApi(url);
        logPodiumLookup(url, result.status, result.json);
        if (!result.ok) {
          if (!pathWorked) break;
          return null;
        }
        pathWorked = true;
        const rows = extractDataArray(result.json);
        const match = rows.find((row) => contactRecordMatchesUid(row, uid));
        if (match) {
          console.log('Podium job contact list match', {
            path: url,
            page: page + 1,
            contactUid: uid,
            keys: Object.keys(match),
          });
          return match;
        }
        if (page === 0 && contactListLooksOldestFirst(rows) && !path.includes('updated_at=')) {
          console.log('Podium job contact list is oldest-first; trying next list strategy', {
            path,
            contactUid: uid,
            firstUid: firstString(rows[0]?.uid, rows[0]?.id),
            lastUid: firstString(rows[rows.length - 1]?.uid, rows[rows.length - 1]?.id),
          });
          break;
        }
        const next = nextCursor(result.json);
        if (!next || rows.length === 0) break;
        cursor = next;
      } catch (err) {
        console.warn(
          `Podium job contact list skipped for GET ${url}:`,
          err instanceof Error ? err.message : err
        );
        if (!pathWorked) break;
        return null;
      }
    }
    if (pathWorked) {
      console.log('Podium job contact list exhausted', { contactUid: uid, path });
    }
  }
  return null;
}

async function hydrateJobCustomerFields(job: PodiumJobReadResult): Promise<PodiumJobReadResult> {
  const contactUid = job.contactUid.trim();
  const accountUid = job.accountUid.trim();
  const propertyUid = job.propertyUid.trim();
  console.log('Podium job customer identifiers', {
    jobUid: job.uid,
    contactUid: contactUid || null,
    accountUid: accountUid || null,
    propertyUid: propertyUid || null,
    accountUidPresent: Boolean(accountUid),
  });

  const applyRecord = (record: JsonRecord, fallbackUid = '') => {
    const mapped = contactFromUnknown(record);
    const nested = contactFieldsFromJobRecord(record);
    const personName = mapped.name || personNameFromRecord(record) || nested.customerName;
    const looksLikePerson = Boolean(
      mapped.phone ||
        mapped.email ||
        nested.customerPhone ||
        nested.customerEmail ||
        record.firstName ||
        record.phoneNumbers ||
        record.phones ||
        record.channels
    );
    if (personName && (!job.customerName || looksLikePerson)) {
      job.customerName = personName;
    }
    if ((mapped.phone || nested.customerPhone) && !job.customerPhone) {
      job.customerPhone = mapped.phone || nested.customerPhone;
    }
    if ((mapped.email || nested.customerEmail) && !job.customerEmail) {
      job.customerEmail = mapped.email || nested.customerEmail;
    }
    const conversationUid = conversationUidFromContact(record);
    if (conversationUid && !job.conversationUid) job.conversationUid = conversationUid;
    if (!looksLikePerson && !fallbackUid) return;
    const nextContactUid = firstString(
      nested.contactUid && nested.contactUid !== job.accountUid && nested.contactUid !== job.propertyUid
        ? nested.contactUid
        : '',
      mapped.uid &&
        mapped.uid !== job.accountUid &&
        mapped.uid !== job.propertyUid &&
        mapped.uid !== job.uid
        ? mapped.uid
        : '',
      fallbackUid
    );
    if (nextContactUid) job.contactUid = nextContactUid;
  };

  const lookup = async (path: string): Promise<{ status: number; rows: JsonRecord[]; payload: JsonRecord }> => {
    try {
      const probe = await podiumGetProbe(path);
      logPodiumLookup(path, probe.status, probe.payload);
      if (!probe.ok) return { status: probe.status, rows: [], payload: probe.payload };
      return {
        status: probe.status,
        rows: probe.rows.length > 0 ? probe.rows : probe.record ? [probe.record] : [],
        payload: probe.payload,
      };
    } catch (err) {
      console.warn(`Podium job customer lookup skipped for GET ${path}:`, err instanceof Error ? err.message : err);
      return { status: 0, rows: [], payload: {} };
    }
  };

  let resolvedAccountUid = accountUid;

  if (propertyUid) {
    const property = await lookup(`/fsm/properties/${encodeURIComponent(propertyUid)}`);
    const propertyRecord = asRecord(property.rows[0] || property.payload);
    const propertyContacts = asArray(propertyRecord.contacts);
    const firstContact = propertyContacts[0];
    console.log('Podium job property lookup keys', {
      propertyUid,
      status: property.status,
      keys: Object.keys(propertyRecord),
      contactCount: propertyContacts.length,
      contacts0Keys: Object.keys(asRecord(firstContact)),
      contacts0Type: firstContact == null ? null : typeof firstContact,
    });
    if (propertyContacts.length > 0 && typeof firstContact !== 'object') {
      console.log('Podium job property contacts are uid-only', {
        propertyUid,
        contactCount: propertyContacts.length,
        firstType: typeof firstContact,
      });
    }
    const propertyAccountUid = uidFromRecord(propertyRecord, ['accountUid', 'account_uid', 'account']);
    if (propertyAccountUid && !resolvedAccountUid) {
      resolvedAccountUid = propertyAccountUid;
      job.accountUid = propertyAccountUid;
    }
    const picked = pickPropertyContact(propertyContacts, contactUid);
    if (picked && typeof picked === 'object') {
      applyRecord(asRecord(picked), contactUid || propertyContactUid(picked));
    } else if (typeof picked === 'string' && picked && !job.contactUid) {
      job.contactUid = picked;
    }
  }

  if (resolvedAccountUid) {
    const account = await lookup(`/fsm/accounts/${encodeURIComponent(resolvedAccountUid)}`);
    const accountRecord = asRecord(account.rows[0] || account.payload);
    console.log('Podium job account lookup keys', {
      accountUid: resolvedAccountUid,
      status: account.status,
      keys: Object.keys(accountRecord),
      contacts0Keys: Object.keys(asRecord(asArray(accountRecord.contacts)[0])),
    });
    const accountName = personNameFromRecord(accountRecord);
    if (accountName && !job.customerName) job.customerName = accountName;
    const accountContacts = asArray(accountRecord.contacts);
    const pickedAccountContact = pickPropertyContact(accountContacts, contactUid || job.contactUid);
    if (pickedAccountContact && typeof pickedAccountContact === 'object') {
      applyRecord(asRecord(pickedAccountContact), contactUid || propertyContactUid(pickedAccountContact));
    }
    if (!jobCustomerFieldsComplete(job)) {
      const nestedContacts = await lookup(`/fsm/accounts/${encodeURIComponent(resolvedAccountUid)}/contacts`);
      const pickedNested = pickPropertyContact(nestedContacts.rows, contactUid || job.contactUid);
      if (pickedNested && typeof pickedNested === 'object') {
        applyRecord(asRecord(pickedNested), contactUid || propertyContactUid(pickedNested));
      }
    }
  } else {
    console.log('Podium job accountUid missing; skipped GET /fsm/accounts/{accountUid}');
  }

  if ((job.customerPhone || job.customerEmail) && (!job.conversationUid || !jobCustomerFieldsComplete(job))) {
    const identifiers = [
      normalizePhoneForPodium(job.customerPhone),
      job.customerPhone.trim(),
      job.customerEmail.trim(),
    ].filter((value, index, all) => value && all.indexOf(value) === index);
    for (const identifier of identifiers) {
      const contact = await lookup(`/contacts/${encodeURIComponent(identifier)}`);
      if (contact.rows[0]) {
        applyRecord(contact.rows[0], contactUid || job.contactUid);
        if (job.conversationUid || jobCustomerFieldsComplete(job)) break;
      }
    }
  }

  if (contactUid && !jobCustomerFieldsComplete(job)) {
    const local = localSyncedPodiumContact(contactUid);
    console.log('Podium job local contact lookup', {
      contactUid,
      found: Boolean(local),
      hasName: Boolean(local?.name),
      hasPhone: Boolean(local?.phone),
      hasEmail: Boolean(local?.email),
      hasConversationUid: Boolean(local?.conversationUid),
    });
    if (local) {
      if (local.name && !job.customerName) job.customerName = local.name;
      if (local.phone && !job.customerPhone) job.customerPhone = local.phone;
      if (local.email && !job.customerEmail) job.customerEmail = local.email;
      if (local.conversationUid && !job.conversationUid) job.conversationUid = local.conversationUid;
    }
  }

  if (contactUid && !jobCustomerFieldsComplete(job)) {
    const listed = await findPodiumContactInList(contactUid, job.locationUid, job.createdAt);
    if (listed) applyRecord(listed, contactUid);
  }

  if (contactUid) {
    const accountsByContact = await lookup(`/fsm/accounts?contactUid=${encodeURIComponent(contactUid)}`);
    const firstAccount = asRecord(
      Array.isArray(accountsByContact.payload.data)
        ? accountsByContact.payload.data[0]
        : accountsByContact.rows[0]
    );
    console.log('Podium job accounts-by-contact first item keys', {
      contactUid,
      status: accountsByContact.status,
      firstItemKeys: Object.keys(firstAccount),
      itemCount: Array.isArray(accountsByContact.payload.data)
        ? accountsByContact.payload.data.length
        : accountsByContact.rows.length,
    });
    if (!jobCustomerFieldsComplete(job)) {
      for (const row of accountsByContact.rows) applyRecord(row);
    }
  }

  return job;
}

/**
 * Read-only Podium job lookup for plumbing autofill.
 * Tries the documented FSM job endpoint first, then other GET candidates.
 */
export async function readPodiumJobForPlumbing(jobUid: string): Promise<PodiumJobReadResult> {
  const uid = jobUid.trim();
  if (!uid) {
    throw new PodiumReadError(400, PODIUM_JOB_LINK_UNAVAILABLE_ERROR);
  }
  if (!isPodiumConnected()) {
    throw new PodiumReadError(409, 'Podium is not connected.');
  }
  if (isCurrentPodiumLocationBlocked()) {
    throw new PodiumReadError(409, BLOCKED_PODIUM_RECONNECT_ERROR);
  }
  const connectedLocationUid = await resolvePodiumLocationUid();
  assertPreferredPodiumReadLocation(connectedLocationUid);

  const candidates = [
    `/fsm/jobs/${encodeURIComponent(uid)}`,
    `/jobs/${encodeURIComponent(uid)}`,
    `/hvac/jobs/${encodeURIComponent(uid)}`,
    `/service_jobs/${encodeURIComponent(uid)}`,
    `/appointments/${encodeURIComponent(uid)}`,
  ];

  let job: PodiumJobReadResult | null = null;
  for (const path of candidates) {
    try {
      const result = await podiumApi(path);
      if (!result.ok) continue;
      logPodiumJobShape(path, result.json);
      const record = unwrapPodiumRecord(result.json);
      const mapped = jobFromUnknown(Object.keys(record).length > 0 ? record : result.json, path);
      if (!mapped) continue;
      job = mapped;
      console.log(`Podium job lookup succeeded with GET ${path}`);
      break;
    } catch (err) {
      console.warn(`Podium job lookup skipped for GET ${path}:`, err instanceof Error ? err.message : err);
    }
  }

  if (!job) {
    throw new PodiumReadError(404, PODIUM_JOB_LINK_UNAVAILABLE_ERROR);
  }
  if (job.locationUid) assertPreferredPodiumReadLocation(job.locationUid);

  const extraNotes = await readJobNotes(job.uid || uid, job.locationUid || connectedLocationUid);
  const visitDate = job.scheduledDate || (await readJobScheduledDate(job.uid || uid, job.locationUid || connectedLocationUid));
  const hydrated = await hydrateJobCustomerFields({
    ...job,
    uid: job.uid || uid,
    notes: [job.notes, extraNotes].filter(Boolean).join('\n'),
    scheduledDate: visitDate,
  });
  return hydrated;
}

export async function createPodiumConversationNote(
  conversationUid: string,
  body: string,
  senderName: string
): Promise<{ uid: string }> {
  const uid = conversationUid.trim();
  const noteBody = body.trim();
  const noteSender = senderName.trim() || 'Monomoy Mechanical';
  if (!uid) {
    throw new Error('Podium conversation uid is required.');
  }
  if (!noteBody) {
    throw new Error('Podium conversation note body is required.');
  }
  podiumWriteGuard();
  const locationUid = await resolvePodiumLocationUid();
  assertPodiumLocationAllowed(locationUid, locationNameForUid(locationUid));
  const path = `/conversations/${encodeURIComponent(uid)}/notes`;
  const result = await podiumApi(path, {
    method: 'POST',
    body: JSON.stringify({ body: noteBody, senderName: noteSender }),
  });
  if (!result.ok) {
    throw new Error(podiumApiErrorMessage(result, path));
  }
  return { uid: extractUid(result.json) };
}

function isoOrNull(ms: number): string | null {
  return ms > 0 ? new Date(ms).toISOString() : null;
}

function connectionStatus(connection: PodiumConnectionRow | null): {
  connected: boolean;
  webhookStatus: string;
} {
  const connected = Boolean(connection?.accessToken || connection?.refreshToken);
  if (!connected) {
    return { connected: false, webhookStatus: 'unregistered' };
  }
  return {
    connected: true,
    webhookStatus: connection?.webhookStatus || (connection?.webhookUid ? 'registered' : 'unregistered'),
  };
}

export function buildPodiumStatus(req: Request) {
  const configured = isPodiumConfigured();
  const connection = getPodiumConnection();
  const { connected, webhookStatus } = connectionStatus(connection);
  const recentEvents = listRecentPodiumWebhookEvents(20).map((event) => ({
    id: event.id,
    eventType: event.eventType,
    receivedAt: new Date(event.receivedAt).toISOString(),
    processed: event.processed,
    leadId: event.leadId || null,
    leadCollection: event.leadCollection || null,
  }));
  const syncedLeads = listDocs('salesLeads')
    .filter((row) => String(row.data.source || '') === 'Podium' || String(row.data.podiumContactUid || ''))
    .sort((a, b) => String(b.data.updatedAt || '').localeCompare(String(a.data.updatedAt || '')))
    .slice(0, 20)
    .map((row) => ({
      id: row.id,
      customerName: String(row.data.customerName || ''),
      customerPhone: String(row.data.customerPhone || ''),
      customerEmail: String(row.data.customerEmail || ''),
      podiumContactUid: String(row.data.podiumContactUid || ''),
      updatedAt: String(row.data.updatedAt || ''),
    }));

  let statusLabel: 'Not configured' | 'Ready to connect' | 'Connected' = 'Not configured';
  if (configured && connected) statusLabel = 'Connected';
  else if (configured) statusLabel = 'Ready to connect';

  return {
    configured,
    connected,
    statusLabel,
    locationUid: getPodiumLocationUid(),
    locationName: locationNameForUid(getPodiumLocationUid()),
    blockedLocation: isCurrentPodiumLocationBlocked(),
    webhookStatus,
    webhookUid: connection?.webhookUid || null,
    webhookError: connection?.webhookError || null,
    lastSyncAt: isoOrNull(connection?.lastSyncAt || 0),
    lastSyncContactsScanned: Number(getMeta('podium_last_contact_sync_scanned') || '0') || 0,
    lastSyncContactsKept: Number(getMeta('podium_last_contact_sync_kept') || '0') || 0,
    lastSyncMessage: getMeta('podium_last_contact_sync_message') || null,
    recentEventCount: countPodiumWebhookEvents(),
    redirectUri: podiumRedirectUri(req),
    webhookUrl: podiumWebhookUrl(req),
    scopes: [...PODIUM_OAUTH_SCOPES],
    grantedScopes: parseScopeList(connection?.scopes),
    hasReadProducts: parseScopeList(connection?.scopes).includes('read_products'),
    hasReadFsmCustomers: parseScopeList(connection?.scopes).includes('read_fsm_customers'),
    eventTypes: webhookEventsForScopes(
      parseScopeList(connection?.scopes).length > 0
        ? parseScopeList(connection?.scopes)
        : [...PODIUM_OAUTH_SCOPES]
    ),
    requestedEventTypes: [...PODIUM_WEBHOOK_EVENT_TYPES],
    pricebookCount: countPricebookItems(false),
    pricebookLastSyncAt: getMeta('pricebook_last_sync_at') || null,
    pricebookLastSyncError: getMeta('pricebook_last_sync_error') || null,
    estimateContactFields: enabledPodiumEstimateFieldLabels(),
    ...getPodiumSyncProgress(),
    ...podiumLeadIntakeStatus(),
    recentEvents,
    syncedLeads,
  };
}

function webhookEventIsBlankUnknown(eventType: string, extracted: {
  contactUid: string;
  name: string;
  phone: string;
  email: string;
}): boolean {
  const blank =
    !extracted.contactUid.trim() &&
    !extracted.name.trim() &&
    !extracted.phone.trim() &&
    !extracted.email.trim();
  if (!blank) return false;
  const type = eventType.trim().toLowerCase();
  return !type || type === 'unknown';
}

function appRedirect(req: Request, params: Record<string, string>): string {
  const url = new URL('/', `${resolveAppBaseUrl(req)}/`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export function registerPodiumRoutes(app: Express): void {
  app.get('/api/podium/lead-intake', (_req, res) => {
    res.json(podiumLeadIntakeStatus());
  });

  app.post('/api/podium/lead-intake', (req, res) => {
    const body = asRecord(req.body);
    let paused: boolean | null = null;
    if (typeof body.paused === 'boolean') paused = body.paused;
    else if (typeof body.bringPodiumLeadsIntoSalesCrm === 'boolean') {
      paused = !body.bringPodiumLeadsIntoSalesCrm;
    } else if (typeof body.podiumLeadIntakePaused === 'boolean') {
      paused = body.podiumLeadIntakePaused;
    }
    if (paused === null) {
      sendError(res, 400, 'Provide paused or bringPodiumLeadsIntoSalesCrm as a boolean.');
      return;
    }
    setPodiumLeadIntakePaused(paused);
    res.json({ ok: true, ...podiumLeadIntakeStatus() });
  });

  app.post('/api/podium/custom-fields/remove-disabled', async (req, res) => {
    const body = asRecord(req.body);
    if (firstString(body.confirm) !== PODIUM_REMOVE_DISABLED_FIELDS_CONFIRM) {
      sendError(res, 400, 'Provide confirm: "DELETE_PODIUM_ESTIMATE_FIELDS".');
      return;
    }
    const dryRun = body.dryRun === true;
    try {
      const result = await removeDisabledPodiumEstimateFieldDefinitions({ dryRun });
      res.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to remove disabled Podium estimate fields.';
      const status = message === BLOCKED_PODIUM_RECONNECT_ERROR ? 409 : 502;
      sendError(res, status, message);
    }
  });

  app.get('/api/podium/status', async (req, res) => {
    try {
      if (getPodiumConnection()?.refreshToken || getPodiumConnection()?.accessToken) {
        await resolvePodiumLocationUid();
      }
    } catch (err) {
      console.warn(
        'Podium status location discovery skipped:',
        err instanceof Error ? err.message : err
      );
    }
    res.json(buildPodiumStatus(req));
  });

  app.get('/api/podium/auth', (req, res) => {
    if (!isPodiumConfigured()) {
      res.redirect(appRedirect(req, { podium: 'error', reason: 'not_configured' }));
      return;
    }
    const state = crypto.randomBytes(24).toString('hex');
    savePodiumOauthState(state);
    const authorize = new URL(PODIUM_AUTHORIZE_URL);
    authorize.searchParams.set('client_id', getPodiumClientId());
    authorize.searchParams.set('redirect_uri', podiumRedirectUri(req));
    authorize.searchParams.set('scope', PODIUM_OAUTH_SCOPES.join(' '));
    authorize.searchParams.set('state', state);
    res.redirect(authorize.toString());
  });

  app.get('/api/podium/callback', async (req, res) => {
    try {
      const error = firstString(req.query.error);
      if (error) {
        res.redirect(
          appRedirect(req, {
            podium: 'error',
            reason: firstString(req.query.error_description, error).slice(0, 180),
          })
        );
        return;
      }
      const code = firstString(req.query.code);
      const state = firstString(req.query.state);
      if (!code || !consumePodiumOauthState(state)) {
        res.redirect(appRedirect(req, { podium: 'error', reason: 'invalid_state' }));
        return;
      }
      if (!isPodiumConfigured()) {
        res.redirect(appRedirect(req, { podium: 'error', reason: 'not_configured' }));
        return;
      }
      const tokenPayload = await exchangeToken({
        client_id: getPodiumClientId(),
        client_secret: getPodiumClientSecret(),
        redirect_uri: podiumRedirectUri(req),
        grant_type: 'authorization_code',
        code,
      });
      const accessToken = firstString(tokenPayload.access_token);
      const refreshToken = firstString(tokenPayload.refresh_token);
      if (!accessToken) {
        res.redirect(appRedirect(req, { podium: 'error', reason: 'token_exchange_failed' }));
        return;
      }
      let discoveredLocations: PodiumLocation[] = [];
      try {
        discoveredLocations = await fetchPodiumLocationsWithAccessToken(accessToken);
      } catch (err) {
        console.warn(
          'Podium location discovery after OAuth failed:',
          err instanceof Error ? err.message : err
        );
        res.redirect(
          appRedirect(req, {
            podium: 'error',
            reason: (err instanceof Error ? err.message : 'location_discovery_failed').slice(0, 240),
          })
        );
        return;
      }
      const selectedLocation = selectPreferredPodiumLocation(discoveredLocations);
      if (!selectedLocation) {
        const stored = getPodiumConnection();
        if (
          stored &&
          isBlockedPodiumLocation({
            uid: stored.locationUid,
            name: locationNameForUid(stored.locationUid, discoveredLocations),
          })
        ) {
          clearPodiumConnection();
        } else if (stored?.locationUid && isBlockedPodiumLocation(stored.locationUid)) {
          savePodiumConnection({ locationUid: '' });
        }
        res.redirect(
          appRedirect(req, {
            podium: 'error',
            reason: BLOCKED_PODIUM_OAUTH_ERROR,
          })
        );
        return;
      }
      savePodiumConnection({
        accessToken,
        refreshToken,
        expiresAt: tokenExpiryMs(tokenPayload, accessToken),
        locationUid: selectedLocation.uid,
        connectedAt: Date.now(),
        scopes: firstString(tokenPayload.scope) || PODIUM_OAUTH_SCOPES.join(' '),
        tokenType: firstString(tokenPayload.token_type) || 'Bearer',
        webhookStatus: 'pending',
        webhookError: '',
      });
      try {
        await registerPodiumWebhook(req);
      } catch (err) {
        savePodiumConnection({
          webhookStatus: 'error',
          webhookError: (err instanceof Error ? err.message : 'Webhook registration failed.').slice(
            0,
            300
          ),
        });
      }
      const webhook = getPodiumConnection();
      res.redirect(
        appRedirect(req, {
          podium: webhook?.webhookStatus === 'registered' ? 'connected' : 'connected_webhook_pending',
        })
      );
    } catch (err) {
      console.error('Podium OAuth callback failed:', err instanceof Error ? err.message : err);
      res.redirect(
        appRedirect(req, {
          podium: 'error',
          reason: (err instanceof Error ? err.message : 'oauth_failed').slice(0, 240),
        })
      );
    }
  });

  app.get('/api/podium/locations', async (_req, res) => {
    try {
      if (!isPodiumConfigured()) {
        sendError(res, 400, 'Podium client credentials are not configured.');
        return;
      }
      if (!isPodiumConnected()) {
        sendError(res, 400, 'Connect Podium before listing locations.');
        return;
      }
      const result = await listPodiumLocations(true);
      res.json(result);
    } catch (err) {
      console.error('Podium locations lookup failed:', err instanceof Error ? err.message : err);
      sendError(res, 502, err instanceof Error ? err.message : 'Unable to load Podium locations.');
    }
  });

  app.post('/api/podium/location', async (req, res) => {
    try {
      if (!isPodiumConfigured()) {
        sendError(res, 400, 'Podium client credentials are not configured.');
        return;
      }
      if (!isPodiumConnected()) {
        sendError(res, 400, 'Connect Podium before switching locations.');
        return;
      }
      const locationUid = firstString(asRecord(req.body).locationUid);
      if (isBlockedPodiumLocation(locationUid)) {
        sendError(res, 400, BLOCKED_PODIUM_LOCATION_REJECT_ERROR);
        return;
      }
      const result = await switchPodiumLocation(req, locationUid);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to switch Podium location.';
      const status = /required|not available|Connect Podium|blocked Test Location A/i.test(message)
        ? 400
        : 502;
      sendError(res, status, message);
    }
  });

  app.get('/api/podium/contacts/search', async (req, res) => {
    try {
      const q = firstString(req.query.q);
      const result = await searchLocalAndPodiumContacts(q);
      res.json(result);
    } catch (err) {
      console.error('Podium contact search failed:', err instanceof Error ? err.message : err);
      sendError(res, 502, err instanceof Error ? err.message : 'Podium contact search failed.');
    }
  });

  app.get('/api/podium/contacts/:uid', async (req, res) => {
    try {
      const uid = firstString(req.params.uid);
      if (!uid) {
        sendError(res, 400, 'Podium contact uid is required.');
        return;
      }
      const customer = await hydratePodiumContactByUid(uid);
      if (!customer) {
        sendError(res, 404, 'Podium contact was not found.');
        return;
      }
      res.json({ customer });
    } catch (err) {
      console.error('Podium contact hydrate failed:', err instanceof Error ? err.message : err);
      sendError(res, 502, err instanceof Error ? err.message : 'Unable to hydrate this Podium contact.');
    }
  });

  app.post('/api/podium/sync', async (req, res) => {
    try {
      if (!isPodiumConfigured()) {
        sendError(res, 400, 'Podium client credentials are not configured.');
        return;
      }
      if (!getPodiumConnection()?.refreshToken && !getPodiumConnection()?.accessToken) {
        sendError(res, 400, 'Connect Podium before syncing contacts and messages.');
        return;
      }
      const wait = firstString(req.query.wait) === '1';
      if (wait) {
        const result = await syncPodiumIntoDispatchFlow();
        res.json({
          ok: true,
          started: false,
          ...result,
          ...getPodiumSyncProgress(),
          lastSyncAt: isoOrNull(getPodiumConnection()?.lastSyncAt || 0),
        });
        return;
      }
      const progress = startPodiumContactSync();
      res.json({
        ok: true,
        started: true,
        contactsProcessed: progress.syncContactsProcessed,
        contactsScanned: progress.syncContactsScanned,
        conversationsProcessed: progress.syncConversationsProcessed,
        leadsCreated: progress.syncLeadsCreated,
        leadsUpdated: progress.syncLeadsUpdated,
        message: progress.syncMessage,
        lastSyncAt: isoOrNull(getPodiumConnection()?.lastSyncAt || 0),
        ...progress,
      });
    } catch (err) {
      console.error('Podium sync failed:', err instanceof Error ? err.message : err);
      sendError(res, 502, err instanceof Error ? err.message : 'Podium sync failed.');
    }
  });

  app.post('/api/podium/register-webhook', async (req, res) => {
    try {
      if (!isPodiumConfigured()) {
        sendError(res, 400, 'Podium client credentials are not configured.');
        return;
      }
      if (!getPodiumConnection()?.refreshToken && !getPodiumConnection()?.accessToken) {
        sendError(res, 400, 'Connect Podium before registering webhooks.');
        return;
      }
      const result = await registerPodiumWebhook(req);
      if (!result.ok) {
        sendError(res, 502, result.error || 'Webhook registration failed.');
        return;
      }
      res.json({
        ok: true,
        webhookStatus: getPodiumConnection()?.webhookStatus || 'registered',
        webhookUid: getPodiumConnection()?.webhookUid || null,
        eventTypes: result.eventTypes,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Webhook registration failed.';
      savePodiumConnection({
        webhookStatus: 'error',
        webhookError: message.slice(0, 300),
      });
      sendError(res, 502, message);
    }
  });

  app.post('/api/podium/disconnect', (_req, res) => {
    clearPodiumConnection();
    res.json({ ok: true, connected: false });
  });

  app.post('/api/podium/webhook', (req, res) => {
    try {
      const podiumReq = req as PodiumRequest;
      const rawBody = podiumReq.rawBody
        ? podiumReq.rawBody.toString('utf8')
        : typeof req.body === 'string'
          ? req.body
          : req.body && typeof req.body === 'object'
            ? JSON.stringify(req.body)
            : '';
      if (!rawBody.trim()) {
        sendError(res, 400, 'Webhook body is missing.');
        return;
      }
      const signature = verifyPodiumSignature(podiumReq, rawBody);
      if (!signature.ok) {
        sendError(res, 401, signature.error || 'Invalid Podium webhook signature.');
        return;
      }
      let payload: JsonRecord;
      try {
        payload = asRecord(JSON.parse(rawBody) as unknown);
      } catch {
        sendError(res, 400, 'Webhook body must be valid JSON.');
        return;
      }
      if (Object.keys(payload).length === 0) {
        sendError(res, 400, 'Webhook body is missing.');
        return;
      }
      const metadata = asRecord(payload.metadata);
      const eventType =
        firstString(metadata.eventType, metadata.event_type, payload.eventType, payload.type) ||
        'unknown';
      const eventId = eventDedupeId(payload, rawBody);
      const inserted = insertPodiumWebhookEvent({ id: eventId, eventType, payload });
      if (!inserted.inserted) {
        res.json({ ok: true, duplicate: true, eventId });
        return;
      }
      const eventLocationUid = firstString(
        payload.locationUid,
        asRecord(payload.data).locationUid,
        asRecord(payload.metadata).locationUid
      );
      if (
        isCurrentPodiumLocationBlocked() ||
        isBlockedPodiumLocation(eventLocationUid) ||
        isBlockedPodiumLocation({
          uid: eventLocationUid,
          name: firstString(payload.locationName, asRecord(payload.data).locationName),
        })
      ) {
        markPodiumWebhookEventProcessed(eventId, '', '');
        console.warn(`Skipping Podium webhook event ${eventId} because the connection is on blocked Test Location A.`);
        res.json({
          ok: true,
          duplicate: false,
          skipped: true,
          eventId,
          eventType,
          leadId: null,
          created: false,
        });
        return;
      }
      if (/(^|[._-])(job|visit|appointment)([._-]|$)/i.test(eventType.trim())) {
        void import('./jasonScheduleSync.ts').then(({ refreshJasonScheduleFromWebhook }) => {
          refreshJasonScheduleFromWebhook(eventType);
        });
        markPodiumWebhookEventProcessed(eventId, '', '');
        res.json({
          ok: true,
          duplicate: false,
          skipped: false,
          eventId,
          eventType,
          leadId: null,
          created: false,
        });
        return;
      }
      const extracted = extractLeadFromEvent(eventType, payload);
      if (webhookEventIsBlankUnknown(eventType, extracted)) {
        markPodiumWebhookEventProcessed(eventId, '', '');
        console.warn(`Skipping blank Podium webhook event ${eventId} (${eventType}).`);
        res.json({
          ok: true,
          duplicate: false,
          skipped: true,
          eventId,
          eventType,
          leadId: null,
          created: false,
        });
        return;
      }
      if (eventType === 'contact.deleted' || eventType === 'contact.merged') {
        const deletedUid = contactUidFromDeletedEvent(payload) || extracted.contactUid;
        const survivingUid =
          eventType === 'contact.merged' ? firstString(asRecord(asRecord(payload.data).after).uid) : '';
        if (!isPodiumLeadIntakePaused()) {
          if (deletedUid && deletedUid !== survivingUid) {
            removeDeletedPodiumContact(deletedUid);
          }
          if (survivingUid) {
            rememberCurrentPodiumContactUid(survivingUid);
            const after = contactFromUnknown(asRecord(payload.data).after || payload.data);
            upsertLeadFromPodium({
              contactUid: survivingUid,
              name: after.name,
              phone: after.phone,
              email: after.email,
              address: after.address,
              properties: after.properties,
              note: `Podium ${eventType}${after.name ? ` for ${after.name}` : ''}.`,
              podiumRecencyMs: extracted.podiumRecencyMs,
            });
          }
        }
        markPodiumWebhookEventProcessed(eventId, '', '');
        res.json({
          ok: true,
          duplicate: false,
          skipped: isPodiumLeadIntakePaused(),
          paused: isPodiumLeadIntakePaused(),
          eventId,
          eventType,
          leadId: null,
          created: false,
        });
        return;
      }
      if (isPodiumLeadIntakePaused()) {
        markPodiumWebhookEventProcessed(eventId, '', '');
        res.json({
          ok: true,
          duplicate: false,
          skipped: true,
          paused: true,
          eventId,
          eventType,
          leadId: null,
          created: false,
        });
        return;
      }
      if (eventType === 'contact.created' || eventType === 'contact.updated') {
        rememberCurrentPodiumContactUid(extracted.contactUid);
      } else if (extracted.contactUid && shouldSkipDeletedPodiumUpsert(extracted.contactUid)) {
        markPodiumWebhookEventProcessed(eventId, '', '');
        res.json({
          ok: true,
          duplicate: false,
          skipped: true,
          eventId,
          eventType,
          leadId: null,
          created: false,
        });
        return;
      }
      const upserted = upsertLeadFromPodium(extracted);
      markPodiumWebhookEventProcessed(eventId, upserted.leadId, upserted.collection);
      res.json({
        ok: true,
        duplicate: false,
        skipped: false,
        eventId,
        eventType,
        leadId: upserted.leadId || null,
        created: upserted.created,
      });
    } catch (err) {
      console.error('Podium webhook handling failed:', err instanceof Error ? err.message : err);
      sendError(res, 500, 'Unable to process Podium webhook.');
    }
  });
}

export function isPublicPodiumPath(pathname: string): boolean {
  return (
    pathname === '/podium/webhook' ||
    pathname === '/podium/callback' ||
    pathname === '/podium/auth'
  );
}
