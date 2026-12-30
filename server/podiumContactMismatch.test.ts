import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  compareEstimateToPodiumContact,
  describePodiumContactMismatches,
} from '../src/utils/podiumContactMatch.ts';
import {
  BLOCKED_PODIUM_LOCATION_UID,
  PREFERRED_PODIUM_LOCATION_UID,
} from './podiumLocationGuard.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-contact-mismatch-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.APP_BASE_URL = 'https://dispatchflow-hvac-production.up.railway.app';

const { openStore, savePodiumConnection, setMeta, putDoc } = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');
const { resetPodiumEstimateAttributeCache } = await import('./podium.ts');

openStore();

{
  const formatted = compareEstimateToPodiumContact({
    estimateName: '  Matt   Pat ',
    estimatePhone: '(617) 420-2088',
    contactName: 'matt pat',
    contactPhone: '+16174202088',
  });
  assert.equal(formatted.bothMatch, true);
}

{
  const mismatch = compareEstimateToPodiumContact({
    estimateName: 'Matt Pat',
    estimatePhone: '(617) 420-2088',
    contactName: 'Matt Patalano',
    contactPhone: '+16174202088',
  });
  assert.equal(mismatch.nameMatches, false);
  assert.equal(mismatch.phoneMatches, true);
  assert.deepEqual(mismatch.mismatches, ['name']);
  assert.match(
    describePodiumContactMismatches({
      estimateName: 'Matt Pat',
      estimatePhone: '(617) 420-2088',
      contactName: 'Matt Patalano',
      contactPhone: '+16174202088',
    }).join(' '),
    /name does not match/i
  );
}

{
  const mismatch = compareEstimateToPodiumContact({
    estimateName: 'Matt Pat',
    estimatePhone: '(617) 420-2088',
    contactName: 'Matt Pat',
    contactPhone: '',
  });
  assert.equal(mismatch.nameMatches, true);
  assert.equal(mismatch.phoneMatches, false);
  assert.deepEqual(mismatch.mismatches, ['phone']);
}

const MATT_PAT_UID = '01a2a25f-0de3-7d72-ae54-32bba0fee948';
const MATT_PATALANO_UID = '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9';
const ATTR_NUMBER = 'attr-latest-estimate-number';
const ATTR_STATUS = 'attr-estimate-status';
const ATTR_LINK = 'attr-latest-estimate-link';
const ATTR_PRICE = 'attr-approved-estimate-price';

interface RecordedCall {
  method: string;
  url: string;
  body: Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseBody(init?: RequestInit): Record<string, unknown> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(init.body);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

resetPodiumEstimateAttributeCache();
setMeta('podium_estimate_contact_attributes', '');
savePodiumConnection({
  accessToken: 'podium-access',
  refreshToken: 'podium-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
  scopes: 'read_contacts write_contacts read_messages write_messages read_locations',
  tokenType: 'Bearer',
});

putDoc('salesLeads', 'lead-matt-pat', {
  customerName: 'Matt Pat',
  customerPhone: '',
  customerEmail: 'mpata1885@gmail.com',
  podiumContactUid: MATT_PAT_UID,
  source: 'Podium',
});
putDoc('salesLeads', 'lead-matt-patalano', {
  customerName: 'Matt Patalano',
  customerPhone: '+16174202088',
  customerEmail: '',
  podiumContactUid: MATT_PATALANO_UID,
  source: 'Podium',
});

const originalFetch = globalThis.fetch;
const calls: RecordedCall[] = [];
const attributes = [
  { uid: ATTR_NUMBER, label: 'Latest Estimate #' },
  { uid: ATTR_STATUS, label: 'Estimate Status' },
  { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT' },
  { uid: ATTR_LINK, label: 'Estimate Link', dataType: 'URL' },
];

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) {
    return originalFetch(input, init);
  }
  const method = String(init?.method || 'GET').toUpperCase();
  const body = parseBody(init);
  calls.push({ method, url, body });
  if (url.includes('/v4/locations')) {
    return jsonResponse({
      data: [
        { uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical', archived: false },
        { uid: BLOCKED_PODIUM_LOCATION_UID, name: 'Test Location A', archived: false },
      ],
    });
  }
  if (url.includes('/v4/contact_attributes') && method === 'GET') {
    return jsonResponse({ data: attributes });
  }
  if (url.includes('/v4/contacts/') && url.includes('/attributes/')) {
    return jsonResponse({ data: { ok: true } }, 202);
  }
  if (
    url.includes(`/v4/contacts/${MATT_PAT_UID}`) ||
    url.includes('/v4/contacts/conv-matt-pat') ||
    url.includes('/v4/contacts/mpata1885%40gmail.com') ||
    url.includes('/v4/contacts/mpata1885@gmail.com')
  ) {
    return jsonResponse({
      data: {
        uid: MATT_PAT_UID,
        name: 'Matt Pat',
        phoneNumbers: [],
        emails: ['mpata1885@gmail.com'],
        conversations: [{ uid: 'conv-matt-pat' }],
      },
    });
  }
  if (
    url.includes('/v4/contacts/+16174202088') ||
    url.includes('/v4/contacts/%2B16174202088') ||
    url.includes(`/v4/contacts/${MATT_PATALANO_UID}`)
  ) {
    return jsonResponse({
      data: {
        uid: MATT_PATALANO_UID,
        name: 'Matt Patalano',
        phoneNumbers: ['+16174202088'],
        emails: [],
        conversations: [{ uid: 'conv-matt-patalano' }],
      },
    });
  }
  if (url.includes('/v4/conversations') && method === 'GET') {
    return jsonResponse({ data: [] });
  }
  return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
}) as typeof fetch;

const app = express();
app.use(express.json());
registerEstimateRoutes(app);
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') {
  throw new Error('Unable to bind test server.');
}
const baseUrl = `http://127.0.0.1:${address.port}`;

try {
  const check = await fetch(`${baseUrl}/api/estimates/podium-contact-check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Matt Pat',
      customerPhone: '(617) 420-2088',
      podiumContactUid: MATT_PAT_UID,
    }),
  });
  assert.equal(check.ok, true);
  const checkBody = (await check.json()) as {
    bothMatch: boolean;
    mismatches: string[];
    contact: { uid: string; name: string };
  };
  assert.equal(checkBody.bothMatch, false);
  assert.deepEqual(checkBody.mismatches, ['phone']);
  assert.equal(checkBody.contact.uid, MATT_PAT_UID);
  assert.equal(checkBody.contact.name, 'Matt Pat');

  const created = await fetch(`${baseUrl}/api/estimates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Matt Pat',
      customerPhone: '(617) 420-2088',
      customerEmail: 'mpata1885@gmail.com',
      podiumContactUid: MATT_PAT_UID,
    }),
  });
  assert.equal(created.ok, true);
  const createdBody = (await created.json()) as {
    estimate: { id: string; podiumContactUid: string; podiumSyncStatus: string; podiumSyncError: string };
  };
  assert.equal(createdBody.estimate.podiumContactUid, MATT_PAT_UID);
  assert.equal(createdBody.estimate.podiumSyncStatus, 'skipped');
  assert.match(createdBody.estimate.podiumSyncError, /does not match/i);
  assert.equal(
    calls.some((call) => call.url.includes('/attributes/') && (call.method === 'POST' || call.method === 'PATCH')),
    false
  );
  assert.equal(
    calls.some((call) => call.url.includes('/v4/contacts/+16174202088')),
    false
  );

  const confirmed = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Matt Pat',
      customerPhone: '(617) 420-2088',
      podiumContactUid: MATT_PAT_UID,
      confirmPodiumContactMismatch: true,
    }),
  });
  assert.equal(confirmed.ok, true);
  const confirmedBody = (await confirmed.json()) as {
    estimate: { podiumContactUid: string; podiumSyncStatus: string; podiumContactMismatchConfirmedUid: string };
  };
  assert.equal(confirmedBody.estimate.podiumContactUid, MATT_PAT_UID);
  assert.equal(confirmedBody.estimate.podiumSyncStatus, 'synced');
  assert.equal(confirmedBody.estimate.podiumContactMismatchConfirmedUid, MATT_PAT_UID);
  const attributeWrites = calls.filter(
    (call) => call.url.includes('/attributes/') && (call.method === 'POST' || call.method === 'PATCH')
  );
  assert.equal(attributeWrites.length >= 1, true);
  assert.equal(
    attributeWrites.every((call) => call.url.includes(`/attributes/${ATTR_LINK}`)),
    true
  );
  assert.equal(
    calls.some((call) => call.url.includes(`/attributes/${ATTR_NUMBER}`) || call.url.includes(`/attributes/${ATTR_STATUS}`) || call.url.includes(`/attributes/${ATTR_PRICE}`)),
    false
  );
  assert.equal(
    attributeWrites.every(
      (call) =>
        call.url.includes(`/v4/contacts/${MATT_PAT_UID}/attributes/`) ||
        call.url.includes('/v4/contacts/conv-matt-pat/attributes/') ||
        call.url.includes('/v4/contacts/mpata1885%40gmail.com/attributes/') ||
        call.url.includes('/v4/contacts/mpata1885@gmail.com/attributes/')
    ),
    true
  );
  assert.equal(
    attributeWrites.some((call) => call.url.includes(MATT_PATALANO_UID) || call.url.includes('+16174202088')),
    false
  );
  assert.equal(
    calls.some(
      (call) =>
        call.method === 'GET' &&
        (call.url.includes('/v4/contacts/+16174202088') || call.url.includes('/v4/contacts/%2B16174202088'))
    ),
    true
  );
} finally {
  globalThis.fetch = originalFetch;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

console.log('Podium contact name and phone mismatch tests passed.');
