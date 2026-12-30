import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'third-party-lead-email-import-'));
process.env.DATA_DIR = dataDir;
process.env.ANGI_LEAD_POLLER = '0';
process.env.ANGI_LEAD_GRAPH_MOCK = '0';
delete process.env.THIRD_PARTY_LEAD_IMPORT_SECRET;
delete process.env.MICROSOFT_REQUEST_MAIL_READ;

const { openStore, listDocs } = await import('./store.ts');
const { registerAngiLeadRoutes } = await import('./angiLeadImport.ts');
const { isMicrosoftConnected } = await import('./microsoft.ts');

openStore();
assert.equal(isMicrosoftConnected(), false);

const fixturesDir = path.resolve(process.cwd(), 'server/fixtures');
const angiHtml = fs.readFileSync(path.join(fixturesDir, 'angi-lead-sample-1.html'), 'utf8');
const scorpionHtml = fs.readFileSync(path.join(fixturesDir, 'scorpion-lead-sample-2.html'), 'utf8');

const angiEmail = {
  id: 'graph-angi-lead-1',
  internetMessageId: '<angi-900000101@angi>',
  subject: 'New Customer Match: Gas Boiler or Radiator Heat Install - from Angi #900000101',
  receivedDateTime: '2026-12-28T15:04:00Z',
  fromAddress: 'no-reply@angi.com',
  fromName: 'Angi',
  html: angiHtml,
  text: '',
};

const scorpionEmail = {
  id: 'graph-scorpion-forward-1',
  internetMessageId: '<scorpion-daniel@notifications>',
  subject: 'Fw: New Appointment Request from Daniel Example',
  receivedDateTime: '2026-10-22T12:00:00Z',
  fromAddress: 'cliberty@monomoymechanical.com',
  fromName: 'Christopher Liberty',
  html: scorpionHtml,
  text: '',
};

const homeAdvisorEmail = {
  id: 'graph-homeadvisor-1',
  subject: 'New Opportunity: a homeowner requested you',
  receivedDateTime: '2026-12-27T12:00:00Z',
  fromAddress: 'newlead@homeadvisor.com',
  html: '<html><body><p>There’s a new Opportunity near you</p><p>Lead #: 900000199</p></body></html>',
  text: '',
};

const app = express();
app.use(express.json({ limit: '20mb' }));
registerAngiLeadRoutes(app);

const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
const baseUrl = `http://127.0.0.1:${address.port}`;

async function postEmails(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}/api/third-party-leads/import-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

try {
  const created = await postEmails(angiEmail);
  assert.equal(created.status, 200);
  const createdResults = created.json.results as Array<Record<string, unknown>>;
  assert.equal(createdResults.length, 1);
  assert.equal(createdResults[0]?.id, angiEmail.id);
  assert.equal(createdResults[0]?.source, 'angi');
  assert.equal(createdResults[0]?.status, 'created');
  assert.ok(createdResults[0]?.leadId);

  const angiLead = listDocs('salesLeads').find((row) => row.data.angiJobNumber === '900000101');
  assert.ok(angiLead);
  assert.equal(angiLead?.data.crmBoard, 'third_party');
  assert.equal(angiLead?.data.source, 'Angi');
  assert.equal(angiLead?.data.customerName, 'Emily Carter');
  assert.equal(
    listDocs('salesLeads').filter((row) => row.data.crmBoard === 'sales_crm').length,
    0
  );

  const resent = await postEmails(angiEmail);
  const resentResults = resent.json.results as Array<Record<string, unknown>>;
  assert.equal(resentResults[0]?.status, 'duplicate');
  assert.equal(resentResults[0]?.leadId, angiLead?.id);
  assert.equal(listDocs('salesLeads').filter((row) => row.data.angiJobNumber === '900000101').length, 1);

  const differentId = await postEmails({
    ...angiEmail,
    id: 'outlook-connector-other-id-format',
    internetMessageId: '<angi-900000101-other@angi>',
  });
  const differentIdResults = differentId.json.results as Array<Record<string, unknown>>;
  assert.equal(differentIdResults[0]?.status, 'duplicate');
  assert.equal(differentIdResults[0]?.leadId, angiLead?.id);

  const internetReplay = await postEmails({
    ...angiEmail,
    id: 'completely-different-graph-id',
  });
  const internetReplayResults = internetReplay.json.results as Array<Record<string, unknown>>;
  assert.equal(internetReplayResults[0]?.status, 'duplicate');
  assert.equal(internetReplayResults[0]?.leadId, angiLead?.id);

  const scorpion = await postEmails(scorpionEmail);
  const scorpionResults = scorpion.json.results as Array<Record<string, unknown>>;
  assert.equal(scorpionResults[0]?.source, 'scorpion');
  assert.equal(scorpionResults[0]?.status, 'created');
  const scorpionLead = listDocs('salesLeads').find((row) => row.data.customerName === 'Daniel Example');
  assert.ok(scorpionLead);
  assert.equal(scorpionLead?.data.crmBoard, 'third_party');
  assert.equal(scorpionLead?.data.source, 'Scorpion');

  const ignored = await postEmails(homeAdvisorEmail);
  const ignoredResults = ignored.json.results as Array<Record<string, unknown>>;
  assert.equal(ignoredResults[0]?.status, 'ignored');
  assert.equal(ignoredResults[0]?.source, null);
  assert.equal(listDocs('salesLeads').some((row) => String(row.data.angiJobNumber || '') === '900000199'), false);

  const batch = await postEmails([
    angiEmail,
    homeAdvisorEmail,
    { ...scorpionEmail, id: 'graph-scorpion-forward-1-again' },
  ]);
  const batchResults = batch.json.results as Array<Record<string, unknown>>;
  assert.equal(batchResults[0]?.status, 'duplicate');
  assert.equal(batchResults[1]?.status, 'ignored');
  assert.equal(batchResults[2]?.status, 'duplicate');

  const tooMany = await postEmails(Array.from({ length: 51 }, (_, index) => ({ ...homeAdvisorEmail, id: `bulk-${index}` })));
  assert.equal(tooMany.status, 400);

  const statusResponse = await fetch(`${baseUrl}/api/third-party-leads/status`);
  const statusJson = (await statusResponse.json()) as { lastEmailImportAt?: string | null; needsReconnect?: boolean };
  assert.ok(statusJson.lastEmailImportAt);
  assert.equal(statusJson.needsReconnect, false);
  assert.equal(isMicrosoftConnected(), false);
} finally {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

console.log('thirdPartyLeadEmailImport.test.ts passed');
