// App identity helper. Verifies the signed-in Grok Build viewer for a private app.
// Locally, with neither CURSOR_APP_ID nor VERCEL set, a request without the header
// reads as the simulated viewer in ./identity.dev (simulated: true, empty token).

import { DEV_VIEWER } from './identity.dev.ts';

const IDENTITY_HEADER = 'x-cursor-identity-v2';
const DEFAULT_ISSUER = 'https://api.cursor.com/apps/identity';
const DEV_ISSUER = 'cursor:dev';
const PERSON_HEADER = 'x-cursor-identity';
const IDENTITY_VERSION = 2;
const CLOCK_TOLERANCE_SECONDS = 60;
const FETCH_TIMEOUT_MS = 5000;
const JWKS_REFETCH_COOLDOWN_MS = 60000;
const DEV_VIEWER_TTL_MS = 300000;

export type DevViewer = {
  sub: string;
  email: string;
  name?: string;
  teamId?: number;
  teamRole?: TeamRole;
};

export type IdentityFailureReason =
  | 'missing_header'
  | 'app_id_unset'
  | 'issuer_unreachable'
  | 'malformed_token'
  | 'bad_signature'
  | 'unknown_key'
  | 'wrong_audience'
  | 'wrong_issuer'
  | 'expired'
  | 'invalid_claims'
  | 'dev_viewer_invalid';

export type TeamRole = 'admin' | 'member';
export type KeyTeamRole = 'service';
export type IdentityStage = 'production' | 'preview';
export type IdentityClaims = Record<string, unknown>;

type IdentityBase = {
  verified: true;
  simulated: boolean;
  token: string;
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  idp: { provider: 'cursor'; sub: string };
  stage: IdentityStage;
  expiresAt: Date;
  claims: IdentityClaims;
};

export type PersonIdentity = IdentityBase & { kind: 'person'; userId: number } & (
    | { appVisibility: 'private' }
    | { appVisibility: 'team'; teamId: number; teamRole: TeamRole }
  );

export type KeyIdentity = IdentityBase & { kind: 'key'; email: ''; emailVerified: false } & (
    | { ownerUserId: number; ownerTeamId?: undefined }
    | { ownerTeamId: number; ownerUserId?: undefined }
  ) &
  (
    | { appVisibility: 'private' | 'public' }
    | { appVisibility: 'team'; teamId: number; teamRole: KeyTeamRole }
  );

export type VerifiedIdentity = PersonIdentity | KeyIdentity;
export type TeamIdentity = Extract<VerifiedIdentity, { appVisibility: 'team' }>;
export type UnverifiedIdentity = { verified: false; reason: IdentityFailureReason };
export type Identity = VerifiedIdentity | UnverifiedIdentity;

export class IdentityError extends Error {
  readonly status: 401 | 403;
  readonly reason: IdentityFailureReason | 'forbidden';

  constructor(status: 401 | 403, reason: IdentityFailureReason | 'forbidden') {
    super('cursor identity: ' + reason);
    this.name = 'IdentityError';
    this.status = status;
    this.reason = reason;
  }
}

export type RequireOptions = {
  onFailure?: 'response' | 'throw';
};

export type HeaderValue = string | string[] | undefined;
export type HeadersLike =
  | { get(name: string): string | null | undefined }
  | Record<string, HeaderValue>;
export type IdentityRequest = { headers: HeadersLike } | HeadersLike;

export async function getIdentity(request: IdentityRequest): Promise<Identity> {
  const token = identityHeader(request, IDENTITY_HEADER);
  if (token !== undefined && token !== '') {
    return verifyToken(token, 'v2');
  }
  const personToken = identityHeader(request, PERSON_HEADER);
  if (personToken === undefined || personToken === '') {
    return devViewer();
  }
  return verifyToken(personToken, 'person');
}

export async function requireIdentity(
  request: IdentityRequest,
  options: { onFailure: 'throw' }
): Promise<VerifiedIdentity>;
export async function requireIdentity(
  request: IdentityRequest,
  options?: { onFailure?: 'response' }
): Promise<VerifiedIdentity | Response>;
export async function requireIdentity(
  request: IdentityRequest,
  options: RequireOptions = {}
): Promise<VerifiedIdentity | Response> {
  const identity = await getIdentity(request);
  if (identity.verified) {
    return identity;
  }
  return fail(401, identity.reason, options);
}

export function requireTeamRole<R extends TeamRole | KeyTeamRole>(
  identity: VerifiedIdentity,
  roles: readonly R[],
  options: { onFailure: 'throw' }
): TeamIdentity & { teamRole: R };
export function requireTeamRole<R extends TeamRole | KeyTeamRole>(
  identity: VerifiedIdentity,
  roles: readonly R[],
  options?: { onFailure?: 'response' }
): (TeamIdentity & { teamRole: R }) | Response;
export function requireTeamRole(
  identity: VerifiedIdentity,
  roles: readonly (TeamRole | KeyTeamRole)[],
  options: RequireOptions = {}
): TeamIdentity | Response {
  if (identity.appVisibility === 'team' && roles.includes(identity.teamRole)) {
    return identity;
  }
  return fail(403, 'forbidden', options);
}

export async function verifyIdentity(token: string): Promise<Identity> {
  return verifyToken(token, 'forwarded');
}

type TokenSource = 'v2' | 'person' | 'forwarded';

async function verifyToken(token: string, source: TokenSource): Promise<Identity> {
  const appId = trimmed(typeof process === 'undefined' ? undefined : process.env.CURSOR_APP_ID);
  if (appId === '') {
    return { verified: false, reason: 'app_id_unset' };
  }
  if (typeof token !== 'string' || token === '') {
    return { verified: false, reason: 'malformed_token' };
  }
  const issuer = (
    trimmed(typeof process === 'undefined' ? undefined : process.env.CURSOR_APP_IDENTITY_ISSUER) ||
    DEFAULT_ISSUER
  ).replace(/\/$/, '');
  const parsed = parseToken(token);
  if (parsed === undefined) {
    return { verified: false, reason: 'malformed_token' };
  }
  let key: CryptoKey | undefined;
  try {
    key = await keyFor(issuer, parsed.kid);
  } catch {
    return { verified: false, reason: 'issuer_unreachable' };
  }
  if (key === undefined) {
    return { verified: false, reason: 'unknown_key' };
  }
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, parsed.signature, parsed.signed);
  if (!valid) {
    return { verified: false, reason: 'bad_signature' };
  }
  const { iss, aud, exp, nbf } = parsed.claims;
  if (iss !== issuer) {
    return { verified: false, reason: 'wrong_issuer' };
  }
  if (!(aud === appId || (Array.isArray(aud) && aud.includes(appId)))) {
    return { verified: false, reason: 'wrong_audience' };
  }
  const now = Date.now() / 1000;
  if (typeof exp !== 'number' || (nbf !== undefined && typeof nbf !== 'number')) {
    return { verified: false, reason: 'invalid_claims' };
  }
  if (exp + CLOCK_TOLERANCE_SECONDS < now) {
    return { verified: false, reason: 'expired' };
  }
  if (typeof nbf === 'number' && nbf - CLOCK_TOLERANCE_SECONDS > now) {
    return { verified: false, reason: 'invalid_claims' };
  }
  return identityFromClaims(token, parsed.claims, source);
}

function trimmed(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function devViewer(): Identity {
  if (typeof process === 'undefined') {
    return { verified: false, reason: 'missing_header' };
  }
  if (trimmed(process.env.CURSOR_APP_ID) !== '' || trimmed(process.env.VERCEL) !== '') {
    return { verified: false, reason: 'missing_header' };
  }
  const value: unknown = DEV_VIEWER;
  if (value === null || value === undefined) {
    return { verified: false, reason: 'missing_header' };
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { verified: false, reason: 'dev_viewer_invalid' };
  }
  const { sub, email, name, teamId, teamRole } = value as Record<string, unknown>;
  if (
    typeof sub !== 'string' ||
    sub === '' ||
    typeof email !== 'string' ||
    (name !== undefined && typeof name !== 'string')
  ) {
    return { verified: false, reason: 'dev_viewer_invalid' };
  }
  const now = Date.now();
  const idpSub = sub.startsWith('user:') ? sub.slice('user:'.length) : sub;
  const claims: IdentityClaims = {
    iss: DEV_ISSUER,
    sub,
    iat: Math.floor(now / 1000),
    exp: Math.floor((now + DEV_VIEWER_TTL_MS) / 1000),
    email,
    email_verified: email !== '',
    name: name ?? '',
    idp: { provider: 'cursor', sub: idpSub },
    kind: 'person',
    ver: IDENTITY_VERSION,
  };
  const base = {
    verified: true as const,
    simulated: true,
    token: '',
    sub,
    kind: 'person' as const,
    userId: Number(/^user:(\d+)$/.exec(sub)?.[1] ?? 0),
    email,
    emailVerified: email !== '',
    name: name ?? '',
    idp: { provider: 'cursor' as const, sub: idpSub },
    stage: 'production' as const,
    expiresAt: new Date(now + DEV_VIEWER_TTL_MS),
    claims,
  };
  if (teamId === undefined && teamRole === undefined) {
    claims.app_visibility = 'private';
    return { ...base, appVisibility: 'private' };
  }
  if (typeof teamId === 'number' && (teamRole === 'admin' || teamRole === 'member')) {
    claims.app_visibility = 'team';
    claims.team_id = teamId;
    claims.team_role = teamRole;
    return { ...base, appVisibility: 'team', teamId, teamRole };
  }
  return { verified: false, reason: 'dev_viewer_invalid' };
}

function identityHeader(request: IdentityRequest, header: string): string | undefined {
  if (typeof request !== 'object' || request === null) {
    return undefined;
  }
  const headers = headersOf(request);
  if (hasGet(headers)) {
    const value = headers.get(header);
    return typeof value === 'string' ? value : undefined;
  }
  let value: HeaderValue = headers[header];
  if (value === undefined) {
    const key = Object.keys(headers).find((name) => name.toLowerCase() === header);
    value = key === undefined ? undefined : headers[key];
  }
  if (Array.isArray(value)) {
    value = value.join(', ');
  }
  return typeof value === 'string' ? value : undefined;
}

function headersOf(request: IdentityRequest): HeadersLike {
  const nested: unknown = (request as { headers?: unknown }).headers;
  if (typeof nested === 'object' && nested !== null && !Array.isArray(nested)) {
    return nested as HeadersLike;
  }
  return request as HeadersLike;
}

function hasGet(headers: HeadersLike): headers is { get(name: string): string | null | undefined } {
  return typeof (headers as { get?: unknown }).get === 'function';
}

function fail(
  status: 401 | 403,
  reason: IdentityFailureReason | 'forbidden',
  options: RequireOptions
): Response {
  if (options.onFailure === 'throw') {
    throw new IdentityError(status, reason);
  }
  return new Response(JSON.stringify({ error: status === 401 ? 'unauthorized' : 'forbidden', reason }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type ParsedToken = {
  kid: string | undefined;
  claims: IdentityClaims;
  signed: BufferSource;
  signature: BufferSource;
};

function parseToken(token: string): ParsedToken | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return undefined;
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJson(headerPart);
  const claims = decodeJson(payloadPart);
  const signature = decodeBase64Url(signaturePart);
  if (header === undefined || claims === undefined || signature === undefined) {
    return undefined;
  }
  if (header.alg !== 'RS256' || (header.kid !== undefined && typeof header.kid !== 'string')) {
    return undefined;
  }
  return {
    kid: header.kid,
    claims,
    signed: new TextEncoder().encode(headerPart + '.' + payloadPart),
    signature,
  };
}

function decodeJson(part: string): Record<string, unknown> | undefined {
  const bytes = decodeBase64Url(part);
  if (bytes === undefined) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function decodeBase64Url(part: string): BufferSource | undefined {
  if (part === '' || !/^[A-Za-z0-9_-]+$/.test(part)) {
    return undefined;
  }
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return undefined;
  }
}

type KeySet = { keys: Map<string, CryptoKey>; fetchedAt: number };
const keySets = new Map<string, Promise<KeySet>>();
const failedAt = new Map<string, number>();

async function keyFor(issuer: string, kid: string | undefined): Promise<CryptoKey | undefined> {
  const cached = loadKeySet(issuer);
  let keySet = await cached;
  let key = pickKey(keySet, kid);
  if (key === undefined && Date.now() - keySet.fetchedAt > JWKS_REFETCH_COOLDOWN_MS) {
    if (keySets.get(issuer) === cached) {
      keySets.delete(issuer);
    }
    keySet = await loadKeySet(issuer);
    key = pickKey(keySet, kid);
  }
  return key;
}

function pickKey(keySet: KeySet, kid: string | undefined): CryptoKey | undefined {
  if (kid !== undefined) {
    return keySet.keys.get(kid);
  }
  return keySet.keys.size === 1 ? keySet.keys.values().next().value : undefined;
}

function loadKeySet(issuer: string): Promise<KeySet> {
  let pending = keySets.get(issuer);
  if (pending === undefined) {
    const lastFailure = failedAt.get(issuer);
    if (lastFailure !== undefined && Date.now() - lastFailure < JWKS_REFETCH_COOLDOWN_MS) {
      return Promise.reject(new Error('identity issuer fetch failed recently; not retrying yet'));
    }
    pending = fetchKeySet(issuer).catch((error: unknown) => {
      keySets.delete(issuer);
      failedAt.set(issuer, Date.now());
      throw error;
    });
    keySets.set(issuer, pending);
  }
  return pending;
}

async function fetchKeySet(issuer: string): Promise<KeySet> {
  const jwks = await fetchJson(issuer + '/keys');
  if (!Array.isArray(jwks.keys)) {
    throw new Error('identity issuer JWKS has no keys');
  }
  const keys = new Map<string, CryptoKey>();
  for (const candidate of jwks.keys as unknown[]) {
    const jwk = candidate as {
      kty?: unknown;
      kid?: unknown;
      n?: unknown;
      e?: unknown;
      alg?: unknown;
      use?: unknown;
    };
    if (
      jwk.kty !== 'RSA' ||
      typeof jwk.kid !== 'string' ||
      typeof jwk.n !== 'string' ||
      typeof jwk.e !== 'string' ||
      (jwk.alg !== undefined && jwk.alg !== 'RS256') ||
      (jwk.use !== undefined && jwk.use !== 'sig')
    ) {
      continue;
    }
    keys.set(
      jwk.kid,
      await crypto.subtle.importKey(
        'jwk',
        { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      )
    );
  }
  return { keys, fetchedAt: Date.now() };
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error('identity issuer returned ' + response.status + ' for ' + url);
    }
    const value: unknown = await response.json();
    if (typeof value !== 'object' || value === null) {
      throw new Error('identity issuer returned a non-object document');
    }
    return value as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

function identityFromClaims(token: string, claims: IdentityClaims, source: TokenSource): Identity {
  const {
    sub,
    exp,
    email,
    email_verified: emailVerified,
    name,
    idp,
    app_visibility: appVisibility,
  } = claims;
  const stage: IdentityStage = claims.stage === 'preview' ? 'preview' : 'production';
  if (
    typeof sub !== 'string' ||
    typeof exp !== 'number' ||
    typeof email !== 'string' ||
    typeof emailVerified !== 'boolean' ||
    typeof name !== 'string' ||
    typeof idp !== 'object' ||
    idp === null ||
    !('provider' in idp) ||
    idp.provider !== 'cursor' ||
    !('sub' in idp) ||
    typeof idp.sub !== 'string'
  ) {
    return { verified: false, reason: 'invalid_claims' };
  }
  const base = {
    verified: true as const,
    simulated: false,
    token,
    sub,
    email,
    emailVerified,
    name,
    idp: { provider: 'cursor' as const, sub: idp.sub },
    stage,
    expiresAt: new Date(exp * 1000),
    claims,
  };
  const personFormat =
    source === 'person' || (source === 'forwarded' && claims.ver === undefined && claims.kind === undefined);
  if (personFormat) {
    if (claims.kind !== undefined && claims.kind !== 'person') {
      return { verified: false, reason: 'invalid_claims' };
    }
  } else if (claims.ver !== IDENTITY_VERSION) {
    return { verified: false, reason: 'invalid_claims' };
  } else if (claims.kind === 'key') {
    return keyIdentityFromClaims(base, claims);
  } else if (claims.kind !== 'person') {
    return { verified: false, reason: 'invalid_claims' };
  }
  const userId = /^user:(\d+)$/.exec(sub);
  if (userId === null) {
    return { verified: false, reason: 'invalid_claims' };
  }
  const person = { ...base, kind: 'person' as const, userId: Number(userId[1]) };
  if (appVisibility === 'private') {
    return { ...person, appVisibility };
  }
  const { team_id: teamId, team_role: teamRole } = claims;
  if (appVisibility === 'team' && typeof teamId === 'number' && (teamRole === 'admin' || teamRole === 'member')) {
    return { ...person, appVisibility, teamId, teamRole };
  }
  return { verified: false, reason: 'invalid_claims' };
}

function keyIdentityFromClaims(base: IdentityBase, claims: IdentityClaims): Identity {
  const {
    owner_user_id: ownerUserId,
    owner_team_id: ownerTeamId,
    app_visibility: appVisibility,
    team_id: teamId,
    team_role: teamRole,
  } = claims;
  const owner =
    typeof ownerUserId === 'number' && ownerTeamId === undefined
      ? { ownerUserId }
      : typeof ownerTeamId === 'number' && ownerUserId === undefined
        ? { ownerTeamId }
        : undefined;
  if (base.email !== '' || base.emailVerified !== false || owner === undefined) {
    return { verified: false, reason: 'invalid_claims' };
  }
  const key = { ...base, email: '' as const, emailVerified: false as const, kind: 'key' as const, ...owner };
  if (appVisibility === 'team' && typeof teamId === 'number' && teamRole === 'service') {
    return { ...key, appVisibility, teamId, teamRole };
  }
  if ((appVisibility === 'private' || appVisibility === 'public') && teamId === undefined && teamRole === undefined) {
    return { ...key, appVisibility };
  }
  return { verified: false, reason: 'invalid_claims' };
}
