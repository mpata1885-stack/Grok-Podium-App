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
  syncPodiumIntoDispatchFlow,
  upsertLeadFromPodium,
} = await import('./podium.ts');
const { findCustomerHitById, searchCustomers } = await import('./estimatesApi.ts');

openStore();
const { setPodiumLeadIntakePaused } = await import('./podiumLeadIntake.ts');
setPodiumLeadIntakePaused(false);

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
    podiumRecencyMs: Date.parse(input.updatedAt),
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
      podiumContactUid: `podium-contact-${String(index).padStart(2, '0')}`,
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
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.customerName, 'Aaron Oldcustomer');
  assert.equal(filtered[0]?.id, 'lead-00');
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

{
  const matUid = '01a29fcb-f5c0-70a2-8e00-55c7ba07e142';
  putDoc('salesLeads', 'lead_mxzbta71_fbelcfls', {
    ownerId: 'podium',
    workspaceId: 'monomoy_mechanical_shared',
    customerName: 'Mat Pat',
    customerPhone: '5085550177',
    customerEmail: 'mat.pat@example.com',
    address: '',
    createdDate: '2026-12-22',
    notes: 'Source: Podium',
    estimatePageUrl: '',
    estimates: [],
    status: 'open',
    source: 'Podium',
    podiumContactUid: matUid,
    createdAt: '2026-12-22T18:19:00.000Z',
    updatedAt: '2026-12-22T18:19:00.000Z',
    podiumSyncedAt: '2026-12-22T18:19:00.000Z',
  });
  for (let index = 0; index < 55; index += 1) {
    const syncedAt = new Date(Date.parse('2026-12-22T18:20:00.000Z') + index * 1000).toISOString();
    putDoc('salesLeads', `lead-later-save-${String(index).padStart(2, '0')}`, {
      ownerId: 'podium',
      workspaceId: 'monomoy_mechanical_shared',
      customerName: `Later Saved ${index}`,
      customerPhone: `508556${String(2000 + index).slice(-4)}`,
      customerEmail: '',
      address: '',
      createdDate: '2026-12-01',
      notes: '',
      estimatePageUrl: '',
      estimates: [],
      status: 'open',
      source: 'Podium',
      podiumContactUid: `legacy-contact-${index}`,
      podiumRecencyMs: Date.parse('2026-12-01T12:00:00.000Z') + index * 60_000,
      createdAt: syncedAt,
      updatedAt: syncedAt,
      podiumSyncedAt: syncedAt,
    });
  }

  const newest = await searchCustomers('', 50);
  assert.equal(
    newest.some((hit) => hit.customerName === 'Mat Pat' && hit.podiumContactUid === matUid),
    true
  );
  const laterSavedIndex = newest.findIndex((hit) => hit.customerName.startsWith('Later Saved '));
  const matIndex = newest.findIndex((hit) => hit.podiumContactUid === matUid);
  assert.ok(matIndex >= 0);
  if (laterSavedIndex >= 0) assert.ok(matIndex < laterSavedIndex);
  const matSearch = await searchCustomers('Mat', 50);
  assert.equal(
    matSearch.some((hit) => hit.customerName === 'Mat Pat' && hit.podiumContactUid === matUid),
    true
  );
  const localMatSearch = await searchLocalAndPodiumContacts('Mat');
  assert.equal(
    localMatSearch.customers.some((hit) => hit.customerName === 'Mat Pat'),
    true
  );
}

{
  savePodiumConnection({
    accessToken: 'test-token',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
  });

  function uuidV7FromMs(timestampMs: number, suffix: string): string {
    const hex = timestampMs.toString(16).padStart(12, '0');
    const rest = suffix.replace(/[^0-9a-f]/gi, '').padEnd(20, '0').slice(0, 20);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${rest.slice(0, 3)}-${rest.slice(3, 7)}-${rest.slice(7, 19)}`;
  }

  const matUid = '01a29fcb-f5c0-70a2-8e00-55c7ba07e142';
  const olderContacts = Array.from({ length: 50 }, (_, index) => {
    const createdMs = Date.parse('2026-12-10T12:00:00.000Z') + index * 60_000;
    return {
      uid: uuidV7FromMs(createdMs, `aaaaaaaaaaaa${String(index).padStart(8, '0')}`),
      name: `Older Inbox ${index}`,
      phoneNumbers: [`+1508557${String(3000 + index).slice(-4)}`],
      emails: [`older${index}@example.com`],
      address: `${index} Main St`,
      createdAt: new Date(createdMs).toISOString(),
      updatedAt: new Date(createdMs).toISOString(),
    };
  });
  const matPat = {
    uid: matUid,
    name: 'Mat Pat',
    phoneNumbers: ['+15085550177'],
    emails: ['mat.pat@example.com'],
    address: '1 New Contact Way',
    createdAt: '2026-12-22T22:07:53.792Z',
    updatedAt: '2026-12-22T22:07:53.792Z',
  };
  const conversations = olderContacts.map((contact, index) => ({
    uid: `conversation-${index}`,
    contactUid: contact.uid,
    contactName: contact.name,
    contact: {
      uid: contact.uid,
      name: contact.name,
      phoneNumbers: contact.phoneNumbers,
      emails: contact.emails,
      address: contact.address,
    },
    channel: { type: 'sms', identifier: contact.phoneNumbers[0] },
    lastItemAt: '2026-12-21T16:00:00.000Z',
    updatedAt: '2026-12-21T16:00:00.000Z',
    lastItem: { body: `Older message ${index}`, createdAt: '2026-12-21T16:00:00.000Z' },
  }));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/locations')) {
      return json({ data: [{ uid: '01a0f376-61e5-7646-b631-fd52943ff46e', name: 'HQ' }] });
    }
    if (url.includes('/contacts?')) {
      return json({ data: [...olderContacts, matPat] });
    }
    if (url.includes('/conversations?')) {
      return json({ data: conversations });
    }
    const messageMatch = url.match(/\/conversations\/([^/]+)\/messages/);
    if (messageMatch) {
      return json({
        data: [
          {
            uid: `message-${messageMatch[1]}`,
            body: `Synced body for ${messageMatch[1]}`,
            createdAt: '2026-12-21T16:05:00.000Z',
          },
        ],
      });
    }
    if (url.includes('/contacts/')) {
      const uid = decodeURIComponent(url.split('/contacts/')[1] || '');
      const found = [...olderContacts, matPat].find((contact) => contact.uid === uid);
      return found ? json({ data: found }) : new Response(JSON.stringify({ message: 'not found' }), { status: 404 });
    }
    return new Response(JSON.stringify({ message: `unexpected ${url}` }), { status: 400 });
  }) as typeof fetch;

  try {
    const sync = await syncPodiumIntoDispatchFlow();
    assert.equal(sync.contactsProcessed, 50);
    const newest = await searchCustomers('', 50);
    assert.equal(
      newest.some((hit) => hit.customerName === 'Mat Pat' && hit.podiumContactUid === matUid),
      true
    );
    const syncedNewest = newest.filter(
      (hit) => hit.podiumContactUid === matUid || hit.customerName.startsWith('Older Inbox ')
    );
    assert.equal(syncedNewest[0]?.customerName, 'Mat Pat');
    assert.equal(syncedNewest[0]?.podiumContactUid, matUid);
    const stored = listDocs('salesLeads').find((row) => String(row.data.podiumContactUid || '') === matUid);
    assert.ok(stored);
    assert.equal(Number(stored?.data.podiumRecencyMs) >= Date.parse('2026-12-22T22:07:53.792Z'), true);
    const older = listDocs('salesLeads').find((row) => String(row.data.customerName || '').startsWith('Older Inbox '));
    assert.ok(older);
    assert.equal(Number(older?.data.podiumRecencyMs) < Number(stored?.data.podiumRecencyMs), true);
    const matSearch = await searchCustomers('Mat', 50);
    assert.equal(matSearch.some((hit) => hit.podiumContactUid === matUid), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  savePodiumConnection({
    accessToken: 'test-token',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
    scopes: 'read_contacts write_contacts read_fsm_customers',
  });

  const mattUid = '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9';
  const requested: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/locations')) {
      return json({
        data: [
          { uid: '01a0f376-61e5-7646-b631-fd52943ff46e', name: 'Monomoy Mechanical' },
          { uid: '01a29ede-b6db-77d0-9c26-f7d44b4b5380', name: 'Test Location A' },
        ],
      });
    }
    if (url.includes('/fsm/properties')) {
      if (url.includes('01a29ede-b6db-77d0-9c26-f7d44b4b5380')) {
        return json({ message: 'blocked location requested' }, 500);
      }
      return json({
        data: [
          {
            uid: 'prop-matt-home',
            name: 'Home',
            locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
            address: {
              line1: '10 Pequot Way',
              city: 'Canton',
              state: 'Massachusetts',
              postalCode: '02021',
            },
            contacts: [{ contactUid: mattUid, relationship: 'owner' }],
          },
        ],
      });
    }
    if (url.includes('/contacts?')) {
      return json({
        data: [
          {
            uid: mattUid,
            name: 'Matt Patalano',
            phoneNumbers: ['+15085550188'],
            emails: ['matt.patalano@example.com'],
            createdAt: '2026-12-22T22:07:53.792Z',
            updatedAt: '2026-12-22T22:07:53.792Z',
          },
        ],
      });
    }
    if (url.includes('/conversations?')) {
      return json({ data: [] });
    }
    if (url.includes(`/contacts/${mattUid}`)) {
      return json({
        data: {
          uid: mattUid,
          name: 'Matt Patalano',
          phoneNumbers: ['+15085550188'],
          emails: ['matt.patalano@example.com'],
        },
      });
    }
    return json({ message: `unexpected ${url}` }, 400);
  }) as typeof fetch;

  try {
    const sync = await syncPodiumIntoDispatchFlow();
    assert.equal(sync.contactsProcessed, 1);
    const stored = listDocs('salesLeads').find((row) => String(row.data.podiumContactUid || '') === mattUid);
    assert.ok(stored);
    assert.equal(String(stored?.data.address || ''), '10 Pequot Way, Canton, Massachusetts, 02021');
    const hits = await searchCustomers('Patalano', 50);
    assert.equal(hits[0]?.customerAddress, '10 Pequot Way, Canton, Massachusetts, 02021');
    assert.equal(
      requested.some((url) => url.includes('/fsm/properties') && url.includes('01a0f376-61e5-7646-b631-fd52943ff46e')),
      true
    );
    assert.equal(
      requested.some((url) => url.includes('01a29ede-b6db-77d0-9c26-f7d44b4b5380')),
      false
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  savePodiumConnection({
    accessToken: 'test-token',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
    scopes: 'read_contacts write_contacts read_fsm_customers',
  });
  const uid = 'contact-multi-property';
  putDoc('salesLeads', 'lead-multi-property', {
    ownerId: 'podium',
    workspaceId: 'monomoy_mechanical_shared',
    customerName: 'Multi Property',
    customerPhone: '5085550191',
    customerEmail: 'multi@example.com',
    address: '',
    source: 'Podium',
    podiumContactUid: uid,
    createdAt: '2026-12-22T18:19:00.000Z',
    updatedAt: '2026-12-22T18:19:00.000Z',
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/locations')) {
      return json({ data: [{ uid: '01a0f376-61e5-7646-b631-fd52943ff46e', name: 'Monomoy Mechanical' }] });
    }
    if (url.includes('/fsm/properties')) {
      return json({
        data: [
          {
            uid: 'prop-home',
            name: 'Home',
            locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
            address: { line1: '10 Pequot Way', city: 'Canton', state: 'MA', postalCode: '02021' },
            contacts: [{ contactUid: uid }],
          },
          {
            uid: 'prop-rental',
            name: 'Rental',
            locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
            address: { line1: '22 Shore Rd', city: 'Chatham', state: 'MA', postalCode: '02633' },
            contacts: [{ contactUid: uid }],
          },
        ],
      });
    }
    if (url.includes(`/contacts/${uid}`)) {
      return json({
        data: {
          uid,
          name: 'Multi Property',
          phoneNumbers: ['+15085550191'],
          emails: ['multi@example.com'],
        },
      });
    }
    return json({ message: `unexpected ${url}` }, 400);
  }) as typeof fetch;
  try {
    const { hydratePodiumContactByUid } = await import('./podium.ts');
    const { rememberCurrentPodiumContactUid } = await import('./podiumContactReconcile.ts');
    rememberCurrentPodiumContactUid(uid);
    const hydrated = await hydratePodiumContactByUid(uid);
    assert.equal(hydrated?.properties?.length, 2);
    assert.equal(hydrated?.customerAddress, '');
    assert.equal(
      hydrated?.properties?.some((property) => property.address.includes('10 Pequot Way')),
      true
    );
    assert.equal(
      hydrated?.properties?.some((property) => property.address.includes('22 Shore Rd')),
      true
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  savePodiumConnection({
    accessToken: 'test-token',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
    locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
    scopes: 'read_contacts write_contacts read_fsm_customers',
  });

  const mattUid = 'contact-matt-account-only';
  const otherUid = 'contact-other-account';
  const requested: string[] = [];
  putDoc('salesLeads', 'lead-matt-account-property', {
    ownerId: 'podium',
    workspaceId: 'monomoy_mechanical_shared',
    customerName: 'Matt Patalano',
    customerPhone: '+16174202088',
    customerEmail: 'mnpatalano@example.com',
    address: '',
    source: 'Podium',
    podiumContactUid: mattUid,
    createdAt: '2026-12-22T22:07:53.792Z',
    updatedAt: '2026-12-22T22:07:53.792Z',
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/locations')) {
      return json({
        data: [
          { uid: '01a0f376-61e5-7646-b631-fd52943ff46e', name: 'Monomoy Mechanical' },
          { uid: '01a29ede-b6db-77d0-9c26-f7d44b4b5380', name: 'Test Location A' },
        ],
      });
    }
    if (url.includes(`/contacts/${mattUid}`)) {
      return json({ message: 'identifier must be a conversation uid, email, or phone number' }, 404);
    }
    if (url.includes('/contacts/mnpatalano%40example.com') || url.includes('/contacts/mnpatalano@example.com')) {
      return json({
        data: {
          uid: mattUid,
          name: 'Matt Patalano',
          phoneNumbers: ['+17812610758'],
          emails: ['mnpatalano@example.com'],
        },
      });
    }
    if (url.includes('/fsm/accounts')) {
      if (url.includes('01a29ede-b6db-77d0-9c26-f7d44b4b5380')) {
        return json({ message: 'blocked location requested' }, 500);
      }
      if (url.includes(`contactUid=${otherUid}`)) {
        return json({
          data: [
            {
              uid: 'acct-other',
              locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
              contacts: [{ contactUid: otherUid, role: 'owner' }],
            },
          ],
        });
      }
      return json({
        data: [
          {
            uid: 'acct-matt',
            locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
            contacts: [{ contactUid: mattUid, role: 'owner' }],
          },
        ],
      });
    }
    if (url.includes('/fsm/properties')) {
      if (url.includes('01a29ede-b6db-77d0-9c26-f7d44b4b5380')) {
        return json({ message: 'blocked location requested' }, 500);
      }
      if (url.includes('contactUid=')) {
        return json({ data: [] });
      }
      if (url.includes('accountUid=acct-other')) {
        return json({
          data: [
            {
              uid: 'prop-other-home',
              name: 'Other Home',
              accountUid: 'acct-other',
              locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
              address: { line1: '22 Shore Rd', city: 'Chatham', state: 'MA', postalCode: '02633' },
              contacts: [],
            },
          ],
        });
      }
      return json({
        data: [
          {
            uid: '01a29fcb-f659-7d53-b72c-2a4ede161284',
            name: 'Matt Patalano',
            accountUid: 'acct-matt',
            locationUid: '01a0f376-61e5-7646-b631-fd52943ff46e',
            address: {
              line1: '10 Pequot Way',
              city: 'Canton',
              state: 'MA',
              postalCode: '02021',
            },
            contacts: [],
          },
        ],
      });
    }
    if (url.includes('/contacts?')) {
      return json({
        data: [
          {
            uid: mattUid,
            name: 'Matt Patalano',
            phoneNumbers: ['+16174202088'],
            emails: ['mnpatalano@example.com'],
            createdAt: '2026-12-22T22:07:53.792Z',
            updatedAt: '2026-12-22T22:07:53.792Z',
          },
        ],
      });
    }
    if (url.includes('/conversations?')) {
      return json({ data: [] });
    }
    return json({ message: `unexpected ${url}` }, 400);
  }) as typeof fetch;

  try {
    const { hydratePodiumContactByUid } = await import('./podium.ts');
    const { rememberCurrentPodiumContactUid } = await import('./podiumContactReconcile.ts');
    rememberCurrentPodiumContactUid(mattUid);
    const hydrated = await hydratePodiumContactByUid(mattUid);
    assert.equal(hydrated?.customerAddress, '10 Pequot Way, Canton, MA, 02021');
    assert.equal(hydrated?.properties?.length, 1);
    assert.equal(hydrated?.properties?.[0]?.uid, '01a29fcb-f659-7d53-b72c-2a4ede161284');
    assert.equal(
      hydrated?.properties?.some((property) => property.address.includes('22 Shore Rd')),
      false
    );
    const sync = await syncPodiumIntoDispatchFlow();
    assert.equal(sync.contactsProcessed, 1);
    const stored = listDocs('salesLeads').find((row) => String(row.data.podiumContactUid || '') === mattUid);
    assert.equal(String(stored?.data.address || ''), '10 Pequot Way, Canton, MA, 02021');
    assert.equal(
      requested.some((url) => url.includes('/fsm/accounts') && url.includes(mattUid)),
      true
    );
    assert.equal(
      requested.some((url) => url.includes('01a29ede-b6db-77d0-9c26-f7d44b4b5380')),
      false
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log('Podium lead sync, name overwrite, and newest-customer search tests passed.');
