import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  clearMicrosoftTokens,
  consumeMicrosoftOauthState,
  getMicrosoftTokens,
  saveMicrosoftOauthState,
  saveMicrosoftTokens,
  type MicrosoftTokenRow,
} from './store.ts';

export const MICROSOFT_SEND_SCOPES = ['offline_access', 'User.Read', 'Mail.Send'] as const;
export const MICROSOFT_MAIL_READ_SCOPE = 'Mail.Read';
export const MICROSOFT_OAUTH_SCOPES = MICROSOFT_SEND_SCOPES;

const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000;
const GRAPH_ME_URL = 'https://graph.microsoft.com/v1.0/me';
const GRAPH_SEND_MAIL_URL = 'https://graph.microsoft.com/v1.0/me/sendMail';
const STATE_COOKIE = 'microsoft_oauth_state';

type JsonRecord = Record<string, unknown>;

function envTrim(name: string): string {
  return String(process.env[name] || '').trim();
}

export function getMicrosoftClientId(): string {
  return envTrim('MICROSOFT_CLIENT_ID');
}

export function getMicrosoftClientSecret(): string {
  return envTrim('MICROSOFT_CLIENT_SECRET');
}

export function getMicrosoftTenantId(): string {
  return envTrim('MICROSOFT_TENANT_ID') || 'common';
}

export function missingMicrosoftEnvVars(): string[] {
  const missing: string[] = [];
  if (!getMicrosoftClientId()) missing.push('MICROSOFT_CLIENT_ID');
  if (!getMicrosoftClientSecret()) missing.push('MICROSOFT_CLIENT_SECRET');
  return missing;
}

export function isMicrosoftConfigured(): boolean {
  return missingMicrosoftEnvVars().length === 0;
}

export function microsoftRequestsMailRead(): boolean {
  return envTrim('MICROSOFT_REQUEST_MAIL_READ').toLowerCase() === 'true';
}

export function microsoftOauthScopes(): string[] {
  return microsoftRequestsMailRead()
    ? [...MICROSOFT_SEND_SCOPES, MICROSOFT_MAIL_READ_SCOPE]
    : [...MICROSOFT_SEND_SCOPES];
}

export function resolvePublicBaseUrl(req: Request): string {
  const configured = (envTrim('PUBLIC_BASE_URL') || envTrim('APP_BASE_URL')).replace(/\/+$/, '');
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

export function microsoftRedirectUri(req: Request): string {
  const configured = envTrim('MICROSOFT_REDIRECT_URI').replace(/\/+$/, '');
  if (configured) return configured;
  return `${resolvePublicBaseUrl(req)}/api/microsoft/callback`;
}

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

function readCookie(req: Request, name: string): string {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    try {
      return decodeURIComponent(trimmed.slice(eq + 1));
    } catch {
      return trimmed.slice(eq + 1);
    }
  }
  return '';
}

function cookieSecure(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

function setStateCookie(req: Request, res: Response, state: string): void {
  const parts = [
    `${STATE_COOKIE}=${encodeURIComponent(state)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=900',
  ];
  if (cookieSecure(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearStateCookie(req: Request, res: Response): void {
  const parts = [`${STATE_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (cookieSecure(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function tokenExpiryMs(tokenPayload: JsonRecord): number {
  const expiresIn = Number(tokenPayload.expires_in);
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    return Date.now() + expiresIn * 1000;
  }
  return Date.now() + DEFAULT_TOKEN_TTL_MS;
}

function authorizeUrl(tenant: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`;
}

export function buildMicrosoftAuthorizeUrl(req: Request, state: string): string {
  const authorize = new URL(authorizeUrl(getMicrosoftTenantId()));
  authorize.searchParams.set('client_id', getMicrosoftClientId());
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('redirect_uri', microsoftRedirectUri(req));
  authorize.searchParams.set('response_mode', 'query');
  authorize.searchParams.set('scope', microsoftOauthScopes().join(' '));
  authorize.searchParams.set('state', state);
  authorize.searchParams.set('prompt', isMicrosoftConnected() ? 'consent' : 'select_account');
  return authorize.toString();
}

function tokenUrl(tenant: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
}

async function microsoftFetchJson(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; json: JsonRecord; text: string }> {
  const response = await fetch(url, init);
  const text = await response.text();
  let json: JsonRecord = {};
  if (text) {
    try {
      json = asRecord(JSON.parse(text) as unknown);
    } catch {
      json = { raw: text.slice(0, 500) };
    }
  }
  return { ok: response.ok, status: response.status, json, text };
}

function graphErrorMessage(result: { status: number; json: JsonRecord; text: string }, fallback: string): string {
  const nested = asRecord(result.json.error);
  return (
    firstString(
      nested.message,
      result.json.error_description,
      typeof result.json.error === 'string' ? result.json.error : '',
      result.json.message,
      result.text && result.text.length < 280 ? result.text : ''
    ) || `${fallback} (${result.status}).`
  );
}

async function exchangeMicrosoftToken(body: Record<string, string>): Promise<JsonRecord> {
  const result = await microsoftFetchJson(tokenUrl(getMicrosoftTenantId()), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams(body).toString(),
  });
  if (!result.ok) {
    throw new Error(graphErrorMessage(result, 'Microsoft token request failed'));
  }
  return result.json;
}

export function isMicrosoftConnected(): boolean {
  const tokens = getMicrosoftTokens();
  return Boolean(tokens?.accessToken || tokens?.refreshToken);
}

export function parseMicrosoftScopeList(raw: string | null | undefined): string[] {
  return String(raw || '')
    .split(/[\s,]+/)
    .map((scope) => scope.trim())
    .filter(Boolean)
    .map((scope) => scope.replace(/^https:\/\/graph\.microsoft\.com\//i, ''));
}

export function microsoftScopesIncludeMailRead(raw: string | null | undefined): boolean {
  return parseMicrosoftScopeList(raw).some((scope) => scope.toLowerCase() === 'mail.read');
}

export function microsoftTokenHasMailRead(tokens: MicrosoftTokenRow | null = getMicrosoftTokens()): boolean {
  if (!tokens) return false;
  if (microsoftScopesIncludeMailRead(tokens.scopes)) return true;
  return false;
}

export function microsoftRefreshScopes(tokens: MicrosoftTokenRow | null = getMicrosoftTokens()): string {
  const granted = parseMicrosoftScopeList(tokens?.scopes);
  if (granted.length) {
    const withOffline = granted.some((scope) => scope.toLowerCase() === 'offline_access')
      ? granted
      : ['offline_access', ...granted];
    return withOffline.join(' ');
  }
  return MICROSOFT_SEND_SCOPES.join(' ');
}

export async function getValidMicrosoftAccessToken(): Promise<string> {
  const tokens = getMicrosoftTokens();
  if (!tokens?.accessToken && !tokens?.refreshToken) {
    throw new Error('Microsoft 365 is not connected.');
  }
  const expiresSoon = !tokens.expiresAt || tokens.expiresAt - Date.now() <= TOKEN_REFRESH_SKEW_MS;
  if (tokens.accessToken && !expiresSoon) {
    return tokens.accessToken;
  }
  if (!tokens.refreshToken) {
    throw new Error('Microsoft 365 access token expired and no refresh token is stored.');
  }
  if (!isMicrosoftConfigured()) {
    throw new Error('Microsoft 365 client credentials are not configured.');
  }
  const refreshed = await exchangeMicrosoftToken({
    client_id: getMicrosoftClientId(),
    client_secret: getMicrosoftClientSecret(),
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
    scope: microsoftRefreshScopes(tokens),
  });
  const accessToken = firstString(refreshed.access_token);
  if (!accessToken) {
    throw new Error('Microsoft refresh response did not include an access token.');
  }
  saveMicrosoftTokens({
    accessToken,
    refreshToken: firstString(refreshed.refresh_token) || tokens.refreshToken,
    expiresAt: tokenExpiryMs(refreshed),
    scopes: firstString(refreshed.scope) || tokens.scopes,
    updatedAt: Date.now(),
  });
  return accessToken;
}

export async function microsoftGraphGet(url: string): Promise<{
  ok: boolean;
  status: number;
  json: JsonRecord;
  text: string;
}> {
  return graphFetch(url, { method: 'GET' });
}

async function graphFetch(
  url: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; json: JsonRecord; text: string }> {
  const token = await getValidMicrosoftAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const result = await microsoftFetchJson(url, { ...init, headers });
  if (result.status === 401 && getMicrosoftTokens()?.refreshToken) {
    saveMicrosoftTokens({ expiresAt: 0 });
    const retryToken = await getValidMicrosoftAccessToken();
    headers.set('Authorization', `Bearer ${retryToken}`);
    return microsoftFetchJson(url, { ...init, headers });
  }
  return result;
}

async function fetchMicrosoftProfile(accessToken: string): Promise<{ email: string; displayName: string }> {
  const result = await microsoftFetchJson(GRAPH_ME_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });
  if (!result.ok) {
    throw new Error(graphErrorMessage(result, 'Unable to read the Microsoft 365 profile'));
  }
  const email = firstString(result.json.mail, result.json.userPrincipalName);
  const displayName = firstString(result.json.displayName, email);
  if (!email) {
    throw new Error('Microsoft 365 profile did not include an email address.');
  }
  return { email, displayName };
}

export async function sendMicrosoftMail(input: {
  to: string[];
  cc: string[];
  subject: string;
  html: string;
}): Promise<void> {
  const payload = {
    message: {
      subject: input.subject,
      body: {
        contentType: 'HTML',
        content: input.html,
      },
      toRecipients: input.to.map((address) => ({ emailAddress: { address } })),
      ccRecipients: input.cc.map((address) => ({ emailAddress: { address } })),
    },
    saveToSentItems: true,
  };
  const result = await graphFetch(GRAPH_SEND_MAIL_URL, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!result.ok && result.status !== 202) {
    throw new Error(graphErrorMessage(result, 'Microsoft Graph could not send the estimate email'));
  }
}

export interface MicrosoftCompanyDirectoryUser {
  email: string;
  name: string;
}

function microsoftDirectoryEmail(user: JsonRecord): string {
  return firstString(user.mail, user.userPrincipalName);
}

export async function listMicrosoftCompanyDirectoryUsers(): Promise<{
  ok: boolean;
  users: MicrosoftCompanyDirectoryUser[];
  error: string | null;
}> {
  if (!isMicrosoftConnected()) {
    return { ok: false, users: [], error: 'Microsoft 365 is not connected.' };
  }
  const users: MicrosoftCompanyDirectoryUser[] = [];
  const seen = new Set<string>();
  const addUser = (email: string, name: string) => {
    const trimmed = email.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    users.push({ email: trimmed, name: name.trim() || trimmed });
  };

  const tokens = getMicrosoftTokens();
  if (tokens?.userEmail) {
    addUser(tokens.userEmail, tokens.displayName || tokens.userEmail);
  }

  try {
    const me = await graphFetch(GRAPH_ME_URL);
    if (me.ok) {
      addUser(firstString(me.json.mail, me.json.userPrincipalName), firstString(me.json.displayName));
    }
  } catch (err) {
    if (!users.length) {
      return {
        ok: false,
        users: [],
        error: err instanceof Error ? err.message : 'Unable to read the Microsoft 365 profile.',
      };
    }
  }

  let nextUrl = 'https://graph.microsoft.com/v1.0/users?$select=displayName,mail,userPrincipalName,accountEnabled&$top=999';
  for (let page = 0; page < 10 && nextUrl; page += 1) {
    const result = await graphFetch(nextUrl);
    if (!result.ok) {
      const permissionDenied = result.status === 401 || result.status === 403;
      return {
        ok: users.length > 0,
        users,
        error: permissionDenied
          ? 'Microsoft 365 can read the signed-in mailbox with User.Read, but listing company users needs User.Read.All or Directory.Read.All.'
          : graphErrorMessage(result, 'Unable to list Microsoft 365 users'),
      };
    }
    const rows = Array.isArray(result.json.value) ? result.json.value : [];
    for (const row of rows) {
      const user = asRecord(row);
      if (user.accountEnabled === false) continue;
      addUser(microsoftDirectoryEmail(user), firstString(user.displayName));
    }
    nextUrl = firstString(result.json['@odata.nextLink']);
  }

  return { ok: true, users, error: null };
}

function isoOrNull(ms: number): string | null {
  return ms > 0 ? new Date(ms).toISOString() : null;
}

export function buildMicrosoftStatus(req: Request) {
  const missingEnvVars = missingMicrosoftEnvVars();
  const configured = missingEnvVars.length === 0;
  const tokens = getMicrosoftTokens();
  const connected = Boolean(tokens?.accessToken || tokens?.refreshToken);
  return {
    configured,
    connected,
    email: connected ? tokens?.userEmail || '' : '',
    displayName: connected ? tokens?.displayName || '' : '',
    redirectUri: microsoftRedirectUri(req),
    tenantId: getMicrosoftTenantId(),
    missingEnvVars,
    scopes: microsoftOauthScopes(),
    grantedScopes: parseMicrosoftScopeList(tokens?.scopes),
    mailReadGranted: connected ? microsoftTokenHasMailRead(tokens) : false,
    mailReadRequested: microsoftRequestsMailRead(),
    needsReconnectForMailRead: false,
    connectedAt: isoOrNull(tokens?.connectedAt || 0),
  };
}

function appRedirect(req: Request, params: Record<string, string>): string {
  const url = new URL('/', `${resolvePublicBaseUrl(req)}/`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export function isPublicMicrosoftPath(pathname: string): boolean {
  return pathname === '/microsoft/callback' || pathname === '/microsoft/auth';
}

export function registerMicrosoftRoutes(app: Express): void {
  app.get('/api/microsoft/status', (req, res) => {
    res.json(buildMicrosoftStatus(req));
  });

  app.get('/api/microsoft/auth', (req, res) => {
    if (!isMicrosoftConfigured()) {
      res.redirect(appRedirect(req, { m365: 'error', reason: 'not_configured' }));
      return;
    }
    const state = crypto.randomBytes(24).toString('hex');
    saveMicrosoftOauthState(state);
    setStateCookie(req, res, state);
    res.redirect(buildMicrosoftAuthorizeUrl(req, state));
  });

  app.get('/api/microsoft/callback', async (req, res) => {
    try {
      const error = firstString(req.query.error);
      if (error) {
        clearStateCookie(req, res);
        res.redirect(
          appRedirect(req, {
            m365: 'error',
            reason: firstString(req.query.error_description, error).slice(0, 180),
          })
        );
        return;
      }
      const code = firstString(req.query.code);
      const state = firstString(req.query.state);
      const cookieState = readCookie(req, STATE_COOKIE);
      const storeOk = consumeMicrosoftOauthState(state);
      const cookieOk = !cookieState || cookieState === state;
      if (!code || !storeOk || !cookieOk) {
        clearStateCookie(req, res);
        res.redirect(appRedirect(req, { m365: 'error', reason: 'invalid_state' }));
        return;
      }
      if (!isMicrosoftConfigured()) {
        clearStateCookie(req, res);
        res.redirect(appRedirect(req, { m365: 'error', reason: 'not_configured' }));
        return;
      }
      const tokenPayload = await exchangeMicrosoftToken({
        client_id: getMicrosoftClientId(),
        client_secret: getMicrosoftClientSecret(),
        grant_type: 'authorization_code',
        code,
        redirect_uri: microsoftRedirectUri(req),
        scope: microsoftOauthScopes().join(' '),
      });
      const accessToken = firstString(tokenPayload.access_token);
      const refreshToken = firstString(tokenPayload.refresh_token);
      if (!accessToken) {
        clearStateCookie(req, res);
        res.redirect(appRedirect(req, { m365: 'error', reason: 'token_exchange_failed' }));
        return;
      }
      const profile = await fetchMicrosoftProfile(accessToken);
      const now = Date.now();
      saveMicrosoftTokens({
        accessToken,
        refreshToken,
        expiresAt: tokenExpiryMs(tokenPayload),
        userEmail: profile.email,
        displayName: profile.displayName,
        scopes: firstString(tokenPayload.scope) || microsoftOauthScopes().join(' '),
        connectedAt: now,
        updatedAt: now,
      });
      clearStateCookie(req, res);
      res.redirect(appRedirect(req, { m365: 'connected' }));
    } catch (err) {
      console.error('Microsoft OAuth callback failed:', err instanceof Error ? err.message : err);
      clearStateCookie(req, res);
      res.redirect(
        appRedirect(req, {
          m365: 'error',
          reason: (err instanceof Error ? err.message : 'oauth_failed').slice(0, 180),
        })
      );
    }
  });

  app.post('/api/microsoft/disconnect', (req, res) => {
    clearMicrosoftTokens();
    clearStateCookie(req, res);
    res.json({ ok: true, connected: false });
  });
}

export type { MicrosoftTokenRow };
