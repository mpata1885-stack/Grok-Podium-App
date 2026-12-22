import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { VALIDATION_LIMITS } from '../src/types/hvac.ts';
import { clampStr, defaultTodayStr, makeDocId, nowIso } from './sanitize.ts';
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

export const DEFAULT_PODIUM_LOCATION_UID = '01a0f376-61e5-7646-b631-fd52943ff46e';
export const PODIUM_OAUTH_SCOPES = [
  'read_contacts',
  'write_contacts',
  'read_messages',
  'write_messages',
  'read_locations',
  'read_users',
  'write_appointments',
  'read_products',
] as const;

const WEBHOOK_EVENT_SCOPES: Record<string, string[]> = {
  'contact.created': ['read_contacts'],
  'contact.updated': ['read_contacts'],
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
    return ['contact.created', 'contact.updated', 'message.received', 'message.sent'];
  }
  return PODIUM_WEBHOOK_EVENT_TYPES.filter((eventType) => {
    const required = WEBHOOK_EVENT_SCOPES[eventType] || [];
    return required.some((scope) => granted.has(scope));
  });
}

const PODIUM_AUTHORIZE_URL = 'https://api.podium.com/oauth/authorize';
const PODIUM_TOKEN_URL = 'https://api.podium.com/oauth/token';
const PODIUM_API_BASE = 'https://api.podium.com/v4';
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_TTL_MS = 10 * 60 * 60 * 1000;
const SYSTEM_OWNER_ID = 'podium';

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
  const digits = value.replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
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
  const result = await podiumFetchJson(`${PODIUM_API_BASE}${path}`, { ...init, headers });
  if (result.status === 401 && getPodiumConnection()?.refreshToken) {
    savePodiumConnection({ expiresAt: 0 });
    const retryToken = await getValidPodiumAccessToken();
    headers.set('Authorization', `Bearer ${retryToken}`);
    return podiumFetchJson(`${PODIUM_API_BASE}${path}`, { ...init, headers });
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
    const active = locations.filter((location) => !location.archived);
    const pool = active.length > 0 ? active : locations;
    const valid = new Set(pool.map((location) => location.uid));
    const chosen =
      (explicit && valid.has(explicit) ? explicit : '') ||
      (stored && valid.has(stored) ? stored : '') ||
      pool[0]?.uid ||
      '';
    if (chosen) {
      if (chosen !== stored) savePodiumConnection({ locationUid: chosen });
      return chosen;
    }
  } catch (err) {
    console.warn(
      'Podium location discovery failed:',
      err instanceof Error ? err.message : err
    );
  }
  if (stored && stored !== DEFAULT_PODIUM_LOCATION_UID) return stored;
  if (explicit && explicit !== DEFAULT_PODIUM_LOCATION_UID) return explicit;
  return stored || explicit || DEFAULT_PODIUM_LOCATION_UID;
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
  if (typeof value === 'string' && value.trim()) return value.trim();
  const address = asRecord(value);
  return [
    firstString(address.addressLine1, address.line1, address.street, address.address1),
    firstString(address.addressLine2, address.line2, address.address2),
    firstString(address.city),
    firstString(address.state, address.region),
    firstString(address.postalCode, address.zip, address.zipCode),
  ]
    .filter(Boolean)
    .join(', ');
}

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

function contactFromUnknown(value: unknown): {
  uid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
} {
  const contact = asRecord(value);
  const after = asRecord(contact.after);
  const nested = asRecord(contact.contact);
  const source = Object.keys(after).length > 0 ? after : Object.keys(nested).length > 0 ? nested : contact;
  const phones = asArray(source.phoneNumbers).map(contactChannelValue).filter(Boolean);
  const emails = asArray(source.emails).map(contactChannelValue).filter(Boolean);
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
  return {
    uid,
    name: firstString(source.name, contact.contactName, contact.name),
    phone: phones[0] || firstString(source.phoneNumber, source.phone, contact.phoneNumber, contact.phone),
    email:
      emails[0] ||
      firstString(source.email, contact.email) ||
      attributeValue(source, ['email', 'e-mail', 'email address']),
    address:
      addressFromUnknown(source.address) ||
      addressFromUnknown(contact.address) ||
      firstString(source.streetAddress, contact.streetAddress) ||
      attributeValue(source, ['address', 'street address', 'service address']),
  };
}

function contactFromConversation(conversation: JsonRecord): {
  uid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  conversationUid: string;
} {
  const nested = asRecord(conversation.contact);
  const mapped = Object.keys(nested).length > 0 ? contactFromUnknown(nested) : contactFromUnknown({});
  const channel = asRecord(conversation.channel);
  const channelType = String(channel.type || '').toLowerCase();
  const channelId = firstString(channel.identifier);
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
    address: mapped.address,
    conversationUid: firstString(conversation.uid),
  };
}

async function fetchPodiumContactDetails(input: {
  contactUid?: string;
  phone?: string;
  email?: string;
  conversationUid?: string;
}): Promise<{ uid: string; name: string; phone: string; email: string; address: string } | null> {
  const identifiers = [input.contactUid, input.phone, input.email, input.conversationUid]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const seen = new Set<string>();
  for (const identifier of identifiers) {
    if (seen.has(identifier)) continue;
    seen.add(identifier);
    try {
      const result = await podiumApi(`/contacts/${encodeURIComponent(identifier)}`);
      if (!result.ok) continue;
      const payload = asRecord(result.json.data);
      const mapped = contactFromUnknown(Object.keys(payload).length > 0 ? payload : result.json);
      if (mapped.uid || mapped.phone || mapped.email || mapped.address || mapped.name) {
        return mapped;
      }
    } catch (err) {
      console.warn(
        'Podium contact lookup skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }
  return null;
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
  if (!missingEmail && !missingAddress && !missingPhone) return false;
  if (!getPodiumConnection()?.refreshToken && !getPodiumConnection()?.accessToken) return false;

  const details = await fetchPodiumContactDetails({
    contactUid: String(data.podiumContactUid || ''),
    phone: String(data.customerPhone || data.phone || ''),
    email: String(data.customerEmail || data.email || ''),
    conversationUid: String(data.podiumContactUid || ''),
  });
  if (!details) return false;

  const updates: JsonRecord = {};
  if (details.uid) updates.podiumContactUid = clampStr(details.uid, 80);
  if (details.name && !String(data.customerName || '').trim()) {
    updates.customerName = clampStr(details.name, VALIDATION_LIMITS.nameMax);
  }
  if (details.phone && missingPhone) {
    updates.customerPhone = clampStr(details.phone, VALIDATION_LIMITS.phoneMax);
  }
  if (details.email && missingEmail) {
    updates.customerEmail = clampStr(details.email, VALIDATION_LIMITS.emailMax);
  }
  if (details.address && missingAddress) {
    updates.address = clampStr(details.address, VALIDATION_LIMITS.addressMax);
  }
  if (Object.keys(updates).length === 0) return false;
  patchDoc(collection, leadId, updates);
  return true;
}

function extractLeadFromEvent(eventType: string, payload: JsonRecord): {
  contactUid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  note: string;
  conversationUid: string;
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
      note: `Podium ${resolvedType}${contact.name ? ` for ${contact.name}` : ''}.`,
      conversationUid: firstString(asRecord(asArray(asRecord(data.after).conversations)[0]).uid),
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
  return {
    contactUid: contact.uid || firstString(data.contactUid),
    name: contact.name || firstString(data.contactName, data.customerName),
    phone,
    email,
    address: contact.address,
    note: noteParts.join('').trim(),
    conversationUid: firstString(conversation.uid, data.conversationUid),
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
    if (input.phone) {
      const byPhone = rows.find((row) => phonesMatch(String(row.data.customerPhone || ''), input.phone));
      if (byPhone) return { collection, id: byPhone.id, data: byPhone.data };
    }
    if (email) {
      const byEmail = rows.find(
        (row) => normalizeEmail(String(row.data.customerEmail || '')) === email
      );
      if (byEmail) return { collection, id: byEmail.id, data: byEmail.data };
    }
    return null;
  };

  return matchIn(sales, 'salesLeads') || matchIn(plumbing, 'plumbingLeads');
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

export function upsertLeadFromPodium(input: {
  contactUid: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  note: string;
}): { leadId: string; collection: 'salesLeads' | 'plumbingLeads'; created: boolean } {
  ensureSharedWorkspace();
  const existing = findExistingLead(input);
  const ts = nowIso();
  if (existing) {
    const updates: JsonRecord = {
      notes: appendNote(String(existing.data.notes || ''), input.note),
      source: 'Podium',
    };
    if (input.contactUid) updates.podiumContactUid = clampStr(input.contactUid, 80);
    if (input.name && !String(existing.data.customerName || '').trim()) {
      updates.customerName = clampStr(input.name, VALIDATION_LIMITS.nameMax);
    }
    if (input.phone && !String(existing.data.customerPhone || '').trim()) {
      updates.customerPhone = clampStr(input.phone, VALIDATION_LIMITS.phoneMax);
    }
    if (input.email && !String(existing.data.customerEmail || '').trim()) {
      updates.customerEmail = clampStr(input.email, VALIDATION_LIMITS.emailMax);
    }
    if (input.address && !String(existing.data.address || '').trim()) {
      updates.address = clampStr(input.address, VALIDATION_LIMITS.addressMax);
    }
    if (existing.collection === 'salesLeads') {
      if (input.note.toLowerCase().includes('inbound message')) updates.texted = true;
      if (input.note.toLowerCase().includes('call')) updates.called = true;
      if (input.note.toLowerCase().includes('voicemail')) updates.voicemail = true;
    }
    patchDoc(existing.collection, existing.id, updates);
    return { leadId: existing.id, collection: existing.collection, created: false };
  }

  const id = makeDocId('lead');
  putDoc('salesLeads', id, {
    ownerId: SYSTEM_OWNER_ID,
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: clampStr(input.name, VALIDATION_LIMITS.nameMax) || 'Podium Lead',
    customerPhone: clampStr(input.phone, VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(input.email, VALIDATION_LIMITS.emailMax),
    address: clampStr(input.address, VALIDATION_LIMITS.addressMax),
    createdDate: defaultTodayStr(),
    notes: appendNote('Source: Podium', input.note),
    estimatePageUrl: '',
    estimates: [],
    status: 'open',
    leadTag: 'no_estimate',
    source: 'Podium',
    podiumContactUid: clampStr(input.contactUid, 80),
    createdAt: ts,
    updatedAt: ts,
  });
  return { leadId: id, collection: 'salesLeads', created: true };
}

async function backfillIncompletePodiumLeads(): Promise<void> {
  const rows = [
    ...listDocs('salesLeads').map((row) => ({ collection: 'salesLeads' as const, ...row })),
    ...listDocs('plumbingLeads').map((row) => ({ collection: 'plumbingLeads' as const, ...row })),
  ];
  for (const row of rows) {
    const missingEmail = !String(row.data.customerEmail || row.data.email || '').trim();
    const missingAddress = !String(row.data.address || row.data.customerAddress || '').trim();
    if (!missingEmail && !missingAddress) continue;
    const hasLookup =
      String(row.data.podiumContactUid || '').trim() ||
      String(row.data.customerPhone || row.data.phone || '').trim() ||
      String(row.data.customerEmail || row.data.email || '').trim();
    if (!hasLookup) continue;
    try {
      await hydrateStoredLeadFromPodium(row.id);
    } catch (err) {
      console.warn(
        'Podium lead backfill skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }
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
  return firstString(payload.nextCursor, metadata.nextCursor, metadata.cursor, payload.cursor);
}

async function paginatePodium(path: string, maxPages = 5): Promise<JsonRecord[]> {
  const items: JsonRecord[] = [];
  let cursor = '';
  for (let page = 0; page < maxPages; page += 1) {
    const url = cursor
      ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`
      : path;
    const result = await podiumApi(url);
    if (!result.ok) {
      throw new Error(podiumApiErrorMessage(result, path));
    }
    items.push(...extractDataArray(result.json));
    cursor = nextCursor(result.json);
    if (!cursor) break;
  }
  return items;
}

export async function syncPodiumIntoDispatchFlow(): Promise<{
  contactsProcessed: number;
  conversationsProcessed: number;
  leadsCreated: number;
  leadsUpdated: number;
}> {
  const locationUid = await resolvePodiumLocationUid();
  const contacts = await paginatePodium('/contacts?limit=100', 20);
  let leadsCreated = 0;
  let leadsUpdated = 0;
  for (const contact of contacts) {
    let mapped = contactFromUnknown(contact);
    if (!mapped.uid && !mapped.phone && !mapped.email && !mapped.name) continue;
    if ((!mapped.email || !mapped.address) && (mapped.uid || mapped.phone || mapped.email)) {
      const hydrated = await fetchPodiumContactDetails({
        contactUid: mapped.uid,
        phone: mapped.phone,
        email: mapped.email,
      });
      if (hydrated) {
        mapped = {
          uid: hydrated.uid || mapped.uid,
          name: hydrated.name || mapped.name,
          phone: hydrated.phone || mapped.phone,
          email: hydrated.email || mapped.email,
          address: hydrated.address || mapped.address,
        };
      }
    }
    const result = upsertLeadFromPodium({
      contactUid: mapped.uid,
      name: mapped.name,
      phone: mapped.phone,
      email: mapped.email,
      address: mapped.address,
      note: 'Synced from Podium contacts.',
    });
    if (result.created) leadsCreated += 1;
    else leadsUpdated += 1;
  }

  const conversations = await paginatePodium(
    `/conversations?limit=50&locationUid=${encodeURIComponent(locationUid)}&order=desc`
  );
  for (const conversation of conversations) {
    let contact = contactFromConversation(conversation);
    if (!contact.email || !contact.address || !contact.uid) {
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
          address: hydrated.address || contact.address,
        };
      }
    }
    const lastItem = asRecord(conversation.lastItem || conversation.lastMessage);
    const body = firstString(lastItem.body, conversation.lastItemBody, conversation.snippet);
    const result = upsertLeadFromPodium({
      contactUid: contact.uid,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      address: contact.address,
      note: body
        ? `Synced Podium conversation: ${body}`
        : `Synced Podium conversation ${contact.conversationUid}.`,
    });
    if (result.created) leadsCreated += 1;
    else leadsUpdated += 1;

    const conversationUid = contact.conversationUid;
    if (!conversationUid) continue;
    try {
      const messages = await paginatePodium(
        `/conversations/${encodeURIComponent(conversationUid)}/messages?limit=20&order=desc`,
        1
      );
      for (const message of messages.slice(0, 5)) {
        const messageBody = firstString(message.body);
        if (!messageBody) continue;
        upsertLeadFromPodium({
          contactUid: contact.uid,
          name: contact.name,
          phone: contact.phone,
          email: contact.email,
          address: contact.address,
          note: `Podium message: ${messageBody}`,
        });
      }
    } catch (err) {
      console.warn(
        'Podium conversation message sync skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }

  await backfillIncompletePodiumLeads();
  savePodiumConnection({ lastSyncAt: Date.now(), locationUid });
  return {
    contactsProcessed: contacts.length,
    conversationsProcessed: conversations.length,
    leadsCreated,
    leadsUpdated,
  };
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
}): Promise<{ uid: string }> {
  const phone = input.phone.trim();
  const email = input.email.trim();
  const channel = phone
    ? { type: 'phone', identifier: phone }
    : { type: 'email', identifier: email };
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
    throw new Error(podiumApiErrorMessage(result, '/messages'));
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
    webhookStatus,
    webhookUid: connection?.webhookUid || null,
    webhookError: connection?.webhookError || null,
    lastSyncAt: isoOrNull(connection?.lastSyncAt || 0),
    recentEventCount: countPodiumWebhookEvents(),
    redirectUri: podiumRedirectUri(req),
    webhookUrl: podiumWebhookUrl(req),
    scopes: [...PODIUM_OAUTH_SCOPES],
    grantedScopes: parseScopeList(connection?.scopes),
    hasReadProducts: parseScopeList(connection?.scopes).includes('read_products'),
    eventTypes: webhookEventsForScopes(
      parseScopeList(connection?.scopes).length > 0
        ? parseScopeList(connection?.scopes)
        : [...PODIUM_OAUTH_SCOPES]
    ),
    requestedEventTypes: [...PODIUM_WEBHOOK_EVENT_TYPES],
    pricebookCount: countPricebookItems(false),
    pricebookLastSyncAt: getMeta('pricebook_last_sync_at') || null,
    pricebookLastSyncError: getMeta('pricebook_last_sync_error') || null,
    recentEvents,
    syncedLeads,
  };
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
      savePodiumConnection({
        accessToken,
        refreshToken,
        expiresAt: tokenExpiryMs(tokenPayload, accessToken),
        locationUid: getPodiumLocationUid(),
        connectedAt: Date.now(),
        scopes: firstString(tokenPayload.scope) || PODIUM_OAUTH_SCOPES.join(' '),
        tokenType: firstString(tokenPayload.token_type) || 'Bearer',
        webhookStatus: 'pending',
        webhookError: '',
      });
      try {
        await resolvePodiumLocationUid(true);
      } catch (err) {
        console.warn(
          'Podium location discovery after OAuth failed:',
          err instanceof Error ? err.message : err
        );
      }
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
          reason: (err instanceof Error ? err.message : 'oauth_failed').slice(0, 180),
        })
      );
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
      const result = await syncPodiumIntoDispatchFlow();
      res.json({ ok: true, ...result, lastSyncAt: isoOrNull(getPodiumConnection()?.lastSyncAt || 0) });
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
      const extracted = extractLeadFromEvent(eventType, payload);
      const upserted = upsertLeadFromPodium(extracted);
      markPodiumWebhookEventProcessed(eventId, upserted.leadId, upserted.collection);
      res.json({
        ok: true,
        duplicate: false,
        eventId,
        eventType,
        leadId: upserted.leadId,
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
