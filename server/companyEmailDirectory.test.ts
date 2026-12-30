import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  BLOCKED_PODIUM_LOCATION_UID,
  PREFERRED_PODIUM_LOCATION_UID,
} from './podiumLocationGuard.ts';
import {
  isCompanyEmailAddress,
  mergeEmailRecipients,
} from '../src/utils/companyEmail.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-email-directory-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.MICROSOFT_CLIENT_ID = 'ms-client-id';
process.env.MICROSOFT_CLIENT_SECRET = 'ms-client-secret';
process.env.APP_BASE_URL = 'https://dispatchflow-hvac-production.up.railway.app';

const { openStore, putDoc, putEstimate, savePodiumConnection, saveMicrosoftTokens } = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');
const {
  mapPodiumCompanyDirectoryUser,
  podiumUserBelongsToAllowedLocation,
} = await import('./podium.ts');

openStore();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function withServer(handler: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { actor: { name: string; email: string } }).actor = {
      name: 'Matt',
      email: 'mpatalano@monomoymechanical.com',
    };
    next();
  });
  registerEstimateRoutes(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Unable to bind test server.');
  }
  try {
    await handler(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

{
  assert.equal(isCompanyEmailAddress('Matt@MonomoyMechanical.com'), true);
  assert.equal(isCompanyEmailAddress('office@example.com'), false);
  assert.deepEqual(
    mergeEmailRecipients('office@monomoymechanical.com, pat@example.com', [
      'JHoule@monomoymechanical.com',
      'office@monomoymechanical.com',
    ]),
    ['office@monomoymechanical.com', 'pat@example.com', 'JHoule@monomoymechanical.com']
  );
}

{
  const mapped = mapPodiumCompanyDirectoryUser({
    uid: 'user-1',
    email: 'jhoule@monomoymechanical.com',
    firstName: 'Jason',
    lastName: 'Houle',
    archived: false,
  });
  assert.deepEqual(mapped, {
    uid: 'user-1',
    email: 'jhoule@monomoymechanical.com',
    name: 'Jason Houle',
  });
  assert.equal(
    mapPodiumCompanyDirectoryUser({
      uid: 'user-archived',
      email: 'old@monomoymechanical.com',
      archived: true,
    }),
    null
  );
  assert.equal(
    podiumUserBelongsToAllowedLocation(
      { locations: [{ uid: BLOCKED_PODIUM_LOCATION_UID }] },
      PREFERRED_PODIUM_LOCATION_UID
    ),
    false
  );
  assert.equal(
    podiumUserBelongsToAllowedLocation(
      { locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }] },
      PREFERRED_PODIUM_LOCATION_UID
    ),
    true
  );
}

savePodiumConnection({
  accessToken: 'podium-access',
  refreshToken: 'podium-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
  scopes: 'read_users read_locations',
  tokenType: 'Bearer',
});
saveMicrosoftTokens({
  accessToken: 'ms-access',
  refreshToken: 'ms-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  userEmail: 'mpatalano@monomoymechanical.com',
  displayName: 'Matt Patalano',
});
putDoc('salesLeads', 'lead-company-email', {
  customerName: 'Podium Lead',
  customerEmail: 'permits@monomoymechanical.com',
});
putDoc('salesLeads', 'lead-gmail', {
  customerName: 'Homeowner',
  customerEmail: 'pat@example.com',
});
putEstimate({
  id: 'est-company-cc',
  shareToken: 'share-company-cc',
  estimateNumber: 'EST-1999',
  status: 'Draft',
  customerName: 'Chris Liberty',
  searchText: 'chris',
  data: {
    customerName: 'Chris Liberty',
    customerEmail: 'cliberty@monomoymechanical.com',
  },
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
  emailedAt: '',
  emailedTo: '',
  emailSendCount: 0,
  systemSummary: '',
});

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/v4/locations')) {
    return jsonResponse({
      data: [
        { uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical, LLC', archived: false },
        { uid: BLOCKED_PODIUM_LOCATION_UID, name: 'Test Location A', archived: false },
      ],
    });
  }
  if (url.includes('/v4/users')) {
    return jsonResponse({
      data: [
        {
          uid: 'podium-jason',
          email: 'jhoule@monomoymechanical.com',
          firstName: 'Jason',
          lastName: 'Houle',
          archived: false,
          locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }],
        },
        {
          uid: 'podium-gmail',
          email: 'tech@gmail.com',
          firstName: 'Personal',
          lastName: 'Inbox',
          archived: false,
          locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }],
        },
        {
          uid: 'podium-test-location',
          email: 'tester@monomoymechanical.com',
          firstName: 'Test',
          lastName: 'Location',
          archived: false,
          locations: [{ uid: BLOCKED_PODIUM_LOCATION_UID }],
        },
      ],
      metadata: {},
    });
  }
  if (url.includes('graph.microsoft.com/v1.0/me')) {
    return jsonResponse({
      mail: 'mpatalano@monomoymechanical.com',
      displayName: 'Matt Patalano',
      userPrincipalName: 'mpatalano@monomoymechanical.com',
    });
  }
  if (url.includes('graph.microsoft.com/v1.0/users')) {
    return jsonResponse({ error: { message: 'Insufficient privileges to complete the operation.' } }, 403);
  }
  throw new Error(`Unexpected fetch in company email directory test: ${url}`);
}) as typeof fetch;

try {
  await withServer(async (baseUrl) => {
    const response = await originalFetch(`${baseUrl}/api/company-emails`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      recipients: Array<{ email: string; name: string; sources: string[] }>;
      sources: {
        podium: { ok: boolean; error: string | null };
        microsoft: { ok: boolean; error: string | null };
        app: { ok: boolean };
      };
    };
    const emails = body.recipients.map((item) => item.email);
    assert.deepEqual(emails, [
      'cliberty@monomoymechanical.com',
      'jhoule@monomoymechanical.com',
      'mpatalano@monomoymechanical.com',
      'permits@monomoymechanical.com',
    ]);
    assert.equal(emails.includes('tech@gmail.com'), false);
    assert.equal(emails.includes('tester@monomoymechanical.com'), false);
    assert.equal(emails.includes('pat@example.com'), false);
    const jason = body.recipients.find((item) => item.email === 'jhoule@monomoymechanical.com');
    assert.equal(jason?.name, 'Jason Houle');
    assert.equal(jason?.sources.includes('podium'), true);
    assert.equal(body.sources.podium.ok, true);
    assert.equal(body.sources.microsoft.ok, true);
    assert.match(String(body.sources.microsoft.error), /User\.Read\.All/);
    assert.equal(body.sources.app.ok, true);
  });
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Company email directory and CC recipient tests passed.');
