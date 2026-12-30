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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-estimate-fields-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.APP_BASE_URL = 'https://dispatchflow-hvac-production.up.railway.app';
delete process.env.PODIUM_ESTIMATE_FIELDS_ENABLED;

const { openStore, savePodiumConnection, setMeta, getEstimate } = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');
const {
  enabledPodiumEstimateAttributeKeys,
  enabledPodiumEstimateFieldLabels,
  registerPodiumRoutes,
  resetPodiumEstimateAttributeCache,
  PODIUM_REMOVE_DISABLED_FIELDS_CONFIRM,
} = await import('./podium.ts');

openStore();

const CONTACT_UID = 'contact-jane-1';
const CONVERSATION_UID = 'conv-jane-1';
const ATTR_NUMBER = 'attr-latest-estimate-number';
const ATTR_STATUS = 'attr-estimate-status';
const ATTR_OLD_LINK = 'attr-latest-estimate-link';
const ATTR_ESTIMATE_LINK = 'attr-estimate-link';
const ATTR_PRICE = 'attr-approved-estimate-price';
const ATTR_OTHER = 'attr-customer-notes';
const ATTR_CASE_MISMATCH = 'attr-estimate-status-lower';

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

function connectPodium(locationUid = PREFERRED_PODIUM_LOCATION_UID): void {
  savePodiumConnection({
    accessToken: 'podium-access',
    refreshToken: 'podium-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    locationUid,
    scopes: 'read_contacts write_contacts read_messages write_messages read_locations',
    tokenType: 'Bearer',
  });
}

function sampleTiers() {
  return [
    {
      key: 'good',
      title: 'Good',
      subtitle: '',
      summary: '',
      recommended: false,
      lineItems: [{ id: 'line-good', pricebookItemId: '', name: 'Good system', description: '', quantity: 1, unitPrice: 9800 }],
    },
    {
      key: 'better',
      title: 'Better',
      subtitle: '',
      summary: '',
      recommended: true,
      lineItems: [{ id: 'line-better', pricebookItemId: '', name: 'Better system', description: '', quantity: 1, unitPrice: 11200 }],
    },
    {
      key: 'best',
      title: 'Best',
      subtitle: '',
      summary: '',
      recommended: false,
      lineItems: [{ id: 'line-best', pricebookItemId: '', name: 'Best system', description: '', quantity: 1, unitPrice: 14500 }],
    },
  ];
}

async function withServer(
  register: (app: express.Express) => void,
  handler: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  register(app);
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
  assert.deepEqual(enabledPodiumEstimateAttributeKeys(), ['estimateLink']);
  assert.deepEqual(enabledPodiumEstimateFieldLabels(), ['Estimate Link']);
  process.env.PODIUM_ESTIMATE_FIELDS_ENABLED = 'all';
  assert.deepEqual(enabledPodiumEstimateAttributeKeys(), [
    'latestEstimateNumber',
    'estimateStatus',
    'estimateLink',
    'approvedEstimatePrice',
  ]);
  process.env.PODIUM_ESTIMATE_FIELDS_ENABLED = 'Latest Estimate #, Estimate Status';
  assert.deepEqual(enabledPodiumEstimateAttributeKeys(), [
    'latestEstimateNumber',
    'estimateStatus',
    'estimateLink',
  ]);
  delete process.env.PODIUM_ESTIMATE_FIELDS_ENABLED;
  assert.deepEqual(enabledPodiumEstimateFieldLabels(), ['Estimate Link']);
}

async function runEstimateScenario(options: {
  existingDisabledFields?: boolean;
  omitDisabledFields?: boolean;
  handler: (baseUrl: string, calls: RecordedCall[]) => Promise<void>;
}): Promise<void> {
  resetPodiumEstimateAttributeCache();
  setMeta('podium_estimate_contact_attributes', '');
  connectPodium();
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  const attributes = [
    ...(options.existingDisabledFields
      ? [
          { uid: ATTR_NUMBER, label: 'Latest Estimate #', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
          { uid: ATTR_STATUS, label: 'Estimate Status', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
          { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT', ownerResource: { type: 'PRODUCT' } },
          { uid: ATTR_OLD_LINK, label: 'Latest Estimate Link', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
        ]
      : []),
    {
      uid: ATTR_ESTIMATE_LINK,
      label: 'Estimate Link',
      dataType: 'URL',
      ownerResource: { type: 'ORGANIZATION' },
    },
  ];
  if (options.omitDisabledFields) {
    attributes.splice(
      0,
      attributes.length,
      {
        uid: ATTR_ESTIMATE_LINK,
        label: 'Estimate Link',
        dataType: 'URL',
        ownerResource: { type: 'ORGANIZATION' },
      }
    );
  }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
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
      if (url.includes('ownerResourceType=ORGANIZATION')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: attributes });
    }
    if (url.endsWith('/v4/contact_attributes') && method === 'POST') {
      return jsonResponse({ message: `Refusing to create "${String(body.label || '')}"` }, 500);
    }
    if (url.includes('/v4/contacts/') && url.includes('/attributes/')) {
      return jsonResponse({ data: { ok: true } }, 202);
    }
    if (url.includes('/v4/contacts/')) {
      return jsonResponse({
        data: {
          uid: CONTACT_UID,
          name: 'Jane Doe',
          phoneNumbers: ['+15085551212'],
          emails: ['jane@example.com'],
          conversations: [{ uid: CONVERSATION_UID }],
        },
      });
    }
    if (url.includes('/v4/conversations') && method === 'GET' && !url.includes('/notes')) {
      return jsonResponse({
        data: [
          {
            uid: CONVERSATION_UID,
            contactUid: CONTACT_UID,
            contact: { uid: CONTACT_UID, name: 'Jane Doe' },
            channel: { type: 'phone', identifier: '+15085551212' },
          },
        ],
      });
    }
    if (url.includes('/notes') && method === 'POST') {
      return jsonResponse({ data: { uid: 'note-1', body: body.body, senderName: body.senderName } });
    }
    if (url.includes('/v4/messages') && method === 'POST') {
      return jsonResponse({ data: { uid: 'msg-1' } });
    }
    return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
  }) as typeof fetch;

  try {
    await withServer(
      (app) => registerEstimateRoutes(app),
      async (baseUrl) => {
        await options.handler(baseUrl, calls);
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

await runEstimateScenario({
  omitDisabledFields: true,
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        customerEmail: 'jane@example.com',
        podiumContactUid: CONTACT_UID,
        recommendedTier: 'better',
        tiers: sampleTiers(),
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.podiumSyncStatus, 'synced');
    assert.equal(
      calls.some((call) => call.method === 'POST' && call.url.endsWith('/v4/contact_attributes')),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    const podiumSent = await fetch(`${baseUrl}/api/estimates/${String(createdBody.estimate.id)}/send-podium`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Here is your estimate',
        phone: '5085551212',
        channel: 'phone',
      }),
    });
    assert.equal(podiumSent.status, 200);
    const podiumBody = (await podiumSent.json()) as { estimate: Record<string, unknown> };
    assert.equal(podiumBody.estimate.podiumSyncStatus, 'synced');
    assert.ok(String(podiumBody.estimate.podiumNotePostedAt || ''));
    const podiumNote = calls.find((call) => call.url.includes('/notes') && call.method === 'POST');
    assert.ok(podiumNote);
    assert.match(String(podiumNote?.body.body || ''), /Sent via Podium/);
  },
});

await runEstimateScenario({
  existingDisabledFields: true,
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        customerEmail: 'jane@example.com',
        podiumContactUid: CONTACT_UID,
        recommendedTier: 'better',
        tiers: sampleTiers(),
      }),
    });
    const createdBody = (await created.json()) as { estimate: { id: string; shareToken: string } };
    const approved = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'best', note: 'Signed by: Jane Doe' }),
    });
    assert.equal(approved.status, 200);
    const stored = getEstimate(createdBody.estimate.id);
    assert.equal(stored?.status, 'Accepted');
    assert.equal(String(stored?.data.podiumSyncStatus || ''), 'synced');
    const unsold = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/unsell`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unsold.status, 200);
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_NUMBER}`)),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_STATUS}`)),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_PRICE}`)),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    const notes = calls.filter((call) => call.url.includes('/notes') && call.method === 'POST');
    assert.equal(notes.length >= 2, true);
    assert.match(String(notes[0]?.body.body || ''), /accepted/);
    assert.match(String(notes.at(-1)?.body.body || ''), /unsold/);
  },
});

{
  process.env.PODIUM_ESTIMATE_FIELDS_ENABLED = 'all';
  resetPodiumEstimateAttributeCache();
  setMeta('podium_estimate_contact_attributes', '');
  connectPodium();
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  const attributes: Array<Record<string, unknown>> = [
    {
      uid: ATTR_ESTIMATE_LINK,
      label: 'Estimate Link',
      dataType: 'URL',
      ownerResource: { type: 'ORGANIZATION' },
    },
  ];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
    const method = String(init?.method || 'GET').toUpperCase();
    const body = parseBody(init);
    calls.push({ method, url, body });
    if (url.includes('/v4/locations')) {
      return jsonResponse({
        data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical', archived: false }],
      });
    }
    if (url.includes('/v4/contact_attributes') && method === 'GET') {
      return jsonResponse({ data: attributes });
    }
    if (url.endsWith('/v4/contact_attributes') && method === 'POST') {
      const label = String(body.label || '');
      if (label === 'Estimate Link' || label === 'Latest Estimate Link') {
        return jsonResponse({ message: `Refusing to create "${label}"` }, 500);
      }
      const uid =
        label === 'Latest Estimate #'
          ? ATTR_NUMBER
          : label === 'Approved Estimate Price'
            ? ATTR_PRICE
            : ATTR_STATUS;
      const dataType = String(body.dataType || 'STRING');
      attributes.push({ uid, label, dataType, ownerResource: { type: 'PRODUCT' } });
      return jsonResponse({ data: { uid, label, dataType } });
    }
    if (url.includes('/v4/contacts/') && url.includes('/attributes/')) {
      if (method === 'DELETE') return jsonResponse({ data: { ok: true } }, 202);
      return jsonResponse({ data: { ok: true } }, 202);
    }
    if (url.includes('/v4/contacts/')) {
      return jsonResponse({
        data: {
          uid: CONTACT_UID,
          name: 'Jane Doe',
          phoneNumbers: ['+15085551212'],
          emails: ['jane@example.com'],
          conversations: [{ uid: CONVERSATION_UID }],
        },
      });
    }
    return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
  }) as typeof fetch;
  try {
    await withServer(
      (app) => registerEstimateRoutes(app),
      async (baseUrl) => {
        const created = await fetch(`${baseUrl}/api/estimates`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customerName: 'Jane Doe',
            customerPhone: '5085551212',
            customerEmail: 'jane@example.com',
            podiumContactUid: CONTACT_UID,
            recommendedTier: 'better',
            tiers: sampleTiers(),
          }),
        });
        assert.equal(created.status, 200);
        const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
        assert.equal(createdBody.estimate.podiumSyncStatus, 'synced');
        assert.equal(
          calls.filter((call) => call.method === 'POST' && call.url.endsWith('/v4/contact_attributes')).length,
          3
        );
        assert.equal(
          calls.some((call) => call.url.includes(`/attributes/${ATTR_NUMBER}`)),
          true
        );
        assert.equal(
          calls.some((call) => call.url.includes(`/attributes/${ATTR_STATUS}`)),
          true
        );
        assert.equal(
          calls.some((call) => call.url.includes(`/attributes/${ATTR_PRICE}`)),
          true
        );
        assert.equal(
          calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
          true
        );
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.PODIUM_ESTIMATE_FIELDS_ENABLED;
  }
}

async function runRemoveDisabledScenario(options: {
  locationUid?: string;
  handler: (baseUrl: string, calls: RecordedCall[], attributes: Array<Record<string, unknown>>) => Promise<void>;
}): Promise<void> {
  resetPodiumEstimateAttributeCache();
  setMeta('podium_estimate_contact_attributes', '');
  connectPodium(options.locationUid);
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  const attributes: Array<Record<string, unknown>> = [
    { uid: ATTR_NUMBER, label: 'Latest Estimate #', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
    { uid: ATTR_STATUS, label: 'Estimate Status', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
    { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT', ownerResource: { type: 'PRODUCT' } },
    { uid: ATTR_ESTIMATE_LINK, label: 'Estimate Link', dataType: 'URL', ownerResource: { type: 'ORGANIZATION' } },
    { uid: ATTR_OLD_LINK, label: 'Latest Estimate Link', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
    { uid: ATTR_OTHER, label: 'Customer Notes', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
    { uid: ATTR_CASE_MISMATCH, label: 'estimate status', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
  ];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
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
    if (url.includes('/v4/contact_attributes/') && method === 'DELETE') {
      const uid = decodeURIComponent(url.split('/v4/contact_attributes/')[1] || '');
      const index = attributes.findIndex((item) => item.uid === uid);
      if (index >= 0) attributes.splice(index, 1);
      return jsonResponse({ data: { uid } });
    }
    return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
  }) as typeof fetch;
  try {
    await withServer(
      (app) => registerPodiumRoutes(app),
      async (baseUrl) => {
        await options.handler(baseUrl, calls, attributes);
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

await runRemoveDisabledScenario({
  handler: async (baseUrl, calls) => {
    const missingConfirm = await fetch(`${baseUrl}/api/podium/custom-fields/remove-disabled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(missingConfirm.status, 400);

    const dryRun = await fetch(`${baseUrl}/api/podium/custom-fields/remove-disabled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: PODIUM_REMOVE_DISABLED_FIELDS_CONFIRM, dryRun: true }),
    });
    assert.equal(dryRun.status, 200);
    const dryRunBody = (await dryRun.json()) as {
      dryRun: boolean;
      locationUid: string;
      matched: Array<{ uid: string; label: string }>;
      deleted: unknown[];
    };
    assert.equal(dryRunBody.dryRun, true);
    assert.equal(dryRunBody.locationUid, PREFERRED_PODIUM_LOCATION_UID);
    assert.deepEqual(
      dryRunBody.matched.map((item) => item.label).sort(),
      ['Approved Estimate Price', 'Estimate Status', 'Latest Estimate #']
    );
    assert.equal(dryRunBody.deleted.length, 0);
    assert.equal(
      calls.some((call) => call.method === 'DELETE' && call.url.includes('/v4/contact_attributes/')),
      false
    );

    const removed = await fetch(`${baseUrl}/api/podium/custom-fields/remove-disabled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: PODIUM_REMOVE_DISABLED_FIELDS_CONFIRM }),
    });
    assert.equal(removed.status, 200);
    const removedBody = (await removed.json()) as {
      deleted: Array<{ uid: string; label: string }>;
    };
    assert.deepEqual(
      removedBody.deleted.map((item) => item.label).sort(),
      ['Approved Estimate Price', 'Estimate Status', 'Latest Estimate #']
    );
    const deletedUids = calls
      .filter((call) => call.method === 'DELETE' && call.url.includes('/v4/contact_attributes/'))
      .map((call) => decodeURIComponent(call.url.split('/v4/contact_attributes/')[1] || ''));
    assert.deepEqual(deletedUids.sort(), [ATTR_NUMBER, ATTR_PRICE, ATTR_STATUS].sort());
    assert.equal(deletedUids.includes(ATTR_ESTIMATE_LINK), false);
    assert.equal(deletedUids.includes(ATTR_OLD_LINK), false);
    assert.equal(deletedUids.includes(ATTR_OTHER), false);
    assert.equal(deletedUids.includes(ATTR_CASE_MISMATCH), false);

    const status = await fetch(`${baseUrl}/api/podium/status`);
    assert.equal(status.status, 200);
    const statusBody = (await status.json()) as { estimateContactFields: string[] };
    assert.deepEqual(statusBody.estimateContactFields, ['Estimate Link']);
  },
});

await runRemoveDisabledScenario({
  locationUid: BLOCKED_PODIUM_LOCATION_UID,
  handler: async (baseUrl, calls) => {
    const removed = await fetch(`${baseUrl}/api/podium/custom-fields/remove-disabled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: PODIUM_REMOVE_DISABLED_FIELDS_CONFIRM }),
    });
    assert.equal(removed.status, 409);
    const body = (await removed.json()) as { error: string };
    assert.match(body.error, /Test Location A/);
    assert.equal(
      calls.some((call) => call.method === 'DELETE' && call.url.includes('/v4/contact_attributes/')),
      false
    );
    assert.equal(
      calls.some((call) => call.method === 'GET' && call.url.includes('/v4/contact_attributes')),
      false
    );
  },
});

console.log('podiumEstimateFields tests passed');
