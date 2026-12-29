import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { PREFERRED_PODIUM_LOCATION_UID } from './podiumLocationGuard.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-lead-intake-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.APP_BASE_URL = 'http://127.0.0.1';

const { openStore, putDoc, getDoc, listDocs, savePodiumConnection, getMeta } = await import('./store.ts');
const {
  isPodiumLeadIntakePaused,
  setPodiumLeadIntakePaused,
  PODIUM_LEAD_INTAKE_PAUSED_META,
} = await import('./podiumLeadIntake.ts');
const {
  hydratePodiumContactByUid,
  registerPodiumRoutes,
  searchLocalAndPodiumContacts,
  syncPodiumIntoDispatchFlow,
  upsertLeadFromPodium,
} = await import('./podium.ts');
const { searchCustomers } = await import('./estimatesApi.ts');
const { registerWorkspaceRoutes } = await import('./workspaceApi.ts');

openStore();

assert.equal(getMeta(PODIUM_LEAD_INTAKE_PAUSED_META), '');
assert.equal(isPodiumLeadIntakePaused(), true);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

savePodiumConnection({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
});

putDoc('salesLeads', 'lead-existing-paused', {
  ownerId: 'podium',
  customerName: 'Existing Paused',
  customerPhone: '5085550199',
  customerEmail: '',
  address: '',
  notes: 'Keep me',
  estimates: [],
  status: 'open',
  source: 'Podium',
  podiumContactUid: 'uid-existing-paused',
  createdDate: '2026-12-01',
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
});

{
  const created = upsertLeadFromPodium({
    contactUid: 'uid-new-paused',
    name: 'Should Not Create',
    phone: '5085550101',
    email: 'paused@example.com',
    address: '',
    note: 'Podium contact.created.',
  });
  assert.equal(created.created, false);
  assert.equal(created.leadId, '');
  assert.equal(
    listDocs('salesLeads').some((row) => String(row.data.podiumContactUid || '') === 'uid-new-paused'),
    false
  );

  const updated = upsertLeadFromPodium({
    contactUid: 'uid-existing-paused',
    name: 'Renamed While Paused',
    phone: '5085550199',
    email: 'changed@example.com',
    address: '1 Main St',
    note: 'Podium contact.updated for Renamed While Paused.',
  });
  assert.equal(updated.leadId, 'lead-existing-paused');
  assert.equal(getDoc('salesLeads', 'lead-existing-paused')?.customerName, 'Existing Paused');
  assert.equal(getDoc('salesLeads', 'lead-existing-paused')?.notes, 'Keep me');
}

const liveContact = {
  uid: 'uid-live-paused',
  name: 'Live Paused Contact',
  phoneNumbers: ['+15085550111'],
  emails: ['live-paused@example.com'],
};

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/locations')) {
    return jsonResponse({ data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical' }] });
  }
  if (url.includes('/contacts?')) {
    return jsonResponse({ data: [liveContact] });
  }
  if (url.includes('/conversations?')) {
    return jsonResponse({
      data: [
        {
          uid: 'conversation-paused',
          contactUid: liveContact.uid,
          contactName: liveContact.name,
          contact: liveContact,
          lastItemAt: '2026-12-28T12:00:00.000Z',
          updatedAt: '2026-12-28T12:00:00.000Z',
          lastItem: { body: 'Need a quote', createdAt: '2026-12-28T12:00:00.000Z' },
        },
      ],
    });
  }
  if (url.includes('/conversations/') && url.includes('/messages')) {
    return jsonResponse({ data: [{ uid: 'msg-paused', body: 'Need a quote' }] });
  }
  if (url.includes('/contacts/')) {
    return jsonResponse({ data: liveContact });
  }
  if (url.includes('/phones/') || url.includes('phone')) {
    return jsonResponse({ data: liveContact });
  }
  return jsonResponse({ data: liveContact });
}) as typeof fetch;

try {
  const beforeCount = listDocs('salesLeads').length;
  const live = await searchLocalAndPodiumContacts('5085550111');
  assert.equal(
    live.customers.some((hit) => hit.customerName === 'Live Paused Contact'),
    true
  );
  const hydrated = await hydratePodiumContactByUid(liveContact.uid);
  assert.equal(hydrated?.customerName, 'Live Paused Contact');
  const estimateHits = await searchCustomers('5085550111', 50);
  assert.equal(
    estimateHits.some((hit) => hit.podiumContactUid === liveContact.uid || hit.customerName === 'Live Paused Contact'),
    true
  );
  const sync = await syncPodiumIntoDispatchFlow();
  assert.equal(sync.leadsCreated, 0);
  assert.equal(listDocs('salesLeads').length, beforeCount);
  assert.equal(
    listDocs('salesLeads').some((row) => String(row.data.podiumContactUid || '') === liveContact.uid),
    false
  );
} finally {
  globalThis.fetch = originalFetch;
}

async function withServer(handler: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { actor: { uid: string; email: string; name: string; role: 'admin' } }).actor = {
      uid: 'user:test',
      email: 'matt@example.com',
      name: 'Matt',
      role: 'admin',
    };
    next();
  });
  registerWorkspaceRoutes(app);
  registerPodiumRoutes(app);
  app.post('/api/podium/parse-lead', (req, res) => {
    if (isPodiumLeadIntakePaused()) {
      res.status(409).json({ error: 'Podium lead import is paused.' });
      return;
    }
    res.json({ draft: req.body });
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to bind test server.');
  try {
    await handler(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

await withServer(async (baseUrl) => {
  const webhook = await fetch(`${baseUrl}/api/podium/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      metadata: { eventType: 'contact.created', eventUid: 'evt-paused-create' },
      data: {
        uid: 'uid-webhook-paused',
        name: 'Webhook Paused',
        phoneNumbers: ['+15085550122'],
      },
      locationUid: PREFERRED_PODIUM_LOCATION_UID,
    }),
  });
  assert.equal(webhook.status, 200);
  const webhookBody = (await webhook.json()) as { ok?: boolean; skipped?: boolean; paused?: boolean };
  assert.equal(webhookBody.ok, true);
  assert.equal(webhookBody.skipped, true);
  assert.equal(
    listDocs('salesLeads').some((row) => String(row.data.podiumContactUid || '') === 'uid-webhook-paused'),
    false
  );

  const parseLead = await fetch(`${baseUrl}/api/podium/parse-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawText: 'Name: Paused Import' }),
  });
  assert.equal(parseLead.status, 409);

  const createLead = await fetch(`${baseUrl}/api/sales-leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Manual Podium Import',
      source: 'Podium',
      customerPhone: '5085550133',
    }),
  });
  assert.equal(createLead.status, 409);

  const intake = await fetch(`${baseUrl}/api/podium/lead-intake`);
  assert.equal(intake.status, 200);
  const intakeBody = (await intake.json()) as { podiumLeadIntakePaused?: boolean };
  assert.equal(intakeBody.podiumLeadIntakePaused, true);
});

setPodiumLeadIntakePaused(false);
assert.equal(isPodiumLeadIntakePaused(), false);
const resumed = upsertLeadFromPodium({
  contactUid: 'uid-live-paused',
  name: 'Resumed Lead',
  phone: '5085550144',
  email: '',
  address: '',
  note: 'Podium contact.created.',
});
assert.equal(resumed.created, true);
assert.equal(getDoc('salesLeads', resumed.leadId)?.customerName, 'Resumed Lead');
assert.equal(getDoc('salesLeads', resumed.leadId)?.podiumContactUid, 'uid-live-paused');

console.log('Podium lead intake pause tests passed.');
