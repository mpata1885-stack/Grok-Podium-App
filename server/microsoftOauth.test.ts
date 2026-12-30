import assert from 'node:assert/strict';
import type { Request } from 'express';

delete process.env.MICROSOFT_REQUEST_MAIL_READ;

const { buildMicrosoftAuthorizeUrl, microsoftOauthScopes, microsoftRequestsMailRead } = await import('./microsoft.ts');

const req = {
  protocol: 'https',
  headers: { host: 'dispatchflow.example' },
} as Request;

assert.equal(microsoftRequestsMailRead(), false);
assert.deepEqual(microsoftOauthScopes(), ['offline_access', 'User.Read', 'Mail.Send']);

const defaultUrl = new URL(buildMicrosoftAuthorizeUrl(req, 'state-default'));
const defaultScopes = String(defaultUrl.searchParams.get('scope') || '')
  .split(/\s+/)
  .filter(Boolean);
assert.deepEqual(defaultScopes, ['offline_access', 'User.Read', 'Mail.Send']);
assert.equal(defaultScopes.includes('Mail.Read'), false);
assert.equal(defaultUrl.searchParams.get('scope')?.includes('Mail.Read'), false);

process.env.MICROSOFT_REQUEST_MAIL_READ = 'true';
assert.equal(microsoftRequestsMailRead(), true);
assert.equal(microsoftOauthScopes().includes('Mail.Read'), true);
const optedInUrl = new URL(buildMicrosoftAuthorizeUrl(req, 'state-mail-read'));
assert.equal(String(optedInUrl.searchParams.get('scope') || '').includes('Mail.Read'), true);

process.env.MICROSOFT_REQUEST_MAIL_READ = 'false';
assert.equal(microsoftRequestsMailRead(), false);
assert.equal(
  String(new URL(buildMicrosoftAuthorizeUrl(req, 'state-false')).searchParams.get('scope') || '').includes('Mail.Read'),
  false
);

console.log('microsoftOauth.test.ts passed');
