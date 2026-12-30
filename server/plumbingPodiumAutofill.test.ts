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
import type { PodiumPlumbingReadResult } from './podium.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plumbing-podium-autofill-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.APP_BASE_URL = 'http://127.0.0.1';

const { openStore, putDoc, listDocs, savePodiumConnection } = await import('./store.ts');
const { mapPodiumDataToPlumbingFields, registerPlumbingPodiumAutofillRoutes } = await import(
  './plumbingPodiumAutofill.ts'
);
const { registerWorkspaceRoutes } = await import('./workspaceApi.ts');

openStore();

savePodiumConnection({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
});

putDoc('salesLeads', 'lead-keep', {
  ownerId: 'office',
  customerName: 'Existing Sales Lead',
  customerPhone: '5085550100',
  customerEmail: '',
  address: '',
  notes: 'Do not touch',
  estimates: [],
  status: 'open',
  createdDate: '2026-12-01',
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
});

const CONTACT_UID = '01a0f376-61e5-7646-b631-bbbbbbbbbbbb';
const CONVERSATION_UID = '01a0f376-61e5-7646-b631-aaaaaaaaaaaa';
const JOB_UID = '01a2a848-d175-7200-96bc-b1c71468e37c';
const LIVE_JOB_UID = '01a2c81b-0de8-780a-97ee-4eea3a360c14';
const LIVE_CONTACT_UID = '01a2c818-e910-72c2-ae82-d4d4a2e3e417';
const LIVE_ACCOUNT_UID = '01a2c818-e910-72c2-ae82-d4d4a2e3e419';
const LIVE_PROPERTY_UID = '01a2c818-e9b0-7ec6-83a8-604a39ee1741';
const LIVE_PHONE = '+14015550123';
const LIVE_CONVERSATION_UID = '01a2c818-e910-72c2-ae82-d4d4a2e3e421';
const LIVE_LINKED_CONTACT_UID = '01a2c818-e910-72c2-ae82-d4d4a2e3e418';
const LOCAL_JOB_UID = '01a2c81b-0de8-780a-97ee-4eea3a360c15';
const LOCAL_CONTACT_UID = '01a2c818-e910-72c2-ae82-d4d4a2e3e430';
const LOCAL_JOB_LINK =
  'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&viewAllLocations=false&_s=hv_jb_e&_sid=01a2c81b-0de8-780a-97ee-4eea3a360c15';
const OWNER_JOB_LINK =
  'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&viewAllLocations=false&_s=hv_jb_e&_sid=01a2a848-d175-7200-96bc-b1c71468e37c';
const LIVE_JOB_LINK =
  'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&viewAllLocations=false&_s=hv_jb_e&_sid=01a2c81b-0de8-780a-97ee-4eea3a360c14';

const sampleSource: PodiumPlumbingReadResult = {
  contactUid: CONTACT_UID,
  conversationUid: CONVERSATION_UID,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
  name: 'Pat Example',
  phone: '+15085550199',
  email: 'pat@example.com',
  extraPhones: ['+15085550100'],
  extraEmails: [],
  address: '42 Main St, Chatham, MA 02633',
  properties: [
    { uid: 'prop-1', name: 'Home', address: '42 Main St, Chatham, MA 02633' },
  ],
  customFields: [{ label: 'Gate code', value: '1234' }],
  createdAt: '2026-12-20T15:04:00.000Z',
  messages: [
    {
      uid: 'msg-1',
      body: 'Hi, the 50-gal water heater in the basement is leaking. Can someone come tomorrow morning? This is urgent.',
      createdAt: '2026-12-21T12:00:00.000Z',
      inbound: true,
    },
  ],
  podiumUrl: `https://app.podium.com/inbox/redirect-messages/${CONVERSATION_UID}`,
};

{
  const mapped = mapPodiumDataToPlumbingFields(sampleSource);
  assert.equal(mapped.draft.customerName, 'Pat Example');
  assert.equal(mapped.draft.customerPhone.includes('508'), true);
  assert.equal(mapped.draft.customerEmail, 'pat@example.com');
  assert.equal(mapped.draft.address, '42 Main St, Chatham, MA 02633');
  assert.equal(mapped.draft.jobSummary.toLowerCase().includes('water heater'), true);
  assert.equal(mapped.draft.notes.includes('Gate code: 1234'), true);
  assert.equal(mapped.draft.notes.toLowerCase().includes('morning'), true);
  assert.equal(mapped.draft.neededByDate.length, 10);
  assert.equal(mapped.draft.isUrgent, true);
  assert.equal(mapped.draft.createdDate, '2026-12-20');
  assert.equal(mapped.draft.podiumContactUid, CONTACT_UID);
  assert.equal(mapped.draft.podiumConversationUid, CONVERSATION_UID);
  assert.equal(mapped.filledFields.includes('customerName'), true);
  assert.equal(mapped.summary.includes('Filled'), true);
}

{
  const mapped = mapPodiumDataToPlumbingFields({
    ...sampleSource,
    name: '',
    phone: '',
    email: '',
    address: '',
    extraPhones: [],
    properties: [],
    customFields: [],
    createdAt: '',
    messages: [
      {
        uid: 'msg-2',
        body: 'Please call me at (508) 555-0144. I am at 18 Shore Rd, Orleans, MA 02653. Need a drain cleared.',
        createdAt: '2026-12-22T12:00:00.000Z',
        inbound: true,
      },
    ],
  });
  assert.equal(mapped.draft.customerPhone.includes('555-0144') || mapped.draft.customerPhone.includes('5550144'), true);
  assert.equal(mapped.draft.address.toLowerCase().includes('shore'), true);
  assert.equal(mapped.draft.requestedServiceType, 'Drain / clog');
  assert.equal(mapped.missingFields.includes('customerName'), true);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const liveContact = {
  uid: CONTACT_UID,
  name: 'Pat Example',
  phoneNumbers: ['+15085550199'],
  emails: ['pat@example.com'],
  address: {
    addressLine1: '42 Main St',
    city: 'Chatham',
    state: 'MA',
    postalCode: '02633',
  },
  attributes: [{ label: 'Gate code', value: '1234' }],
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
};

const liveConversation = {
  uid: CONVERSATION_UID,
  contactUid: CONTACT_UID,
  contactName: 'Pat Example',
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
  createdAt: '2026-12-20T15:04:00.000Z',
  contact: liveContact,
  channel: { type: 'sms', identifier: '+15085550199' },
};

const podiumWrites: string[] = [];
const podiumGets: string[] = [];
let mockLocations: Array<{ uid: string; name: string }> = [
  { uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical' },
];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
    return originalFetch(input, init);
  }
  const method = String(init?.method || 'GET').toUpperCase();
  if (url.includes('api.podium.com') || url.includes('/v4/')) {
    if (method !== 'GET') podiumWrites.push(`${method} ${url}`);
    else podiumGets.push(url);
  }
  if (url.includes('/locations')) {
    return jsonResponse({ data: mockLocations });
  }
  if (url.includes(`/conversations/${CONVERSATION_UID}/messages`)) {
    return jsonResponse({
      data: [
        {
          uid: 'msg-1',
          body: 'Water heater is leaking. Can you come tomorrow morning? Urgent.',
          createdAt: '2026-12-21T12:00:00.000Z',
        },
      ],
    });
  }
  if (url.includes(`/conversations/${CONVERSATION_UID}`)) {
    return jsonResponse({ data: liveConversation });
  }
  if (url.includes(`/contacts/${CONTACT_UID}`) || url.includes(`/contacts/${CONVERSATION_UID}`)) {
    return jsonResponse({ data: liveContact });
  }
  if (url.includes(`/contacts/${LIVE_CONTACT_UID}`) || url.includes(`/fsm/contacts/${LIVE_CONTACT_UID}`)) {
    return jsonResponse({ error: 'not found' }, 404);
  }
  if (url.includes('/contacts?uid=') || url.includes('/contacts?contactUid=')) {
    return jsonResponse({ error: 'bad request' }, 400);
  }
  if (
    url.includes(`/fsm/accounts/${LIVE_CONTACT_UID}`) ||
    url.includes(`/fsm/customers/${LIVE_CONTACT_UID}`)
  ) {
    return jsonResponse({ error: 'not found' }, 404);
  }
  if (url.includes(`/fsm/accounts/${LIVE_ACCOUNT_UID}`)) {
    return jsonResponse({
      data: {
        uid: LIVE_ACCOUNT_UID,
        name: 'West Warwick Household',
        contacts: [
          {
            uid: LIVE_CONTACT_UID,
            name: 'West Warwick Customer',
            phoneNumber: LIVE_PHONE,
          },
        ],
      },
    });
  }
  if (url.includes(`/fsm/accounts?contactUid=${LIVE_CONTACT_UID}`)) {
    return jsonResponse({ data: [] });
  }
  if (url.includes(`/fsm/properties/${LIVE_PROPERTY_UID}`)) {
    return jsonResponse({
      data: {
        name: '20 Pike Street',
        type: 'residential',
        address: { line1: '20 Pike Street', city: 'West Warwick', state: 'RI', postalCode: '02893' },
        description: '',
        uid: LIVE_PROPERTY_UID,
        createdAt: '2026-12-30T12:00:00.000Z',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        updatedAt: '2026-12-30T12:00:00.000Z',
        accountUid: LIVE_ACCOUNT_UID,
        externalId: null,
        deletedAt: null,
        archivedAt: null,
        contacts: [
          {
            uid: LIVE_CONTACT_UID,
            firstName: 'West',
            lastName: 'Warwick Customer',
            name: 'West Warwick Customer',
            phoneNumbers: [LIVE_PHONE],
            channels: [{ type: 'email', identifier: 'west.warwick@example.com' }],
          },
        ],
        coordinates: null,
      },
    });
  }
  if (
    url.includes(`/contacts/${encodeURIComponent(LIVE_PHONE)}`) ||
    url.includes(`/contacts/${LIVE_PHONE}`) ||
    url.includes('/contacts/west.warwick@example.com')
  ) {
    return jsonResponse({
      data: {
        uid: LIVE_CONTACT_UID,
        name: 'West Warwick Customer',
        phoneNumbers: [LIVE_PHONE],
        emails: ['west.warwick@example.com'],
        conversations: [{ uid: LIVE_CONVERSATION_UID }],
      },
    });
  }
  if (url.includes(`/conversations/${LIVE_CONVERSATION_UID}/messages`)) {
    return jsonResponse({
      data: [{ uid: 'live-msg-1', body: 'Please repair the fixture.', createdAt: '2026-12-30T12:05:00.000Z' }],
    });
  }
  if (url.includes(`/conversations/${LIVE_CONVERSATION_UID}`)) {
    return jsonResponse({
      data: {
        uid: LIVE_CONVERSATION_UID,
        contactUid: LIVE_CONTACT_UID,
        contactName: 'West Warwick Customer',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        channel: { type: 'sms', identifier: '+14015550123' },
      },
    });
  }
  if (url.includes(`/contacts/${LIVE_CONVERSATION_UID}`)) {
    return jsonResponse({
      data: {
        uid: LIVE_CONTACT_UID,
        name: 'West Warwick Customer',
        phoneNumbers: ['+14015550123'],
        emails: ['west.warwick@example.com'],
        conversations: [{ uid: LIVE_CONVERSATION_UID }],
      },
    });
  }
  if (url.includes(`/fsm/jobs/${LIVE_JOB_UID}`)) {
    return jsonResponse({
      data: {
        status: 'unscheduled',
        uid: LIVE_JOB_UID,
        contactUid: LIVE_CONTACT_UID,
        accountUid: null,
        propertyUid: LIVE_PROPERTY_UID,
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        title: 'Fixture Repair',
        description: '',
        notes: 'Fix the thing',
        address: {
          line1: '20 Pike Street',
          city: 'West Warwick',
          state: 'RI',
          postalCode: '02893',
        },
        createdAt: '2026-12-30T12:00:00.000Z',
      },
      metadata: {},
    });
  }
  if (url.includes(`/fsm/jobs/${LOCAL_JOB_UID}`)) {
    return jsonResponse({
      data: {
        uid: LOCAL_JOB_UID,
        contactUid: LOCAL_CONTACT_UID,
        accountUid: null,
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        title: 'Local contact job',
        address: {
          line1: '20 Pike Street',
          city: 'West Warwick',
          state: 'RI',
          postalCode: '02893',
        },
      },
    });
  }
  if (url.includes(`/fsm/jobs/${JOB_UID}`)) {
    return jsonResponse({
      data: {
        uid: JOB_UID,
        contactUid: CONTACT_UID,
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        title: 'Replace leaking water heater',
        description: '50-gal water heater leaking in basement',
        address: {
          line1: '42 Main St',
          city: 'Chatham',
          state: 'MA',
          postalCode: '02633',
        },
        createdAt: '2026-12-20T15:04:00.000Z',
      },
    });
  }
  if (url.includes('/fsm/job_notes')) {
    return jsonResponse({
      data: [{ uid: 'note-1', body: 'Customer asked for a morning visit.' }],
    });
  }
  if (url.includes('/fsm/visits')) {
    return jsonResponse({
      data: [{ uid: 'visit-1', jobUid: JOB_UID, startAt: '2026-12-31T13:00:00.000Z' }],
    });
  }
  if (url.includes('/fsm/jobs/') || url.includes('/jobs/') || url.includes('/hvac/jobs/') || url.includes('/service_jobs/') || url.includes('/appointments/')) {
    return jsonResponse({ error: 'not found' }, 404);
  }
  if (url.includes('/fsm/')) {
    return jsonResponse({ data: [] });
  }
  if (url.includes('/conversations?')) {
    return jsonResponse({ data: [liveConversation] });
  }
  if (url.includes('/contacts?')) {
    if (url.includes('updated_at=')) {
      return jsonResponse({
        data: [
          {
            uid: LIVE_CONTACT_UID,
            name: 'West Warwick Customer',
            phoneNumbers: [LIVE_PHONE],
            emails: ['west.warwick@example.com'],
            conversations: [{ uid: LIVE_CONVERSATION_UID }],
            updatedAt: '2026-12-30T12:00:00.000Z',
          },
        ],
        metadata: {},
      });
    }
    if (url.includes('limit=')) {
      return jsonResponse({
        data: [
          { uid: '01a113a9-0000-7000-8000-000000000001', name: 'Oldest Contact A' },
          { uid: '01a113a9-0000-7000-8000-000000000099', name: 'Oldest Contact B' },
        ],
        metadata: { nextCursor: 'oldest-page-2' },
      });
    }
    if (url.includes(CONTACT_UID) || url.includes(CONVERSATION_UID)) {
      return jsonResponse({ data: [liveContact] });
    }
    return jsonResponse({ data: [] });
  }
  if (url.includes('/contacts/') || url.includes('/fsm/contacts/')) {
    return jsonResponse({ error: 'not found' }, 404);
  }
  return jsonResponse({ data: [] });
}) as typeof fetch;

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
  registerPlumbingPodiumAutofillRoutes(app);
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

try {
  await withServer(async (baseUrl) => {
    const beforeSales = listDocs('salesLeads').length;
    const beforePlumbing = listDocs('plumbingLeads').length;
    const response = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        link: `https://app.podium.com/inbox/redirect-messages/${CONVERSATION_UID}`,
      }),
    });
    const payload = (await response.json()) as {
      draft?: { customerName?: string; jobSummary?: string; podiumConversationUid?: string };
      error?: string;
    };
    assert.equal(response.status, 200, payload.error || 'autofill failed');
    assert.equal(payload.draft?.customerName, 'Pat Example');
    assert.equal(String(payload.draft?.jobSummary || '').toLowerCase().includes('water heater'), true);
    assert.equal(payload.draft?.podiumConversationUid, CONVERSATION_UID);
    assert.equal(listDocs('salesLeads').length, beforeSales);
    assert.equal(listDocs('plumbingLeads').length, beforePlumbing);
    assert.equal(
      listDocs('salesLeads').some((row) => String(row.data.podiumContactUid || '') === CONTACT_UID),
      false
    );
    assert.equal(podiumWrites.length, 0);

    const contactResponse = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: CONTACT_UID }),
    });
    assert.equal(contactResponse.status, 200);
    assert.equal(listDocs('salesLeads').length, beforeSales);

    const unrecognized = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: 'https://example.com/not-podium' }),
    });
    assert.equal(unrecognized.status, 400);
    const unrecognizedBody = (await unrecognized.json()) as { error?: string };
    assert.equal(Boolean(unrecognizedBody.error), true);

    const jobResponse = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: OWNER_JOB_LINK }),
    });
    const jobPayload = (await jobResponse.json()) as {
      draft?: { customerName?: string; address?: string; jobSummary?: string; neededByDate?: string; notes?: string };
      error?: string;
    };
    assert.equal(jobResponse.status, 200, jobPayload.error || 'job autofill failed');
    assert.equal(jobPayload.draft?.customerName, 'Pat Example');
    assert.equal(String(jobPayload.draft?.address || '').includes('42 Main St'), true);
    assert.equal(String(jobPayload.draft?.jobSummary || '').toLowerCase().includes('water heater'), true);
    assert.equal(String(jobPayload.draft?.jobSummary || '').includes('Leave me alone'), false);
    assert.equal(jobPayload.draft?.neededByDate, '2026-12-31');
    assert.equal(String(jobPayload.draft?.notes || '').includes('morning visit'), true);

    const liveGetsBefore = podiumGets.length;
    const liveJob = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: LIVE_JOB_LINK }),
    });
    const livePayload = (await liveJob.json()) as {
      draft?: {
        customerName?: string;
        customerPhone?: string;
        customerEmail?: string;
        address?: string;
        jobSummary?: string;
        notes?: string;
        podiumContactUid?: string;
        podiumConversationUid?: string;
      };
      error?: string;
    };
    assert.equal(liveJob.status, 200, livePayload.error || 'live-shaped job autofill failed');
    assert.equal(livePayload.draft?.customerName, 'West Warwick Customer');
    assert.equal(String(livePayload.draft?.customerPhone || '').includes('401'), true);
    assert.equal(livePayload.draft?.customerEmail, 'west.warwick@example.com');
    assert.equal(livePayload.draft?.address, '20 Pike Street, West Warwick, RI, 02893');
    assert.equal(livePayload.draft?.jobSummary, 'Fixture Repair');
    assert.equal(String(livePayload.draft?.notes || '').includes('Fix the thing'), true);
    assert.equal(livePayload.draft?.podiumContactUid, LIVE_CONTACT_UID);
    assert.equal(livePayload.draft?.podiumConversationUid, LIVE_CONVERSATION_UID);
    const liveGets = podiumGets.slice(liveGetsBefore);
    assert.equal(
      liveGets.some((url) => url.includes(`/fsm/accounts/${LIVE_ACCOUNT_UID}`)),
      true
    );
    assert.equal(
      liveGets.some((url) => url.includes(`/fsm/accounts/${LIVE_CONTACT_UID}`)),
      false
    );
    assert.equal(
      liveGets.some((url) => url.includes(`/fsm/properties/${LIVE_PROPERTY_UID}`)),
      true
    );
    assert.equal(
      liveGets.some(
        (url) =>
          url.includes(`/contacts/${encodeURIComponent(LIVE_PHONE)}`) || url.includes(`/contacts/${LIVE_PHONE}`)
      ),
      true
    );
    assert.equal(
      liveGets.some((url) => url.includes('/contacts?') && url.includes('limit=')),
      false
    );
    assert.equal(listDocs('salesLeads').length, beforeSales);
    assert.equal(podiumWrites.length, 0);

    putDoc('plumbingLeads', 'local-podium-contact', {
      ownerId: 'office',
      customerName: 'Local Synced Customer',
      customerPhone: '4015550199',
      customerEmail: 'local.synced@example.com',
      address: '',
      notes: '',
      status: 'open',
      podiumContactUid: LOCAL_CONTACT_UID,
      createdAt: '2026-12-30T12:00:00.000Z',
      updatedAt: '2026-12-30T12:00:00.000Z',
    });
    const localGetsBefore = podiumGets.length;
    const localJob = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: LOCAL_JOB_LINK }),
    });
    const localPayload = (await localJob.json()) as {
      draft?: { customerName?: string; customerPhone?: string; customerEmail?: string };
      error?: string;
    };
    assert.equal(localJob.status, 200, localPayload.error || 'local contact job autofill failed');
    assert.equal(localPayload.draft?.customerName, 'Local Synced Customer');
    assert.equal(String(localPayload.draft?.customerPhone || '').includes('401'), true);
    assert.equal(localPayload.draft?.customerEmail, 'local.synced@example.com');
    assert.equal(
      podiumGets.slice(localGetsBefore).some((url) => url.includes('/contacts?') && url.includes('limit=')),
      false
    );
    assert.equal(listDocs('salesLeads').length, beforeSales);
    assert.equal(podiumWrites.length, 0);

    const missingJob = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        link: 'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&_sid=01a2a848-d175-7200-96bc-b1c71468e370',
      }),
    });
    assert.equal(missingJob.status, 404);
    const missingJobBody = (await missingJob.json()) as { error?: string };
    assert.equal(
      missingJobBody.error,
      "This is a Podium job link. Podium's API doesn't expose jobs to the app yet. Open the customer's conversation in Podium and paste that link instead."
    );
  });

  savePodiumConnection({ locationUid: BLOCKED_PODIUM_LOCATION_UID });
  mockLocations = [{ uid: BLOCKED_PODIUM_LOCATION_UID, name: 'Test Location A' }];
  await withServer(async (baseUrl) => {
    const blocked = await fetch(`${baseUrl}/api/plumbing/podium-autofill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: CONVERSATION_UID }),
    });
    assert.equal(blocked.status, 409);
    const body = (await blocked.json()) as { error?: string };
    assert.equal(
      String(body.error || '').toLowerCase().includes('test location a') ||
        String(body.error || '').toLowerCase().includes('blocked'),
      true
    );
    assert.equal(listDocs('salesLeads').length, 1);
  });
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Plumbing Podium autofill tests passed.');
