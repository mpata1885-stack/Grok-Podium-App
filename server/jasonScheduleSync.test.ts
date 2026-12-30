import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BLOCKED_PODIUM_LOCATION_UID,
  PREFERRED_PODIUM_LOCATION_UID,
} from './podiumLocationGuard.ts';
import { layoutJasonScheduleEvent } from '../src/utils/jasonScheduleEvents.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jason-schedule-sync-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.PODIUM_API_BASE = 'https://api.podium.com/v4';
delete process.env.JASON_PODIUM_USER_UID;
process.env.JASON_SCHEDULE_PODIUM_DELAY_MS = '0';

const { openStore, savePodiumConnection, listDocs } = await import('./store.ts');
const {
  refreshJasonSchedule,
  readJasonSchedule,
  resetJasonScheduleCacheForTests,
  isJasonScheduleWebhookEvent,
  jasonScheduleJobUrl,
  jasonScheduleWindow,
  recordAssignedToUser,
  startOfTodayInNewYork,
  technicianFieldsOnRecord,
  visitMatchesJasonWindow,
} = await import('./jasonScheduleSync.ts');

openStore();

const JASON_UID = '01a0f376-61e5-7646-b631-jasonjason01';
const OTHER_UID = '01a0f376-61e5-7646-b631-otherother01';
const JOB_UID = '01a2a848-d175-7200-96bc-b1c71468e37c';
const VISIT_UID = '01a2a848-d175-7200-96bc-visitvisit01';
const PROPERTY_UID = '01a2a848-d175-7200-96bc-property0001';
const CANCELED_JOB_UID = '01a2a848-d175-7200-96bc-canceledjob1';

savePodiumConnection({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
});

const requested: string[] = [];
const originalFetch = globalThis.fetch;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  requested.push(url);
  assert.equal((init?.method || 'GET').toUpperCase(), 'GET');
  assert.equal(url.includes(BLOCKED_PODIUM_LOCATION_UID), false);

  if (url.includes('/v4/users')) {
    return json({
      data: [
        { uid: OTHER_UID, firstName: 'Matt', lastName: 'Owner', locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }] },
        { uid: JASON_UID, firstName: 'Jason', lastName: 'Sales', locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }] },
      ],
      metadata: {},
    });
  }
  if (url.includes('/v4/fsm/visits') && url.includes('endAt=')) {
    return json({ message: "'/endAt has Unexpected field: endAt'" }, 400);
  }
  if (url.includes('/v4/fsm/visits')) {
    return json({
      data: [
        {
          uid: VISIT_UID,
          jobUid: JOB_UID,
          locationUid: PREFERRED_PODIUM_LOCATION_UID,
          startAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          endAt: new Date(Date.now() + 3.5 * 60 * 60 * 1000).toISOString(),
          updatedAt: '2026-12-30T12:00:00.000Z',
          employeeUids: [JASON_UID],
          status: 'scheduled',
        },
        {
          uid: 'visit-other',
          jobUid: 'job-other',
          locationUid: PREFERRED_PODIUM_LOCATION_UID,
          startAt: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
          endAt: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString(),
          employeeUids: [OTHER_UID],
          status: 'scheduled',
        },
        {
          uid: 'visit-canceled',
          jobUid: CANCELED_JOB_UID,
          locationUid: PREFERRED_PODIUM_LOCATION_UID,
          startAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
          employeeUids: [JASON_UID],
          canceledAt: '2026-12-30T11:00:00.000Z',
          status: 'canceled',
        },
        {
          uid: 'visit-old',
          jobUid: 'job-old',
          locationUid: PREFERRED_PODIUM_LOCATION_UID,
          startAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
          employeeUids: [JASON_UID],
          status: 'scheduled',
        },
      ],
      metadata: {},
    });
  }
  if (url.includes(`/v4/fsm/jobs/${JOB_UID}`)) {
    return json({
      data: {
        uid: JOB_UID,
        title: 'No Heat',
        number: '1042',
        status: 'scheduled',
        description: 'Furnace not igniting',
        address: {
          addressLine1: '12 Main Street',
          city: 'Hyannis',
          state: 'MA',
          postalCode: '02601',
        },
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        propertyUid: PROPERTY_UID,
        contactUid: 'contact-1',
        employeeUids: [JASON_UID],
      },
      metadata: {},
    });
  }
  if (url.includes(`/v4/fsm/jobs/${CANCELED_JOB_UID}`)) {
    return json({
      data: {
        uid: CANCELED_JOB_UID,
        title: 'Canceled visit',
        status: 'canceled',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        assignedUserUids: [JASON_UID],
      },
      metadata: {},
    });
  }
  if (url.includes(`/v4/fsm/properties/${PROPERTY_UID}`)) {
    return json({
      data: {
        uid: PROPERTY_UID,
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        contacts: [{ contactUid: 'contact-1', relationship: 'owner' }],
      },
      metadata: {},
    });
  }
  if (url.includes('/v4/contacts/contact-1')) {
    return json({
      data: {
        uid: 'contact-1',
        name: 'Pat Customer',
        phoneNumbers: ['5085550199'],
      },
    });
  }
  if (url.includes('/v4/fsm/job_notes')) {
    return json({ data: [{ body: 'Call on arrival' }], metadata: {} });
  }
  if (url.includes('/v4/locations')) {
    return json({ data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical' }] });
  }
  return json({ error: `unexpected ${url}` }, 404);
}) as typeof fetch;

assert.equal(jasonScheduleJobUrl(JOB_UID), `https://app.podium.com/hvac/jobs?locationUid=${PREFERRED_PODIUM_LOCATION_UID}&_sid=${JOB_UID}`);
assert.equal(isJasonScheduleWebhookEvent('job.updated'), true);
assert.equal(isJasonScheduleWebhookEvent('visit.created'), true);
assert.equal(isJasonScheduleWebhookEvent('contact.updated'), false);
assert.deepEqual(technicianFieldsOnRecord({ employeeUids: [JASON_UID], title: 'No Heat' }), ['employeeUids']);
assert.equal(recordAssignedToUser({ employeeUids: [JASON_UID] }, JASON_UID), true);
assert.equal(recordAssignedToUser({ employeeUids: [OTHER_UID] }, JASON_UID), false);
const window = jasonScheduleWindow(new Date('2026-12-30T15:00:00.000Z'));
assert.equal(window.start.toISOString(), startOfTodayInNewYork(new Date('2026-12-30T15:00:00.000Z')).toISOString());
assert.equal(
  visitMatchesJasonWindow(
    {
      employeeUids: [JASON_UID],
      startAt: window.start.toISOString(),
      status: 'scheduled',
    },
    JASON_UID,
    window
  ),
  true
);
assert.equal(
  visitMatchesJasonWindow(
    {
      employeeUids: [JASON_UID],
      startAt: new Date(window.start.getTime() - 60 * 1000).toISOString(),
      status: 'scheduled',
    },
    JASON_UID,
    window
  ),
  false
);

const layout = layoutJasonScheduleEvent('2026-12-30T14:00:00', '2026-12-30T15:00:00');
assert.equal(layout.allDay, false);
assert.equal(layoutJasonScheduleEvent('2026-12-30T05:00:00', '2026-12-30T06:00:00').allDay, true);

resetJasonScheduleCacheForTests();
const snapshot = await refreshJasonSchedule('test');
assert.equal(snapshot.ok, true);
assert.equal(snapshot.jasonUserUid, JASON_UID);
assert.equal(snapshot.matchSource, 'firstName');
assert.equal(snapshot.events.length, 1);
assert.equal(snapshot.events[0].customerName, 'Pat Customer');
assert.equal(snapshot.events[0].phone, '5085550199');
assert.equal(snapshot.events[0].jobType, 'No Heat');
assert.equal(snapshot.events[0].jobNumber, '1042');
assert.match(snapshot.events[0].address, /12 Main Street/);
assert.match(snapshot.events[0].notes, /Furnace not igniting/);
assert.match(snapshot.events[0].notes, /Call on arrival/);
assert.equal(snapshot.events[0].podiumUrl, jasonScheduleJobUrl(JOB_UID));
assert.equal(snapshot.technicianFields.includes('visit.employeeUids'), true);
assert.equal(requested.some((url) => url.includes('/fsm/visits') && url.includes('startAt=') && !url.includes('endAt=')), true);
assert.equal(requested.some((url) => url.includes(`/fsm/jobs/${JOB_UID}`)), true);
assert.equal(requested.some((url) => url.includes('/fsm/jobs/job-other')), false);
assert.equal(requested.some((url) => url.includes(`/fsm/jobs/${CANCELED_JOB_UID}`)), false);
assert.equal(requested.some((url) => url.includes('/fsm/jobs/job-old')), false);
assert.equal(requested.some((url) => url.includes(`/fsm/properties/${PROPERTY_UID}`)), true);
const callsAfterFirstSync = requested.length;
await refreshJasonSchedule('test-cache');
assert.equal(requested.filter((url) => url.includes(`/fsm/jobs/${JOB_UID}`)).length, 1);
assert.equal(requested.filter((url) => url.includes(`/fsm/properties/${PROPERTY_UID}`)).length, 1);
assert.equal(requested.some((url) => url.includes(BLOCKED_PODIUM_LOCATION_UID)), false);
assert.equal(requested.every((url) => !url.includes('method=POST')), true);
const futureLeads = listDocs('salesLeads').filter((row) => row.data.jasonFuture === true);
assert.equal(futureLeads.length, 1);
assert.equal(futureLeads[0].data.source, 'Podium (Jason job)');
assert.equal(futureLeads[0].data.customerName, 'Pat Customer');
assert.equal(futureLeads[0].data.podiumJobUid, JOB_UID);

const filtered = readJasonSchedule(
  new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
);
assert.equal(filtered.events.length, 1);

process.env.JASON_PODIUM_USER_UID = OTHER_UID;
resetJasonScheduleCacheForTests();
const overridden = await refreshJasonSchedule('test-env');
assert.equal(overridden.jasonUserUid, OTHER_UID);
assert.equal(overridden.matchSource, 'env');
assert.equal(overridden.events.length, 1);
assert.equal(overridden.events[0].id, 'visit-other');

const pageCallsBefore = requested.length;
await refreshJasonSchedule('page');
const pageCallsAfterFirst = requested.length;
await refreshJasonSchedule('page');
assert.equal(requested.length, pageCallsAfterFirst);
assert.equal(pageCallsAfterFirst >= pageCallsBefore, true);
void callsAfterFirstSync;

globalThis.fetch = originalFetch;
console.log('jasonScheduleSync tests passed');
