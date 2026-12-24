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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-estimate-sync-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.MICROSOFT_CLIENT_ID = 'ms-client-id';
process.env.MICROSOFT_CLIENT_SECRET = 'ms-client-secret';
process.env.APP_BASE_URL = 'https://dispatchflow-hvac-production.up.railway.app';

const {
  openStore,
  putDoc,
  savePodiumConnection,
  saveMicrosoftTokens,
  setMeta,
  getEstimate,
} = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');
const { resetPodiumEstimateAttributeCache } = await import('./podium.ts');
const { approvedEstimatePriceValue, formatEstimateAcceptedNote, formatEstimateSentNote, formatEstimateUnsoldNote } =
  await import('./podiumEstimateSync.ts');

openStore();

const CONTACT_UID = 'contact-jane-1';
const CONVERSATION_UID = 'conv-jane-1';
const ATTR_NUMBER = 'attr-latest-estimate-number';
const ATTR_STATUS = 'attr-estimate-status';
const ATTR_OLD_LINK = 'attr-latest-estimate-link';
const ATTR_ESTIMATE_LINK = 'attr-estimate-link';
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

async function withServer(handler: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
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

function connectMicrosoft(): void {
  saveMicrosoftTokens({
    accessToken: 'ms-access',
    refreshToken: 'ms-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    userEmail: 'office@monomoy.example',
    displayName: 'Office',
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
      lineItems: [
        {
          id: 'line-good',
          pricebookItemId: '',
          name: 'Good system',
          description: '',
          quantity: 1,
          unitPrice: 8400,
          optional: false,
          selected: true,
          kind: 'item',
        },
      ],
    },
    {
      key: 'better',
      title: 'Better',
      subtitle: '',
      summary: '',
      recommended: true,
      lineItems: [
        {
          id: 'line-better',
          pricebookItemId: '',
          name: 'Better system',
          description: '',
          quantity: 1,
          unitPrice: 11200,
          optional: false,
          selected: true,
          kind: 'item',
        },
      ],
    },
    {
      key: 'best',
      title: 'Best',
      subtitle: '',
      summary: '',
      recommended: false,
      lineItems: [
        {
          id: 'line-best',
          pricebookItemId: '',
          name: 'Best system',
          description: '',
          quantity: 1,
          unitPrice: 14500,
          optional: false,
          selected: true,
          kind: 'item',
        },
      ],
    },
  ];
}

{
  const estimate = {
    estimateNumber: 'EST-1002',
    status: 'Sent',
    recommendedTier: 'better',
    acceptedTier: '',
    acceptedAt: '',
    acceptedNote: '',
    customerName: 'Jane Doe',
    shareToken: 'share-token',
    id: 'gbb_est_1002',
    tiers: sampleTiers(),
  } as Parameters<typeof formatEstimateSentNote>[0];
  const sent = formatEstimateSentNote(
    estimate,
    'email',
    'https://dispatchflow-hvac-production.up.railway.app/estimates/gbb_est_1002'
  );
  assert.match(sent, /Estimate EST-1002 sent/);
  assert.match(sent, /Status: Sent via Email/);
  assert.match(sent, /Better \(Recommended\): \$11,200.00/);
  assert.match(sent, /View estimate: https:\/\/dispatchflow-hvac-production\.up\.railway\.app\/estimates\/gbb_est_1002/);

  const accepted = formatEstimateAcceptedNote(
    {
      ...estimate,
      status: 'Accepted',
      acceptedTier: 'best',
      acceptedAt: '2026-12-23T02:51:00.000Z',
      acceptedNote: 'Signed by: Jane Doe\nLooks good',
    },
    'https://dispatchflow-hvac-production.up.railway.app/estimates/gbb_est_1002'
  );
  assert.match(accepted, /Estimate EST-1002 accepted/);
  assert.match(accepted, /Accepted option: Best — \$14,500.00/);
  assert.match(accepted, /Signed by: Jane Doe/);
  assert.match(accepted, /Signed at: 2026-12-23T02:51:00.000Z/);
  assert.equal(
    approvedEstimatePriceValue({
      ...estimate,
      status: 'Accepted',
      acceptedTier: 'best',
    } as Parameters<typeof approvedEstimatePriceValue>[0]),
    '14500.00'
  );
  assert.equal(
    approvedEstimatePriceValue({
      ...estimate,
      status: 'Sent',
      acceptedTier: 'best',
    } as Parameters<typeof approvedEstimatePriceValue>[0]),
    ''
  );
  const unsold = formatEstimateUnsoldNote(
    { ...estimate, status: 'Sent' },
    'https://dispatchflow-hvac-production.up.railway.app/estimates/gbb_est_1002'
  );
  assert.match(unsold, /Estimate EST-1002 unsold/);
  assert.match(unsold, /Status: Sent/);
}

async function runScenario(options: {
  locationUid?: string;
  conversations?: unknown[];
  contactConversations?: unknown[];
  contactAttributes?: unknown[];
  organizationAttributes?: unknown[];
  failAttributes?: boolean;
  failEstimateLinkWrites?: boolean;
  failApprovedPriceCreate?: boolean;
  failApprovedPriceWrites?: boolean;
  existingAttributes?: boolean;
  omitEstimateLink?: boolean;
  staleCache?: boolean;
  handler: (baseUrl: string, calls: RecordedCall[]) => Promise<void>;
}): Promise<void> {
  resetPodiumEstimateAttributeCache();
  if (options.staleCache) {
    setMeta(
      'podium_estimate_contact_attributes',
      JSON.stringify({
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        latestEstimateNumber: ATTR_NUMBER,
        estimateStatus: ATTR_STATUS,
        latestEstimateLink: ATTR_OLD_LINK,
        approvedEstimatePrice: ATTR_PRICE,
      })
    );
  } else {
    setMeta('podium_estimate_contact_attributes', '');
  }
  connectPodium(options.locationUid);
  connectMicrosoft();
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  const attributes = options.existingAttributes
    ? [
        { uid: ATTR_NUMBER, label: 'Latest Estimate #', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
        { uid: ATTR_STATUS, label: 'Estimate Status', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
        { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT', ownerResource: { type: 'PRODUCT' } },
        { uid: ATTR_OLD_LINK, label: 'Latest Estimate Link', dataType: 'STRING', ownerResource: { type: 'PRODUCT' } },
        ...(options.omitEstimateLink
          ? []
          : [
              {
                uid: ATTR_ESTIMATE_LINK,
                label: 'Estimate Link',
                dataType: 'URL',
                ownerResource: { type: 'ORGANIZATION' },
              },
            ]),
      ]
    : options.omitEstimateLink
      ? []
      : [
          {
            uid: ATTR_ESTIMATE_LINK,
            label: 'Estimate Link',
            dataType: 'URL',
            ownerResource: { type: 'ORGANIZATION' },
          },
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
      if (url.includes('ownerResourceType=ORGANIZATION')) {
        return jsonResponse({ data: options.organizationAttributes ?? [] });
      }
      return jsonResponse({ data: attributes });
    }
    if (url.endsWith('/v4/contact_attributes') && method === 'POST') {
      const label = String(body.label || '');
      if (label === 'Estimate Link' || label === 'Latest Estimate Link') {
        return jsonResponse({ message: `Refusing to create "${label}"` }, 500);
      }
      if (options.failApprovedPriceCreate && label === 'Approved Estimate Price') {
        return jsonResponse({ message: 'Unable to create FLOAT attribute' }, 500);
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
      if (options.failAttributes) {
        return jsonResponse({ message: 'attribute write failed' }, 500);
      }
      if (url.includes('/attributes/stale-estimate-status-uid')) {
        return jsonResponse({ message: 'custom field definition not found' }, 404);
      }
      if (options.failEstimateLinkWrites && url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)) {
        return jsonResponse({ message: 'Estimate Link write failed' }, 500);
      }
      if (options.failApprovedPriceWrites && url.includes(`/attributes/${ATTR_PRICE}`)) {
        return jsonResponse({ message: 'Approved Estimate Price write failed' }, 500);
      }
      if (method === 'DELETE') {
        return jsonResponse({ data: { ok: true } }, 202);
      }
      return jsonResponse({ data: { ok: true } }, method === 'PATCH' ? 202 : 202);
    }
    if (url.includes('/v4/contacts/')) {
      return jsonResponse({
        data: {
          uid: CONTACT_UID,
          name: 'Jane Doe',
          phoneNumbers: ['+15085551212'],
          emails: ['jane@example.com'],
          conversations: options.contactConversations ?? [{ uid: CONVERSATION_UID }],
          attributes: options.contactAttributes ?? [],
        },
      });
    }
    if (url.includes('/v4/conversations') && method === 'GET' && !url.includes('/notes')) {
      return jsonResponse({
        data:
          options.conversations ??
          [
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
    if (url.includes('graph.microsoft.com') && url.includes('/sendMail')) {
      return jsonResponse({}, 202);
    }
    return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
  }) as typeof fetch;

  try {
    await withServer(async (baseUrl) => {
      await options.handler(baseUrl, calls);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

await runScenario({
  existingAttributes: false,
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
    assert.equal(createdBody.estimate.status, 'Draft');
    assert.ok(String(createdBody.estimate.podiumEstimateSyncedAt || ''));
    assert.equal(createdBody.estimate.podiumNotePostedAt, '');
    assert.equal(
      calls.some((call) => call.method === 'POST' && call.url.endsWith('/v4/contact_attributes')),
      true
    );
    assert.equal(
      calls.filter((call) => call.url.includes('/attributes/') && (call.method === 'POST' || call.method === 'PATCH'))
        .length >= 3,
      true
    );
    assert.equal(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.url.endsWith('/v4/contact_attributes') &&
          call.body.label === 'Approved Estimate Price' &&
          call.body.dataType === 'FLOAT'
      ),
      true
    );
    assert.equal(
      calls.some((call) => call.method === 'DELETE' && call.url.includes(`/attributes/${ATTR_PRICE}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes('/notes')),
      false
    );
    const attributeBodies = calls
      .filter((call) => call.url.includes('/attributes/'))
      .map((call) => String(call.body.value || ''));
    assert.equal(attributeBodies.includes(String(createdBody.estimate.estimateNumber)), true);
    assert.equal(attributeBodies.includes('Draft'), true);
    assert.equal(
      attributeBodies.some(
        (value) => value === `https://dispatchflow-hvac-production.up.railway.app/estimates/${createdBody.estimate.id}`
      ),
      true
    );
    assert.equal(
      attributeBodies.some((value) => /\/estimate\/[^/]+/.test(value) && !/\/estimates\//.test(value)),
      false
    );

    const saved = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'Updated scope' }),
    });
    assert.equal(saved.status, 200);
    const savedBody = (await saved.json()) as { estimate: Record<string, unknown> };
    assert.equal(savedBody.estimate.podiumSyncStatus, 'synced');
    assert.equal(
      calls.filter((call) => call.method === 'POST' && call.url.endsWith('/v4/contact_attributes')).length,
      3
    );
    assert.equal(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.url.endsWith('/v4/contact_attributes') &&
          (call.body.label === 'Estimate Link' || call.body.label === 'Latest Estimate Link')
      ),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );
  },
});

await runScenario({
  existingAttributes: true,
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
    const createdBody = (await created.json()) as { estimate: { id: string; shareToken: string; estimateNumber: string } };
    const emailed = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'jane@example.com' }),
    });
    assert.equal(emailed.status, 200);
    const emailedBody = (await emailed.json()) as { estimate: Record<string, unknown> };
    assert.equal(emailedBody.estimate.status, 'Sent');
    assert.equal(emailedBody.estimate.podiumSyncStatus, 'synced');
    assert.ok(String(emailedBody.estimate.podiumNotePostedAt || ''));
    const emailNote = calls.find((call) => call.url.includes('/notes') && call.method === 'POST');
    assert.ok(emailNote);
    assert.match(String(emailNote?.body.body || ''), /Sent via Email/);
    assert.match(String(emailNote?.body.body || ''), /Better \(Recommended\)/);
    assert.match(
      String(emailNote?.body.body || ''),
      new RegExp(`View estimate: https://dispatchflow-hvac-production\\.up\\.railway\\.app/estimates/${createdBody.estimate.id}`)
    );
    assert.equal(String(emailNote?.body.body || '').includes(`/estimate/${createdBody.estimate.shareToken}`), false);
    assert.equal(emailNote?.body.senderName, 'Matt');
    const emailSend = calls.find((call) => call.url.includes('graph.microsoft.com') && call.url.includes('/sendMail'));
    assert.ok(emailSend);
    assert.match(
      JSON.stringify(emailSend?.body || {}),
      new RegExp(`/estimate/${createdBody.estimate.shareToken}`)
    );
    assert.equal(
      JSON.stringify(emailSend?.body || {}).includes(`/estimates/${createdBody.estimate.id}`),
      false
    );

    const podiumSent = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/send-podium`, {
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
    assert.equal(podiumBody.estimate.status, 'Sent');
    const podiumNote = [...calls].reverse().find((call) => call.url.includes('/notes') && call.method === 'POST');
    assert.match(String(podiumNote?.body.body || ''), /Sent via Podium/);
    assert.match(
      String(podiumNote?.body.body || ''),
      new RegExp(`View estimate: https://dispatchflow-hvac-production\\.up\\.railway\\.app/estimates/${createdBody.estimate.id}`)
    );
    const podiumMessage = [...calls].reverse().find((call) => call.url.includes('/v4/messages') && call.method === 'POST');
    assert.equal(String(podiumMessage?.body.body || ''), 'Here is your estimate');

    const approved = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'best', note: 'Signed by: Jane Doe' }),
    });
    assert.equal(approved.status, 200);
    const stored = getEstimate(createdBody.estimate.id);
    assert.equal(stored?.status, 'Accepted');
    assert.equal(String(stored?.data.podiumSyncStatus || ''), 'synced');
    const acceptedNote = [...calls].reverse().find((call) => call.url.includes('/notes') && call.method === 'POST');
    assert.match(String(acceptedNote?.body.body || ''), /accepted/);
    assert.match(String(acceptedNote?.body.body || ''), /Best/);
    assert.match(String(acceptedNote?.body.body || ''), /Signed by: Jane Doe/);
    assert.match(
      String(acceptedNote?.body.body || ''),
      new RegExp(`View estimate: https://dispatchflow-hvac-production\\.up\\.railway\\.app/estimates/${createdBody.estimate.id}`)
    );
    const statusWrites = calls
      .filter((call) => call.url.includes(`/attributes/${ATTR_STATUS}`))
      .map((call) => String(call.body.value || ''));
    assert.equal(statusWrites.includes('Accepted'), true);
    const priceWrites = calls.filter(
      (call) =>
        call.url.includes(`/attributes/${ATTR_PRICE}`) && (call.method === 'POST' || call.method === 'PATCH')
    );
    assert.equal(
      priceWrites.some((call) => call.body.value === '14500.00' && typeof call.body.value === 'string'),
      true
    );
    const estimateLinkWrites = calls
      .filter((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`))
      .map((call) => String(call.body.value || ''));
    assert.equal(
      estimateLinkWrites.some(
        (value) => value === `https://dispatchflow-hvac-production.up.railway.app/estimates/${createdBody.estimate.id}`
      ),
      true
    );
    assert.equal(
      estimateLinkWrites.some((value) => value.includes(`/estimate/${createdBody.estimate.shareToken}`)),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );

    const unsold = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/unsell`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unsold.status, 200);
    const unsoldBody = (await unsold.json()) as { estimate: Record<string, unknown> };
    assert.equal(unsoldBody.estimate.status, 'Sent');
    assert.equal(unsoldBody.estimate.acceptedTier, '');
    assert.equal(unsoldBody.estimate.acceptedAt, '');
    assert.equal(unsoldBody.estimate.acceptedNote, '');
    const unsoldStored = getEstimate(createdBody.estimate.id);
    assert.equal(unsoldStored?.status, 'Sent');
    assert.equal(String(unsoldStored?.data.acceptedTier || ''), '');
    assert.equal(String(unsoldStored?.data.acceptedNote || ''), '');
    const unsoldNote = [...calls].reverse().find((call) => call.url.includes('/notes') && call.method === 'POST');
    assert.match(String(unsoldNote?.body.body || ''), /unsold/);
    assert.match(String(unsoldNote?.body.body || ''), /Status: Sent/);
    assert.match(
      String(unsoldNote?.body.body || ''),
      new RegExp(`View estimate: https://dispatchflow-hvac-production\\.up\\.railway\\.app/estimates/${createdBody.estimate.id}`)
    );
    const statusWritesAfterUnsell = calls
      .filter((call) => call.url.includes(`/attributes/${ATTR_STATUS}`))
      .map((call) => String(call.body.value || ''));
    assert.equal(statusWritesAfterUnsell.at(-1), 'Sent');
    const lastPriceCallAfterUnsell = [...calls]
      .reverse()
      .find((call) => call.url.includes(`/attributes/${ATTR_PRICE}`));
    assert.equal(lastPriceCallAfterUnsell?.method, 'DELETE');
    assert.equal(
      calls.some((call) => call.url.includes('/v4/messages') && call.method === 'POST'),
      true
    );
    const messagesBeforeUnsell = calls.filter((call) => call.url.includes('/v4/messages') && call.method === 'POST').length;
    const publicAfterUnsell = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}`);
    assert.equal(publicAfterUnsell.status, 200);
    const publicBody = (await publicAfterUnsell.json()) as { estimate: Record<string, unknown> };
    assert.equal(publicBody.estimate.status, 'Sent');
    assert.equal(publicBody.estimate.acceptedTier, '');
    assert.equal(publicBody.estimate.acceptedNote, '');

    const reapproved = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'better', note: 'Signed by: Jane Doe' }),
    });
    assert.equal(reapproved.status, 200);
    const reapprovedStored = getEstimate(createdBody.estimate.id);
    assert.equal(reapprovedStored?.status, 'Accepted');
    assert.equal(String(reapprovedStored?.data.acceptedTier || ''), 'better');
    assert.equal(String(reapprovedStored?.data.acceptedNote || ''), 'Signed by: Jane Doe');
    const priceWritesAfterReaccept = calls.filter(
      (call) =>
        call.url.includes(`/attributes/${ATTR_PRICE}`) && (call.method === 'POST' || call.method === 'PATCH')
    );
    assert.equal(priceWritesAfterReaccept.at(-1)?.body.value, '11200.00');
    assert.equal(
      calls.filter((call) => call.url.includes('/v4/messages') && call.method === 'POST').length,
      messagesBeforeUnsell
    );

    const dropdownCleared = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Sent' }),
    });
    assert.equal(dropdownCleared.status, 200);
    const dropdownBody = (await dropdownCleared.json()) as { estimate: Record<string, unknown> };
    assert.equal(dropdownBody.estimate.status, 'Sent');
    assert.equal(dropdownBody.estimate.acceptedTier, '');
    assert.equal(dropdownBody.estimate.acceptedNote, '');
    const lastPriceCallAfterDropdown = [...calls]
      .reverse()
      .find((call) => call.url.includes(`/attributes/${ATTR_PRICE}`));
    assert.equal(lastPriceCallAfterDropdown?.method, 'DELETE');
  },
});

await runScenario({
  existingAttributes: false,
  failApprovedPriceCreate: true,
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
      calls.some((call) => call.url.includes(`/attributes/${ATTR_NUMBER}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_STATUS}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_PRICE}`)),
      false
    );
  },
});

await runScenario({
  existingAttributes: true,
  failApprovedPriceWrites: true,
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
    assert.equal(
      calls.some(
        (call) =>
          call.url.includes(`/attributes/${ATTR_STATUS}`) && String(call.body.value || '') === 'Accepted'
      ),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    const linkIndex = calls.findIndex((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`));
    const priceIndex = calls.findIndex((call) => call.url.includes(`/attributes/${ATTR_PRICE}`));
    assert.equal(linkIndex >= 0 && priceIndex > linkIndex, true);
  },
});

await runScenario({
  existingAttributes: true,
  handler: async (baseUrl) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
      }),
    });
    const createdBody = (await created.json()) as { estimate: { id: string } };
    const unsold = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/unsell`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unsold.status, 400);
  },
});

await runScenario({
  existingAttributes: true,
  contactConversations: [],
  conversations: [],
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
    const createdBody = (await created.json()) as { estimate: { id: string } };
    const emailed = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'jane@example.com' }),
    });
    assert.equal(emailed.status, 200);
    const emailedBody = (await emailed.json()) as { estimate: Record<string, unknown> };
    assert.equal(emailedBody.estimate.status, 'Sent');
    assert.equal(emailedBody.estimate.podiumSyncStatus, 'partial');
    assert.match(String(emailedBody.estimate.podiumSyncError || ''), /No conversation exists yet/);
    assert.equal(
      calls.some((call) => call.url.includes('/notes')),
      false
    );
    assert.equal(
      calls.some((call) => call.url.includes('/attributes/')),
      true
    );
  },
});

await runScenario({
  existingAttributes: true,
  failAttributes: true,
  handler: async (baseUrl) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.status, 'Draft');
    assert.equal(createdBody.estimate.podiumSyncStatus, 'error');
    assert.match(String(createdBody.estimate.podiumSyncError || ''), /attribute write failed|Podium request failed/);
  },
});

await runScenario({
  existingAttributes: true,
  omitEstimateLink: true,
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
        recommendedTier: 'better',
        tiers: sampleTiers(),
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.status, 'Draft');
    assert.equal(createdBody.estimate.podiumSyncStatus, 'error');
    assert.match(String(createdBody.estimate.podiumSyncError || ''), /Estimate Link/);
    assert.equal(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.url.endsWith('/v4/contact_attributes') &&
          String(call.body.label || '') === 'Estimate Link'
      ),
      false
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
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );
  },
});

await runScenario({
  existingAttributes: true,
  staleCache: true,
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
        recommendedTier: 'better',
        tiers: sampleTiers(),
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.podiumSyncStatus, 'synced');
    assert.equal(
      calls.some((call) => call.method === 'GET' && call.url.includes('/v4/contact_attributes')),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );
  },
});

await runScenario({
  existingAttributes: true,
  omitEstimateLink: true,
  contactAttributes: [
    {
      uid: ATTR_ESTIMATE_LINK,
      label: 'Estimate Link',
      dataType: 'URL',
      ownerResource: { type: 'ORGANIZATION' },
    },
  ],
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
        recommendedTier: 'better',
        tiers: sampleTiers(),
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.podiumSyncStatus, 'synced');
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
      true
    );
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );
  },
});

await runScenario({
  existingAttributes: true,
  failEstimateLinkWrites: true,
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.status, 'Draft');
    assert.equal(createdBody.estimate.podiumSyncStatus, 'error');
    assert.match(String(createdBody.estimate.podiumSyncError || ''), /Estimate Link/);
    assert.equal(
      calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
      false
    );
  },
});

await runScenario({
  locationUid: BLOCKED_PODIUM_LOCATION_UID,
  existingAttributes: true,
  handler: async (baseUrl, calls) => {
    const created = await fetch(`${baseUrl}/api/estimates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Jane Doe',
        customerPhone: '5085551212',
        podiumContactUid: CONTACT_UID,
      }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
    assert.equal(createdBody.estimate.status, 'Draft');
    assert.equal(createdBody.estimate.podiumSyncStatus, 'skipped');
    assert.match(String(createdBody.estimate.podiumSyncError || ''), /Test Location A/);
    assert.equal(
      calls.some((call) => call.url.includes('/contact_attributes') || call.url.includes('/attributes/') || call.url.includes('/notes')),
      false
    );

    const approved = await fetch(
      `${baseUrl}/api/public/estimates/${String(createdBody.estimate.shareToken)}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'better', note: 'Signed by: Jane Doe' }),
      }
    );
    assert.equal(approved.status, 200);
  },
});

{
  resetPodiumEstimateAttributeCache();
  setMeta('podium_estimate_contact_attributes', '');
  connectPodium();
  putDoc('salesLeads', 'lead-jane', {
    customerName: 'Jane Doe',
    customerPhone: '5085551212',
    customerEmail: 'jane@example.com',
    podiumContactUid: CONTACT_UID,
    podiumConversationUid: CONVERSATION_UID,
  });
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
    const method = String(init?.method || 'GET').toUpperCase();
    calls.push({ method, url, body: parseBody(init) });
    if (url.includes('/v4/locations')) {
      return jsonResponse({
        data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical', archived: false }],
      });
    }
    if (url.includes('/v4/contact_attributes')) {
      return jsonResponse({
        data: [
          { uid: ATTR_NUMBER, label: 'Latest Estimate #' },
          { uid: ATTR_STATUS, label: 'Estimate Status' },
          { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT' },
          { uid: ATTR_OLD_LINK, label: 'Latest Estimate Link' },
          { uid: ATTR_ESTIMATE_LINK, label: 'Estimate Link', dataType: 'URL' },
        ],
      });
    }
    if (url.includes('/attributes/')) return jsonResponse({ ok: true }, 202);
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
    await withServer(async (baseUrl) => {
      const created = await fetch(`${baseUrl}/api/estimates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Jane Doe',
          customerPhone: '5085551212',
          customerEmail: 'jane@example.com',
        }),
      });
      assert.equal(created.status, 200);
      const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
      assert.equal(createdBody.estimate.podiumContactUid, CONTACT_UID);
      assert.equal(createdBody.estimate.podiumSyncStatus, 'synced');
      assert.equal(
        calls.some((call) => call.url.includes(`/attributes/${ATTR_ESTIMATE_LINK}`)),
        true
      );
      assert.equal(
        calls.some((call) => call.url.includes(`/attributes/${ATTR_OLD_LINK}`)),
        false
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

await runScenario({
  existingAttributes: true,
  staleCache: true,
  handler: async (baseUrl, calls) => {
    setMeta(
      'podium_estimate_contact_attributes',
      JSON.stringify({
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        latestEstimateNumber: ATTR_NUMBER,
        estimateStatus: 'stale-estimate-status-uid',
        estimateLink: ATTR_ESTIMATE_LINK,
        approvedEstimatePrice: ATTR_PRICE,
      })
    );
    resetPodiumEstimateAttributeCache();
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
    const statusWrites = calls
      .filter((call) => call.url.includes(`/attributes/${ATTR_STATUS}`))
      .map((call) => String(call.body.value || ''));
    assert.equal(statusWrites.includes('Accepted'), true);
    assert.equal(
      calls.some((call) => call.url.includes('/attributes/stale-estimate-status-uid')),
      true
    );
    assert.equal(
      calls.some((call) => call.method === 'GET' && call.url.includes('/v4/contact_attributes')),
      true
    );
    assert.equal(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.url.endsWith('/v4/contact_attributes') &&
          (call.body.label === 'Estimate Link' || call.body.label === 'Latest Estimate Link')
      ),
      false
    );
  },
});

{
  resetPodiumEstimateAttributeCache();
  setMeta('podium_estimate_contact_attributes', '');
  connectPodium();
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  const deletedUid = '01a29fcb-f5c0-70a2-8e00-55c7ba07e142';
  const otherUid = 'contact-other-1';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
    const method = String(init?.method || 'GET').toUpperCase();
    calls.push({ method, url, body: parseBody(init) });
    if (url.includes('/v4/locations')) {
      return jsonResponse({
        data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical', archived: false }],
      });
    }
    if (url.includes('/v4/contact_attributes')) {
      return jsonResponse({
        data: [
          { uid: ATTR_NUMBER, label: 'Latest Estimate #' },
          { uid: ATTR_STATUS, label: 'Estimate Status' },
          { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT' },
          { uid: ATTR_ESTIMATE_LINK, label: 'Estimate Link', dataType: 'URL' },
        ],
      });
    }
    if (url.includes(`/v4/contacts/${deletedUid}`)) {
      return jsonResponse({ message: 'contact not found' }, 404);
    }
    if (url.includes('/v4/contacts/')) {
      return jsonResponse({
        data: {
          uid: otherUid,
          name: 'Someone Else',
          phoneNumbers: ['+15085551212'],
          emails: ['mat.pat@example.com'],
          conversations: [{ uid: CONVERSATION_UID }],
        },
      });
    }
    if (url.includes('/attributes/')) return jsonResponse({ ok: true }, 202);
    return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
  }) as typeof fetch;
  try {
    await withServer(async (baseUrl) => {
      const created = await fetch(`${baseUrl}/api/estimates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Mat Pat',
          customerPhone: '5085551212',
          customerEmail: 'mat.pat@example.com',
          podiumContactUid: deletedUid,
          recommendedTier: 'better',
          tiers: sampleTiers(),
        }),
      });
      assert.equal(created.status, 200);
      const createdBody = (await created.json()) as { estimate: Record<string, unknown> };
      assert.equal(createdBody.estimate.podiumSyncStatus, 'skipped');
      assert.match(String(createdBody.estimate.podiumSyncError || ''), /not write this estimate onto a different contact/);
      assert.equal(
        calls.some((call) => call.url.includes(`/contacts/${otherUid}/attributes/`)),
        false
      );
      assert.equal(
        calls.some((call) => call.url.includes('/attributes/')),
        false
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

await runScenario({
  existingAttributes: true,
  handler: async (baseUrl, calls) => {
    const mattUid = '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/v4/fsm/accounts')) {
        return jsonResponse({
          data: [
            {
              uid: 'acct-matt',
              locationUid: PREFERRED_PODIUM_LOCATION_UID,
              contacts: [{ contactUid: mattUid, role: 'owner' }],
            },
          ],
        });
      }
      if (url.includes('/v4/fsm/properties')) {
        if (url.includes('contactUid=')) return jsonResponse({ data: [] });
        return jsonResponse({
          data: [
            {
              uid: '01a29fcb-f659-7d53-b72c-2a4ede161284',
              name: 'Matt Patalano',
              accountUid: 'acct-matt',
              locationUid: PREFERRED_PODIUM_LOCATION_UID,
              address: { line1: '10 Pequot Way', city: 'Canton', state: 'MA', postalCode: '02021' },
              contacts: [],
            },
          ],
        });
      }
      if (url.includes(`/v4/contacts/${mattUid}`) && !url.includes('/attributes/')) {
        return jsonResponse({ message: 'contact uid is not a supported identifier' }, 404);
      }
      if (
        !url.includes('/attributes/') &&
        (url.includes('/v4/contacts/mnpatalano%40example.com') || url.includes('/v4/contacts/mnpatalano@example.com'))
      ) {
        return jsonResponse({
          data: {
            uid: mattUid,
            name: 'Matt Patalano',
            phoneNumbers: ['+17812610758'],
            emails: ['mnpatalano@example.com'],
            conversations: [{ uid: CONVERSATION_UID }],
          },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const created = await fetch(`${baseUrl}/api/estimates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Matt Patalano',
          customerPhone: '7812610758',
          customerEmail: 'mnpatalano@example.com',
          customerAddress: '',
          podiumContactUid: mattUid,
          recommendedTier: 'better',
          tiers: sampleTiers(),
        }),
      });
      assert.equal(created.status, 200);
      const createdBody = (await created.json()) as {
        estimate: { id: string; shareToken: string; customerAddress: string };
      };
      const opened = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}`);
      assert.equal(opened.status, 200);
      const openedBody = (await opened.json()) as { estimate: Record<string, unknown> };
      assert.equal(openedBody.estimate.customerAddress, '10 Pequot Way, Canton, MA, 02021');

      const approved = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'good', note: 'Signed by: Matt Pat' }),
      });
      assert.equal(approved.status, 200);
      const acceptedStored = getEstimate(createdBody.estimate.id);
      assert.equal(acceptedStored?.status, 'Accepted');

      const emailed = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: 'mnpatalano@example.com' }),
      });
      assert.equal(emailed.status, 200);
      const emailedBody = (await emailed.json()) as { estimate: Record<string, unknown> };
      assert.equal(emailedBody.estimate.status, 'Sent');
      assert.equal(emailedBody.estimate.acceptedTier, '');
      assert.equal(emailedBody.estimate.acceptedNote, '');
      assert.equal(emailedBody.estimate.customerAddress, '10 Pequot Way, Canton, MA, 02021');
      const publicAfterEmail = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}`);
      const publicBody = (await publicAfterEmail.json()) as { estimate: Record<string, unknown> };
      assert.equal(publicBody.estimate.status, 'Sent');
      assert.equal(publicBody.estimate.acceptedTier, '');
      assert.equal(publicBody.estimate.customerAddress, '10 Pequot Way, Canton, MA, 02021');
      const statusWritesAfterEmail = calls
        .filter((call) => call.url.includes(`/attributes/${ATTR_STATUS}`))
        .map((call) => String(call.body.value || ''));
      assert.equal(statusWritesAfterEmail.at(-1), 'Sent');
      const lastPriceCallAfterEmail = [...calls]
        .reverse()
        .find((call) => call.url.includes(`/attributes/${ATTR_PRICE}`));
      assert.equal(lastPriceCallAfterEmail?.method, 'DELETE');

      const reapproved = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'better', note: 'Signed by: Matthew Pata' }),
      });
      assert.equal(reapproved.status, 200);
      const unsold = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/unsell`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(unsold.status, 200);
      const staleSave = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'Accepted',
          customerEmail: 'mnpatalano@example.com',
          acceptedTier: 'better',
          acceptedNote: 'Signed by: Matthew Pata',
        }),
      });
      assert.equal(staleSave.status, 200);
      const staleBody = (await staleSave.json()) as { estimate: Record<string, unknown> };
      assert.equal(staleBody.estimate.status, 'Sent');
      assert.equal(staleBody.estimate.acceptedTier, '');
      const emailedAgain = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: 'mnpatalano@example.com' }),
      });
      assert.equal(emailedAgain.status, 200);
      const emailedAgainBody = (await emailedAgain.json()) as { estimate: Record<string, unknown> };
      assert.equal(emailedAgainBody.estimate.status, 'Sent');
      assert.equal(emailedAgainBody.estimate.acceptedTier, '');
      const publicAfterUnsellEmail = await fetch(
        `${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}`
      );
      const publicAfterUnsellBody = (await publicAfterUnsellEmail.json()) as {
        estimate: Record<string, unknown>;
      };
      assert.equal(publicAfterUnsellBody.estimate.status, 'Sent');
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
});

{
  resetPodiumEstimateAttributeCache();
  setMeta('podium_estimate_contact_attributes', '');
  connectPodium();
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  const mattUid = '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9';
  const conversationUid = 'b9d0d8cd-3635-41f9-bcc5-1ca44c967b5c';
  const otherUid = 'contact-other-phone';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
    const method = String(init?.method || 'GET').toUpperCase();
    calls.push({ method, url, body: parseBody(init) });
    if (url.includes('/v4/locations')) {
      return jsonResponse({
        data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical', archived: false }],
      });
    }
    if (url.includes('/v4/contact_attributes')) {
      return jsonResponse({
        data: [
          { uid: ATTR_NUMBER, label: 'Latest Estimate #', dataType: 'STRING' },
          { uid: ATTR_STATUS, label: 'Estimate Status', dataType: 'STRING' },
          { uid: ATTR_PRICE, label: 'Approved Estimate Price', dataType: 'FLOAT' },
          { uid: ATTR_ESTIMATE_LINK, label: 'Estimate Link', dataType: 'URL' },
        ],
      });
    }
    if (url.includes(`/v4/contacts/${mattUid}`)) {
      return jsonResponse({ message: 'contact uid is not a supported identifier' }, 404);
    }
    if (url.includes('/v4/contacts/+17812610758') || url.includes('/v4/contacts/%2B17812610758')) {
      return jsonResponse({
        data: {
          uid: otherUid,
          name: 'Someone Else',
          phoneNumbers: ['+17812610758'],
          emails: ['other@example.com'],
          conversations: [{ uid: 'conv-other' }],
        },
      });
    }
    if (
      url.includes(`/v4/contacts/${conversationUid}`) ||
      url.includes('/v4/contacts/mnpatalano%40gmail.com') ||
      url.includes('/v4/contacts/mnpatalano@gmail.com') ||
      url.includes('/v4/contacts/+16174202088') ||
      url.includes('/v4/contacts/%2B16174202088')
    ) {
      if (url.includes('/attributes/')) {
        return jsonResponse({ data: { ok: true } }, 202);
      }
      return jsonResponse({
        data: {
          uid: mattUid,
          name: 'Matt Patalano',
          phoneNumbers: ['+16174202088'],
          emails: ['mnpatalano@gmail.com'],
          conversations: [{ uid: conversationUid }],
          attributes: [
            { uid: ATTR_NUMBER, label: 'Latest Estimate #', value: 'EST-1002', dataType: 'STRING' },
            { uid: ATTR_STATUS, label: 'Estimate Status', value: 'Sent', dataType: 'STRING' },
            { uid: ATTR_ESTIMATE_LINK, label: 'Estimate Link', value: 'https://example.test/estimate', dataType: 'URL' },
          ],
        },
      });
    }
    if (url.includes('/v4/contacts/') && url.includes('/attributes/')) {
      return jsonResponse({ message: 'custom field definition not found' }, 404);
    }
    if (url.includes('/notes') && method === 'POST') {
      return jsonResponse({ data: { uid: 'note-accepted' } });
    }
    if (url.includes('/v4/conversations') && method === 'GET') {
      return jsonResponse({
        data: [
          {
            uid: conversationUid,
            contactUid: mattUid,
            contact: { uid: mattUid, name: 'Matt Patalano' },
            channel: { type: 'phone', identifier: '+16174202088' },
          },
        ],
      });
    }
    if (url.includes('/v4/messages') && method === 'POST') {
      return jsonResponse({ data: { uid: 'msg-should-not-send' } });
    }
    if (url.includes('graph.microsoft.com') && url.includes('/sendMail')) {
      return jsonResponse({ message: 'email should not send' }, 500);
    }
    return jsonResponse({ message: `Unexpected ${method} ${url}` }, 500);
  }) as typeof fetch;
  try {
    await withServer(async (baseUrl) => {
      const created = await fetch(`${baseUrl}/api/estimates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Matt Patalano',
          customerPhone: '6174202088',
          customerEmail: 'mnpatalano@gmail.com',
          podiumContactUid: mattUid,
          podiumConversationUid: conversationUid,
          recommendedTier: 'better',
          tiers: sampleTiers(),
        }),
      });
      assert.equal(created.status, 200);
      const createdBody = (await created.json()) as {
        estimate: { id: string; shareToken: string; podiumSyncStatus: string };
      };
      assert.equal(createdBody.estimate.podiumSyncStatus, 'synced');
      const approved = await fetch(`${baseUrl}/api/public/estimates/${createdBody.estimate.shareToken}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'better', note: 'Signed by: Matt Patalano' }),
      });
      assert.equal(approved.status, 200);
      const accepted = getEstimate(createdBody.estimate.id);
      assert.equal(accepted?.status, 'Accepted');
      assert.equal(String(accepted?.data.acceptedTier || ''), 'better');
      assert.equal(String(accepted?.data.podiumSyncStatus || ''), 'synced');
      const statusWrites = calls
        .filter((call) => call.url.includes(`/attributes/${ATTR_STATUS}`))
        .map((call) => String(call.body.value || ''));
      assert.equal(statusWrites.includes('Accepted'), true);
      assert.equal(
        calls.some((call) => call.url.includes(`/v4/contacts/${mattUid}/attributes/`)),
        false
      );
      assert.equal(
        calls.some(
          (call) =>
            call.url.includes(`/v4/contacts/${conversationUid}/attributes/${ATTR_STATUS}`) &&
            String(call.body.value || '') === 'Accepted'
        ),
        true
      );
      assert.equal(
        calls.some((call) => call.url.includes(`/contacts/${otherUid}/attributes/`)),
        false
      );
      assert.equal(
        calls.some(
          (call) =>
            call.url.includes('/v4/contacts/+17812610758/attributes/') ||
            call.url.includes('/v4/contacts/%2B17812610758/attributes/')
        ),
        false
      );

      const acceptedAt = String(accepted?.data.acceptedAt || '');
      const noteCountBefore = calls.filter((call) => call.url.includes('/notes') && call.method === 'POST').length;
      const resynced = await fetch(`${baseUrl}/api/estimates/${createdBody.estimate.id}/sync-podium-profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(resynced.status, 200);
      const resyncedBody = (await resynced.json()) as { estimate: Record<string, unknown> };
      assert.equal(resyncedBody.estimate.status, 'Accepted');
      assert.equal(resyncedBody.estimate.acceptedTier, 'better');
      assert.equal(resyncedBody.estimate.acceptedAt, acceptedAt);
      assert.equal(resyncedBody.estimate.podiumSyncStatus, 'synced');
      const storedAfterResync = getEstimate(createdBody.estimate.id);
      assert.equal(storedAfterResync?.status, 'Accepted');
      assert.equal(String(storedAfterResync?.data.acceptedTier || ''), 'better');
      assert.equal(
        calls.filter((call) => call.url.includes('/notes') && call.method === 'POST').length > noteCountBefore,
        true
      );
      assert.equal(
        calls.some((call) => call.url.includes('/v4/messages') && call.method === 'POST'),
        false
      );
      assert.equal(
        calls.some((call) => call.url.includes('graph.microsoft.com') && call.url.includes('/sendMail')),
        false
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log('podiumEstimateSync tests passed');
