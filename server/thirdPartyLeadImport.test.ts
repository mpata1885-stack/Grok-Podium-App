import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  countOpenSalesCrmLeads,
  countOpenThirdPartyLeads,
  isSalesCrmLead,
  isThirdPartyLead,
} from '../src/utils/thirdPartyLeads.ts';
import type { SalesLead } from '../src/types/hvac.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'third-party-lead-import-'));
process.env.DATA_DIR = dataDir;
process.env.ANGI_LEAD_POLLER = '0';
process.env.ANGI_LEAD_GRAPH_MOCK = '1';

const { openStore, listDocs, patchDoc, putDoc, migrateAngiLeadsToThirdParty } = await import('./store.ts');
const {
  checkAngiLeadEmails,
  importAngiLeadMessage,
  importScorpionLeadMessage,
  loadMockAngiGraphMessages,
  loadMockScorpionGraphMessages,
} = await import('./angiLeadImport.ts');

openStore();

putDoc('salesLeads', 'lead-legacy-angi', {
  ownerId: 'angi-import',
  customerName: 'Legacy Angi',
  createdDate: '2026-12-01',
  notes: 'Called twice',
  comments: 'Need a boiler',
  address: '1 Main St',
  customerPhone: '+15085550999',
  customerEmail: 'legacy@example.com',
  estimatePageUrl: '',
  estimates: [],
  status: 'follow_up',
  source: 'Angi',
  angiJobNumber: '900000001',
  called: true,
  texted: true,
  isHot: true,
});

const migrated = migrateAngiLeadsToThirdParty();
assert.equal(migrated, 1);
const legacy = listDocs('salesLeads').find((row) => row.id === 'lead-legacy-angi');
assert.equal(legacy?.data.crmBoard, 'third_party');
assert.equal(legacy?.data.notes, 'Called twice');
assert.equal(legacy?.data.called, true);
assert.equal(legacy?.data.texted, true);
assert.equal(legacy?.data.isHot, true);
assert.equal(legacy?.data.status, 'follow_up');
assert.equal(migrateAngiLeadsToThirdParty(), 0);

const asLead = (row: { id: string; data: Record<string, unknown> }): SalesLead =>
  ({
    id: row.id,
    ownerId: String(row.data.ownerId || ''),
    customerName: String(row.data.customerName || ''),
    createdDate: String(row.data.createdDate || ''),
    notes: String(row.data.notes || ''),
    address: String(row.data.address || ''),
    customerPhone: String(row.data.customerPhone || ''),
    estimatePageUrl: '',
    estimates: [],
    status: (row.data.status as SalesLead['status']) || 'open',
    source: row.data.source ? String(row.data.source) : undefined,
    angiJobNumber: row.data.angiJobNumber ? String(row.data.angiJobNumber) : undefined,
    crmBoard: row.data.crmBoard === 'sales_crm' || row.data.crmBoard === 'third_party' ? row.data.crmBoard : undefined,
    scorpionDedupeKey: row.data.scorpionDedupeKey ? String(row.data.scorpionDedupeKey) : undefined,
  }) as SalesLead;

assert.equal(isThirdPartyLead(asLead(legacy!)), true);
assert.equal(isSalesCrmLead(asLead(legacy!)), false);

const first = await checkAngiLeadEmails();
assert.equal(first.ok, true);

const scorpionLeads = listDocs('salesLeads').filter((row) => row.data.source === 'Scorpion');
assert.equal(scorpionLeads.length, 3);
assert.equal(scorpionLeads.every((row) => row.data.crmBoard === 'third_party'), true);

const jane = scorpionLeads.find((row) => row.data.customerName === 'Jane Sample');
const daniel = scorpionLeads.find((row) => row.data.customerName === 'Daniel Example');
const morgan = scorpionLeads.find((row) => row.data.customerName === 'Morgan Testwell');
assert.ok(jane && daniel && morgan);
assert.equal(String(jane?.data.scorpionDedupeKey || '').startsWith('scorpion:form:'), true);
assert.equal(daniel?.data.scorpionDedupeKey, 'scorpion:comm:22222222-2222-4222-8222-222222222222');
assert.equal(morgan?.data.scorpionLeadType, 'AI Chat');

patchDoc('salesLeads', jane!.id, { notes: 'Left voicemail', called: true, status: 'follow_up' });

const replayForm = importScorpionLeadMessage({
  ...loadMockScorpionGraphMessages()[0],
  id: 'mock-scorpion-lead-1-replay',
});
assert.equal(replayForm.outcome, 'duplicate');

const replayComm = importScorpionLeadMessage({
  ...loadMockScorpionGraphMessages()[1],
  id: 'mock-scorpion-lead-2-replay',
});
assert.equal(replayComm.outcome, 'duplicate');

const fallbackHtml = `
<html><body>
<h1>You have a new Text Request</h1>
<div><strong>Pat Fallback</strong> <span>This lead contacted Monomoy Mechanical, LLC on <strong>December 10, 2026</strong> at <strong>9:00 am EST</strong>.</span></div>
<table><tr><td><strong>DETAILS</strong></td><td><span>Text Request</span></td></tr></table>
<div>
<div><strong>First Name</strong> <span>Pat</span></div>
<div><strong>Last Name</strong> <span>Fallback</span></div>
<div><strong>Phone</strong> <span>(508) 555-0199</span></div>
<div><strong>Message</strong> <span>Need a quote for a heat pump.</span></div>
</div>
<p>Download the Scorpion App for mobile:</p>
</body></html>`;
const fallbackFirst = importScorpionLeadMessage({
  id: 'mock-scorpion-fallback-1',
  subject: 'New Text Request from Pat Fallback',
  receivedDateTime: '2026-12-10T14:00:00Z',
  fromAddress: 'noreply@notifications.scorpion.co',
  html: fallbackHtml,
  text: '',
});
assert.equal(fallbackFirst.outcome, 'imported');
assert.equal(fallbackFirst.dedupeKey.startsWith('scorpion:hash:'), true);
const fallbackReplay = importScorpionLeadMessage({
  id: 'mock-scorpion-fallback-2',
  subject: 'Fw: New Text Request from Pat Fallback',
  receivedDateTime: '2026-12-12T14:00:00Z',
  fromAddress: 'cliberty@monomoymechanical.com',
  html: `<div><font><b>From:</b> Scorpion &lt;noreply@notifications.scorpion.co&gt;<br>
<b>Sent:</b> Thursday, December 10, 2026 9:00 AM<br>
<b>Subject:</b> New Text Request from Pat Fallback</font></div>${fallbackHtml}`,
  text: '',
});
assert.equal(fallbackReplay.outcome, 'duplicate');
assert.equal(listDocs('salesLeads').filter((row) => row.data.customerName === 'Pat Fallback').length, 1);

const ignored = importScorpionLeadMessage(loadMockScorpionGraphMessages().find((row) => row.id === 'mock-scorpion-signin-1')!);
assert.equal(ignored.outcome, 'ignored');

const emily = listDocs('salesLeads').find((row) => row.data.angiJobNumber === '900000101');
assert.ok(emily);
const beforeCount = listDocs('salesLeads').length;
const attached = importScorpionLeadMessage({
  id: 'mock-scorpion-angi-relay-1',
  subject: 'New Angi Contact Form from Emily Carter',
  receivedDateTime: '2026-12-28T15:10:00Z',
  fromAddress: 'noreply@notifications.scorpion.co',
  html: fs.readFileSync(path.join(process.cwd(), 'server/fixtures/scorpion-angi-relay.html'), 'utf8'),
  text: '',
});
assert.equal(attached.outcome, 'attached');
assert.equal(attached.leadId, emily!.id);
assert.equal(listDocs('salesLeads').length, beforeCount);
const emilyAfter = listDocs('salesLeads').find((row) => row.id === emily!.id);
assert.match(String(emilyAfter?.data.notes || ''), /Scorpion Angi/);

const editedJane = listDocs('salesLeads').find((row) => row.id === jane!.id);
assert.equal(editedJane?.data.notes, 'Left voicemail');
assert.equal(editedJane?.data.called, true);
assert.equal(editedJane?.data.status, 'follow_up');

const second = await checkAngiLeadEmails();
assert.equal(second.ok, true);
assert.equal(second.imported, 0);
assert.equal(listDocs('salesLeads').find((row) => row.id === jane!.id)?.data.notes, 'Left voicemail');

const mapped = listDocs('salesLeads').map(asLead);
assert.equal(countOpenThirdPartyLeads(mapped) >= 4, true);
assert.equal(
  mapped.filter((lead) => isSalesCrmLead(lead) && lead.source === 'Angi').length,
  0
);

patchDoc('salesLeads', jane!.id, { crmBoard: 'sales_crm' });
const moved = asLead(listDocs('salesLeads').find((row) => row.id === jane!.id)!);
assert.equal(isSalesCrmLead(moved), true);
assert.equal(isThirdPartyLead(moved), false);
assert.equal(countOpenSalesCrmLeads(listDocs('salesLeads').map(asLead)) >= 1, true);

const angiReplay = importAngiLeadMessage({ ...loadMockAngiGraphMessages()[0], id: 'mock-angi-after-scorpion' });
assert.equal(angiReplay.outcome, 'duplicate');

console.log('thirdPartyLeadImport.test.ts passed');
