import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jason-future-crm-'));
process.env.DATA_DIR = dataDir;

const { openStore, putDoc, listDocs, getDoc } = await import('./store.ts');
const {
  promoteDueJasonFutureLeads,
  shouldPromoteJasonFutureLead,
  syncJasonFutureLeadsFromSchedule,
} = await import('./jasonFutureCrm.ts');

openStore();

putDoc('salesLeads', 'existing-st-lead', {
  ownerId: 'office',
  customerName: 'Restored ServiceTitan Lead',
  customerPhone: '5085550100',
  address: '1 Main',
  notes: 'Keep me',
  status: 'open',
  source: 'ServiceTitan',
  createdDate: '2026-01-01',
  estimates: [],
});

const futureEvent = {
  id: 'visit-1',
  start: '2026-12-31T15:00:00.000Z',
  end: '2026-12-31T16:00:00.000Z',
  customerName: 'Pat Customer',
  phone: '5085550199',
  address: '12 Main Street, Hyannis, MA, 02601',
  jobType: 'No Heat',
  title: 'No Heat',
  jobNumber: '1042',
  status: 'scheduled',
  notes: 'Call on arrival',
  jobUid: 'job-1',
  visitUid: 'visit-1',
  podiumUrl: 'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&_sid=job-1',
};

const first = syncJasonFutureLeadsFromSchedule([futureEvent], new Date('2026-12-30T15:00:00.000Z'));
assert.equal(first.created, 1);
assert.equal(listDocs('salesLeads').length, 2);
const created = listDocs('salesLeads').find((row) => row.data.podiumJobUid === 'job-1');
assert.ok(created);
assert.equal(created?.data.jasonFuture, true);
assert.equal(created?.data.source, 'Podium (Jason job)');
assert.equal(created?.data.customerPhone, '5085550199');
assert.equal(created?.data.podiumVisitUid, 'visit-1');

putDoc('salesLeads', created!.id, {
  ...created!.data,
  customerName: 'No Heat',
  address: '',
  customerPhone: '',
});
const corrected = syncJasonFutureLeadsFromSchedule([futureEvent], new Date('2026-12-30T15:00:00.000Z'));
assert.equal(corrected.updated, 1);
assert.equal(getDoc('salesLeads', created!.id)?.customerName, 'Pat Customer');
assert.equal(getDoc('salesLeads', created!.id)?.address, '12 Main Street, Hyannis, MA, 02601');
assert.equal(getDoc('salesLeads', created!.id)?.customerPhone, '5085550199');

const second = syncJasonFutureLeadsFromSchedule(
  [{ ...futureEvent, start: '2027-01-02T15:00:00.000Z', notes: 'Rescheduled' }],
  new Date('2026-12-30T15:00:00.000Z')
);
assert.equal(second.created, 0);
assert.equal(second.updated, 1);
assert.equal(listDocs('salesLeads').filter((row) => row.data.podiumJobUid === 'job-1').length, 1);
assert.equal(getDoc('salesLeads', created!.id)?.jasonJobDate, '2027-01-02');
assert.equal(getDoc('salesLeads', created!.id)?.notes, 'Rescheduled');

const removed = syncJasonFutureLeadsFromSchedule([], new Date('2026-12-30T15:00:00.000Z'));
assert.equal(removed.removed, 1);
assert.equal(getDoc('salesLeads', created!.id), null);
assert.equal(getDoc('salesLeads', 'existing-st-lead')?.customerName, 'Restored ServiceTitan Lead');

syncJasonFutureLeadsFromSchedule([futureEvent], new Date('2026-12-30T15:00:00.000Z'));
assert.equal(shouldPromoteJasonFutureLead('2026-12-30', new Date('2026-12-30T15:00:00.000Z')), false);
assert.equal(shouldPromoteJasonFutureLead('2026-12-30', new Date('2026-12-31T15:00:00.000Z')), true);
const promoted = promoteDueJasonFutureLeads(new Date('2027-01-01T15:00:00.000Z'));
assert.equal(promoted, 1);
const moved = listDocs('salesLeads').find((row) => row.data.podiumJobUid === 'job-1');
assert.equal(moved?.data.jasonFuture, false);

const afterMove = syncJasonFutureLeadsFromSchedule([], new Date('2027-01-01T15:00:00.000Z'));
assert.equal(afterMove.removed, 0);
assert.equal(getDoc('salesLeads', moved!.id)?.jasonFuture, false);
assert.equal(getDoc('salesLeads', 'existing-st-lead')?.notes, 'Keep me');

console.log('jasonFutureCrm tests passed');
