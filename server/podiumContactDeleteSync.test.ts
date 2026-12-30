import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { PREFERRED_PODIUM_LOCATION_UID } from './podiumLocationGuard.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-contact-delete-sync-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.APP_BASE_URL = 'http://127.0.0.1';

const { openStore, putDoc, getDoc, listDocs, savePodiumConnection, putEstimate, getEstimate } =
  await import('./store.ts');
const { registerPodiumRoutes, syncPodiumIntoDispatchFlow, webhookEventsForScopes } = await import(
  './podium.ts'
);
const { searchCustomers } = await import('./estimatesApi.ts');
const { loadCurrentPodiumContactUids, rememberCurrentPodiumContactUid } = await import(
  './podiumContactReconcile.ts'
);

openStore();
const { setPodiumLeadIntakePaused } = await import('./podiumLeadIntake.ts');
setPodiumLeadIntakePaused(false);

const DELETED_V4_UID = '1d79aa02-81f6-4739-b117-1dd20271e676';
const DELETED_V7_UID = '01a29f03-9ee4-7aec-baa8-4d06540d2338';
const STALE_JASON_UID = '35e67e8b-c48e-41d8-a57d-56a916d724c6';
const CURRENT_JASON_UID = '01a25141-49ef-7dfa-bda3-cf6d338febfb';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function uuidV7FromMs(timestampMs: number, suffix: string): string {
  const hex = timestampMs.toString(16).padStart(12, '0');
  const rest = suffix.replace(/[^0-9a-f]/gi, '').padEnd(20, '0').slice(0, 20);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${rest.slice(0, 3)}-${rest.slice(3, 7)}-${rest.slice(7, 19)}`;
}

function currentContacts(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const createdMs = Date.parse('2026-12-20T12:00:00.000Z') + index * 60_000;
    return {
      uid: uuidV7FromMs(createdMs, `bbbbbbbbbbbb${String(index).padStart(8, '0')}`),
      name: `Current Customer ${index}`,
      phoneNumbers: [`+1508558${String(4000 + index).slice(-4)}`],
      emails: [`current${index}@example.com`],
      createdAt: new Date(createdMs).toISOString(),
      updatedAt: new Date(createdMs).toISOString(),
    };
  });
}

function seedLead(input: {
  id: string;
  name: string;
  uid: string;
  phone?: string;
  email?: string;
  estimates?: unknown[];
}) {
  putDoc('salesLeads', input.id, {
    ownerId: 'podium',
    workspaceId: 'monomoy_mechanical_shared',
    customerName: input.name,
    customerPhone: input.phone || '',
    customerEmail: input.email || '',
    address: '',
    createdDate: '2026-12-22',
    notes: 'Source: Podium',
    estimatePageUrl: '',
    estimates: input.estimates || [],
    status: 'open',
    source: 'Podium',
    podiumContactUid: input.uid,
    podiumRecencyMs: Date.parse('2026-12-22T18:00:00.000Z'),
    createdAt: '2026-12-22T18:00:00.000Z',
    updatedAt: '2026-12-22T18:00:00.000Z',
    podiumSyncedAt: '2026-12-22T18:00:00.000Z',
  });
}

{
  const events = webhookEventsForScopes(['read_contacts', 'read_messages']);
  assert.equal(events.includes('contact.deleted'), true);
  assert.equal(events.includes('contact.merged'), true);
}

savePodiumConnection({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
  scopes: 'read_contacts read_messages read_locations',
});

seedLead({
  id: 'lead_mxyv1tcq_xg82syvq',
  name: 'Matthew Badalano',
  uid: DELETED_V4_UID,
  email: 'mpatalano@example.com',
});
seedLead({
  id: 'lead_mxyv1p7a_ggh9z4xp',
  name: 'Matthew Badalano',
  uid: DELETED_V7_UID,
  phone: '+17812610758',
  estimates: [{ id: 'lead-est-1', title: 'Old furnace', amount: 1200 }],
});
seedLead({
  id: 'lead-jason-stale',
  name: 'jason houle',
  uid: STALE_JASON_UID,
  phone: '+15082804974',
});
seedLead({
  id: 'lead-jason-current',
  name: 'jason houle',
  uid: CURRENT_JASON_UID,
  phone: '+15082804974',
});
putDoc('installJobs', 'job_old_install', {
  customerName: 'Jeff Cookson',
  customerPhone: '',
  customerEmail: '',
  address: '1 Install Way',
  status: 'completed',
  updatedAt: '2026-12-23T12:00:00.000Z',
  createdAt: '2026-12-23T12:00:00.000Z',
});
putEstimate({
  id: 'est-badalano-1',
  shareToken: 'share-badalano-1',
  estimateNumber: 'EST-1901',
  status: 'Draft',
  customerName: 'Matthew Badalano',
  searchText: 'matthew badalano',
  data: {
    id: 'est-badalano-1',
    customerName: 'Matthew Badalano',
    podiumContactUid: DELETED_V7_UID,
  },
  createdAt: '2026-12-22T18:00:00.000Z',
  updatedAt: '2026-12-22T18:00:00.000Z',
  emailedAt: '',
  emailedTo: '',
  emailSendCount: 0,
  systemSummary: '',
});

const liveContacts = [
  ...currentContacts(50),
  {
    uid: CURRENT_JASON_UID,
    name: 'jason houle',
    phoneNumbers: ['+15082804974'],
    emails: [],
    createdAt: '2026-12-22T19:00:00.000Z',
    updatedAt: '2026-12-22T19:00:00.000Z',
  },
];

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/locations')) {
    return jsonResponse({ data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical, LLC' }] });
  }
  if (url.includes('/contacts?')) {
    return jsonResponse({ data: liveContacts });
  }
  if (url.includes('/conversations?')) {
    return jsonResponse({
      data: [
        {
          uid: 'conversation-deleted-badalano',
          contactUid: DELETED_V7_UID,
          contactName: 'Matthew Badalano',
          contact: {
            uid: DELETED_V7_UID,
            name: 'Matthew Badalano',
            phoneNumbers: ['+17812610758'],
          },
          channel: { type: 'sms', identifier: '+17812610758' },
          lastItemAt: '2026-12-23T11:00:00.000Z',
          updatedAt: '2026-12-23T11:00:00.000Z',
        },
      ],
    });
  }
  if (url.includes('/conversations/') && url.includes('/messages')) {
    return jsonResponse({ data: [] });
  }
  if (url.includes('/contacts/')) {
    return jsonResponse({ message: 'not found' }, 404);
  }
  return jsonResponse({ message: `unexpected ${url}` }, 400);
}) as typeof fetch;

try {
  const before = await searchCustomers('Badalano', 50);
  assert.equal(before.length, 2);

  const sync = await syncPodiumIntoDispatchFlow();
  assert.equal(sync.contactsProcessed, 50);
  assert.equal(loadCurrentPodiumContactUids().has(DELETED_V4_UID), false);
  assert.equal(loadCurrentPodiumContactUids().has(DELETED_V7_UID), false);
  assert.equal(loadCurrentPodiumContactUids().has(CURRENT_JASON_UID), true);

  const afterNameSearch = await searchCustomers('Badalano', 50);
  assert.equal(afterNameSearch.length, 0);
  assert.equal(getDoc('salesLeads', 'lead_mxyv1tcq_xg82syvq'), null);
  const hiddenLead = getDoc('salesLeads', 'lead_mxyv1p7a_ggh9z4xp');
  assert.ok(hiddenLead);
  assert.equal(hiddenLead?.podiumDeleted, true);
  assert.equal(getEstimate('est-badalano-1')?.customerName, 'Matthew Badalano');
  assert.equal(getEstimate('est-badalano-1')?.data.podiumContactUid, DELETED_V7_UID);

  const jasonHits = await searchCustomers('jason houle', 50);
  assert.equal(jasonHits.length, 1);
  assert.equal(jasonHits[0]?.podiumContactUid, CURRENT_JASON_UID);
  assert.equal(getDoc('salesLeads', 'lead-jason-stale'), null);

  const newest = await searchCustomers('', 50);
  assert.equal(newest.length, 50);
  assert.equal(
    newest.some((hit) => hit.customerName === 'Matthew Badalano'),
    false
  );
  assert.equal(
    newest.some((hit) => hit.id === 'job_old_install' || hit.customerName === 'Jeff Cookson'),
    false
  );
  assert.equal(
    newest.every((hit) => Boolean(hit.podiumContactUid) && hit.source === 'Podium / Sales'),
    true
  );
  assert.equal(listDocs('installJobs').some((row) => row.id === 'job_old_install'), true);

  const resurrected = listDocs('salesLeads').filter(
    (row) => String(row.data.podiumContactUid || '') === DELETED_V7_UID && row.data.podiumDeleted !== true
  );
  assert.equal(resurrected.length, 0);
} finally {
  globalThis.fetch = originalFetch;
}

async function withServer(handler: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerPodiumRoutes(app);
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
  seedLead({
    id: 'lead-webhook-deleted',
    name: 'Deleted Webhook Customer',
    uid: 'uid-webhook-deleted',
    phone: '+15085550123',
  });
  rememberCurrentPodiumContactUid('uid-webhook-deleted');
  assert.equal((await searchCustomers('Deleted Webhook Customer', 50)).length, 1);
  putEstimate({
    id: 'est-webhook-deleted',
    shareToken: 'share-webhook-deleted',
    estimateNumber: 'EST-1902',
    status: 'Sent',
    customerName: 'Deleted Webhook Customer',
    searchText: 'deleted webhook customer',
    data: {
      id: 'est-webhook-deleted',
      customerName: 'Deleted Webhook Customer',
      podiumContactUid: 'uid-webhook-deleted',
    },
    createdAt: '2026-12-22T18:00:00.000Z',
    updatedAt: '2026-12-22T18:00:00.000Z',
    emailedAt: '',
    emailedTo: '',
    emailSendCount: 0,
    systemSummary: '',
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/podium/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: { eventType: 'contact.deleted', eventUid: 'evt-contact-deleted-1' },
        data: {
          before: {
            uid: 'uid-webhook-deleted',
            name: 'Deleted Webhook Customer',
            phoneNumbers: ['+15085550123'],
          },
        },
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
      }),
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ok?: boolean; skipped?: boolean };
    assert.equal(body.ok, true);
  });

  const search = await searchCustomers('Deleted Webhook Customer', 50);
  assert.equal(search.length, 0);
  assert.equal(getDoc('salesLeads', 'lead-webhook-deleted'), null);
  assert.equal(getEstimate('est-webhook-deleted')?.customerName, 'Deleted Webhook Customer');

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/podium/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: { eventType: 'message.received', eventUid: 'evt-message-deleted-contact' },
        data: {
          contactUid: 'uid-webhook-deleted',
          contact: {
            uid: 'uid-webhook-deleted',
            name: 'Deleted Webhook Customer',
            phoneNumbers: ['+15085550123'],
          },
          body: 'Are you still there?',
        },
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
      }),
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as { skipped?: boolean };
    assert.equal(body.skipped, true);
  });
  assert.equal((await searchCustomers('Deleted Webhook Customer', 50)).length, 0);
}

console.log('Podium deleted-contact sync, search cleanup, and estimate retention tests passed.');
