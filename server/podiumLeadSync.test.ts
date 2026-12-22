import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-lead-sync-'));
process.env.DATA_DIR = dataDir;

const { openStore, putDoc, getDoc, listDocs, savePodiumConnection } = await import('./store.ts');
const {
  repairPlaceholderPodiumLeadNames,
  searchLocalAndPodiumContacts,
  upsertLeadFromPodium,
} = await import('./podium.ts');
const { findCustomerHitById, searchCustomers } = await import('./estimatesApi.ts');

openStore();

function leadDoc(input: {
  id: string;
  name: string;
  updatedAt: string;
  phone?: string;
  email?: string;
  podiumContactUid?: string;
  notes?: string;
}) {
  putDoc('salesLeads', input.id, {
    ownerId: 'podium',
    workspaceId: 'monomoy_mechanical_shared',
    customerName: input.name,
    customerPhone: input.phone || '',
    customerEmail: input.email || '',
    address: '',
    createdDate: input.updatedAt.slice(0, 10),
    notes: input.notes || '',
    estimatePageUrl: '',
    estimates: [],
    status: 'open',
    source: 'Podium',
    podiumContactUid: input.podiumContactUid || '',
    createdAt: input.updatedAt,
    updatedAt: input.updatedAt,
    podiumSyncedAt: input.updatedAt,
  });
}

{
  for (let index = 0; index < 60; index += 1) {
    const updatedAt = new Date(Date.parse('2026-01-01T12:00:00.000Z') + index * 24 * 60 * 60 * 1000).toISOString();
    leadDoc({
      id: `lead-${String(index).padStart(2, '0')}`,
      name: index === 0 ? 'Aaron Oldcustomer' : `Recent Customer ${index}`,
      updatedAt,
      phone: `508555${String(1000 + index).slice(-4)}`,
    });
  }

  const newest = await searchCustomers('', 50);
  assert.equal(newest.length, 50);
  assert.equal(newest[0]?.customerName, 'Recent Customer 59');
  assert.equal(
    newest.some((hit) => hit.customerName === 'Aaron Oldcustomer'),
    false
  );
  assert.deepEqual(
    newest.map((hit) => hit.id),
    Array.from({ length: 50 }, (_, offset) => `lead-${String(59 - offset).padStart(2, '0')}`)
  );

  const filtered = await searchCustomers('Aaron', 50);
  assert.equal(filtered.length, 0);
  const recentMatch = await searchCustomers('Recent Customer 59', 50);
  assert.equal(recentMatch[0]?.id, 'lead-59');

  const hydratedOld = findCustomerHitById('lead-00');
  assert.equal(hydratedOld?.customerName, 'Aaron Oldcustomer');
  assert.equal(listDocs('salesLeads').length, 60);
}

{
  const created = upsertLeadFromPodium({
    contactUid: 'uid-matthew-1',
    name: '',
    phone: '5085550199',
    email: 'matthew@example.com',
    address: '',
    note: 'Podium contact.created.',
  });
  assert.equal(created.created, true);
  assert.equal(getDoc('salesLeads', created.leadId)?.customerName, 'Podium Lead');

  const updated = upsertLeadFromPodium({
    contactUid: 'uid-matthew-1',
    name: 'Matthew Pata',
    phone: '5085550199',
    email: 'matthew@example.com',
    address: '',
    note: 'Podium contact.updated for Matthew Pata.',
  });
  assert.equal(updated.created, false);
  assert.equal(updated.leadId, created.leadId);
  assert.equal(getDoc('salesLeads', created.leadId)?.customerName, 'Matthew Pata');

  const renamed = upsertLeadFromPodium({
    contactUid: 'uid-matthew-1',
    name: 'Matthew Badalano',
    phone: '5085550199',
    email: 'matthew@example.com',
    address: '',
    note: 'Podium contact.updated for Matthew Badalano.',
  });
  assert.equal(renamed.leadId, created.leadId);
  assert.equal(getDoc('salesLeads', created.leadId)?.customerName, 'Matthew Badalano');
}

{
  const first = upsertLeadFromPodium({
    contactUid: 'uid-distinct-a',
    name: 'Alice Shared',
    phone: '5085550111',
    email: 'shared-test@example.com',
    address: '',
    note: 'Podium contact.created for Alice Shared.',
  });
  const second = upsertLeadFromPodium({
    contactUid: 'uid-distinct-b',
    name: 'Bob Shared',
    phone: '5085550111',
    email: 'shared-test@example.com',
    address: '',
    note: 'Podium contact.created for Bob Shared.',
  });
  assert.equal(first.created, true);
  assert.equal(second.created, true);
  assert.notEqual(first.leadId, second.leadId);
  assert.equal(getDoc('salesLeads', first.leadId)?.customerName, 'Alice Shared');
  assert.equal(getDoc('salesLeads', second.leadId)?.customerName, 'Bob Shared');
  assert.equal(getDoc('salesLeads', first.leadId)?.podiumContactUid, 'uid-distinct-a');
  assert.equal(getDoc('salesLeads', second.leadId)?.podiumContactUid, 'uid-distinct-b');
}

{
  leadDoc({
    id: 'lead-placeholder',
    name: 'Podium Lead',
    updatedAt: '2026-12-22T15:00:00.000Z',
    notes: '[2026-12-22T15:00:00.000Z] Podium contact.updated for Matthew Pata.',
  });
  const repaired = repairPlaceholderPodiumLeadNames();
  assert.ok(repaired >= 1);
  assert.equal(getDoc('salesLeads', 'lead-placeholder')?.customerName, 'Matthew Pata');
}

{
  savePodiumConnection({
    accessToken: 'test-token',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
  });

  const requested: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.includes('/contacts/') && !url.includes('/contacts?')) {
      return new Response(
        JSON.stringify({
          data: {
            uid: 'uid-live-phone',
            name: 'Live Phone Contact',
            phoneNumbers: ['+15085550100'],
            emails: ['live@example.com'],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ message: 'Unexpected field' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    requested.length = 0;
    await searchLocalAndPodiumContacts('Matthew');
    await searchCustomers('Matthew', 50);
    assert.equal(
      requested.some((url) => url.includes('/contacts?search=') || url.includes('/contacts?name=')),
      false
    );
    assert.equal(
      requested.some((url) => url.includes('/v4/contacts?')),
      false
    );

    requested.length = 0;
    const live = await searchLocalAndPodiumContacts('5085550100');
    assert.equal(
      requested.some((url) => url.includes('/contacts?search=') || url.includes('/contacts?name=')),
      false
    );
    assert.equal(
      requested.some((url) => url.includes('/v4/contacts/')),
      true
    );
    assert.equal(
      live.customers.some((hit) => hit.customerName === 'Live Phone Contact'),
      true
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log('Podium lead sync, name overwrite, and newest-customer search tests passed.');
