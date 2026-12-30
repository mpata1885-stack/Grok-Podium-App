import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PREFERRED_PODIUM_LOCATION_UID } from './podiumLocationGuard.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jason-schedule-customer-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.PODIUM_API_BASE = 'https://api.podium.com/v4';
process.env.JASON_PODIUM_USER_UID = 'jason-user';
process.env.JASON_SCHEDULE_PODIUM_DELAY_MS = '0';

const { openStore, savePodiumConnection, listDocs } = await import('./store.ts');
const { refreshJasonSchedule, resetJasonScheduleCacheForTests } = await import('./jasonScheduleSync.ts');

openStore();
savePodiumConnection({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
});

const JOB_UID = 'job-live-shape';
const VISIT_UID = 'visit-live-shape';
const PROPERTY_UID = 'property-live-shape';
const CONTACT_UID = 'contact-live-shape';
const requested: string[] = [];
let jobLookups = 0;
let failJobLookup = true;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(status === 429 ? { 'Retry-After': 'Wed, 21 Oct 2015 07:28:00 GMT' } : {}),
    },
  });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  requested.push(url);
  assert.equal((init?.method || 'GET').toUpperCase(), 'GET');
  if (url.includes('/v4/users')) {
    return json({ data: [{ uid: 'jason-user', firstName: 'Jason', lastName: 'Houle' }] });
  }
  if (url.includes('/v4/fsm/visits')) {
    return json({
      data: [
        {
          uid: VISIT_UID,
          jobUid: JOB_UID,
          locationUid: PREFERRED_PODIUM_LOCATION_UID,
          startAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          endAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
          employeeUids: ['jason-user'],
          status: 'scheduled',
          title: 'Estimate Boiler',
        },
      ],
    });
  }
  if (url.includes(`/v4/fsm/jobs/${JOB_UID}`)) {
    jobLookups += 1;
    if (failJobLookup) return json({ message: 'rate limited' }, 429);
    return json({
      data: {
        uid: JOB_UID,
        title: 'Estimate Boiler',
        number: 'IMP-20558',
        status: 'scheduled',
        description: 'Replace boiler',
        createdAt: '2026-12-09T12:00:00.000Z',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        propertyUid: PROPERTY_UID,
        contactUid: CONTACT_UID,
        address: {
          line1: '195 Whelpley Road',
          city: 'Eastham',
          state: 'MA',
          postalCode: '02642',
        },
      },
    });
  }
  if (url.includes(`/v4/fsm/properties/${PROPERTY_UID}`)) {
    return json({
      data: {
        uid: PROPERTY_UID,
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        address: {
          line1: '195 Whelpley Road',
          city: 'Eastham',
          state: 'MA',
          postalCode: '02642',
        },
        contacts: [{ contactUid: CONTACT_UID, relationship: 'owner' }],
      },
    });
  }
  if (url.includes(`/v4/contacts/${CONTACT_UID}`)) {
    return json({ message: 'not found' }, 404);
  }
  if (url.includes('/v4/contacts?')) {
    return json({
      data: [
        {
          uid: CONTACT_UID,
          name: 'Matthew Dempsey',
          phoneNumbers: ['+15185241444'],
        },
      ],
      metadata: {},
    });
  }
  if (url.includes('/v4/fsm/job_notes')) {
    return json({ data: [] });
  }
  return json({ error: `unexpected ${url}` }, 404);
}) as typeof fetch;

resetJasonScheduleCacheForTests();
const failed = await refreshJasonSchedule('manual');
assert.equal(failed.ok, true);
assert.equal(failed.events.length, 1);
assert.notEqual(failed.events[0].customerName, 'Estimate Boiler');
assert.equal(failed.events[0].title, 'Estimate Boiler');
const lookupsAfterFailure = jobLookups;
assert.equal(lookupsAfterFailure >= 1, true);

failJobLookup = false;
const recovered = await refreshJasonSchedule('manual');
assert.equal(jobLookups > lookupsAfterFailure, true);
assert.equal(recovered.events[0].customerName, 'Matthew Dempsey');
assert.equal(recovered.events[0].phone, '+15185241444');
assert.match(recovered.events[0].address, /195 Whelpley Road/);
assert.match(recovered.events[0].address, /Eastham/);
assert.equal(recovered.events[0].title, 'Estimate Boiler');
assert.notEqual(recovered.events[0].customerName, recovered.events[0].title);
assert.equal(requested.some((url) => url.includes('/v4/contacts?') && url.includes('updated_at=')), true);
assert.equal(requested.filter((url) => url.includes('/v4/contacts?')).length <= 8, true);

const future = listDocs('salesLeads').find((row) => row.data.podiumJobUid === JOB_UID);
assert.equal(future?.data.customerName, 'Matthew Dempsey');
assert.match(String(future?.data.address || ''), /195 Whelpley Road/);
assert.equal(future?.data.customerPhone, '+15185241444');

console.log('jasonScheduleCustomer tests passed');
