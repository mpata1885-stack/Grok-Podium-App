import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'angi-lead-import-'));
process.env.DATA_DIR = dataDir;
process.env.ANGI_LEAD_POLLER = '0';
process.env.ANGI_LEAD_GRAPH_MOCK = '0';

const { openStore, listDocs, patchDoc, saveMicrosoftTokens } = await import('./store.ts');
const { checkAngiLeadEmails, importAngiLeadMessage, loadMockAngiGraphMessages } = await import(
  './angiLeadImport.ts'
);
const { microsoftTokenHasMailRead } = await import('./microsoft.ts');

openStore();

saveMicrosoftTokens({
  accessToken: 'mock-access',
  refreshToken: 'mock-refresh',
  expiresAt: Date.now() + 3600_000,
  userEmail: 'matt@example.com',
  displayName: 'Matt',
  scopes: 'User.Read Mail.Send',
  connectedAt: Date.now(),
  updatedAt: Date.now(),
});
assert.equal(microsoftTokenHasMailRead(), false);

const missingScope = await checkAngiLeadEmails();
assert.equal(missingScope.ok, false);
assert.match(missingScope.error || '', /Reconnect Microsoft 365 to import 3rd party leads/);
assert.equal(listDocs('salesLeads').length, 0);

process.env.ANGI_LEAD_GRAPH_MOCK = '1';
saveMicrosoftTokens({
  scopes: 'offline_access User.Read Mail.Send Mail.Read',
  updatedAt: Date.now(),
});

const first = await checkAngiLeadEmails();
assert.equal(first.ok, true);
assert.equal(listDocs('salesLeads').filter((row) => row.data.source === 'Angi').length, 3);

const names = listDocs('salesLeads')
  .filter((row) => row.data.source === 'Angi')
  .map((row) => String(row.data.customerName || ''))
  .sort();
assert.deepEqual(names, ['Emily Carter', 'Michael Reed', 'daniel.brooks@example.com']);

const emily = listDocs('salesLeads').find((row) => row.data.angiJobNumber === '900000101');
assert.ok(emily);
assert.equal(emily?.data.source, 'Angi');
assert.equal(emily?.data.crmBoard, 'third_party');
assert.equal(emily?.data.customerPhone, '+15085550142');
assert.equal(emily?.data.angiLeadId, '800000101');

patchDoc('salesLeads', emily!.id, { customerName: 'Emily C. Edited', notes: 'Called once' });

const second = await checkAngiLeadEmails();
assert.equal(second.ok, true);
assert.equal(second.imported, 0);
assert.equal(listDocs('salesLeads').filter((row) => row.data.source === 'Angi').length, 3);
const edited = listDocs('salesLeads').find((row) => row.id === emily!.id);
assert.equal(edited?.data.customerName, 'Emily C. Edited');
assert.equal(edited?.data.notes, 'Called once');

const duplicateMessage = loadMockAngiGraphMessages()[0];
const replay = importAngiLeadMessage({ ...duplicateMessage, id: 'mock-angi-lead-1-replay' });
assert.equal(replay.outcome, 'duplicate');
assert.equal(listDocs('salesLeads').filter((row) => row.data.source === 'Angi').length, 3);

const ignored = importAngiLeadMessage(loadMockAngiGraphMessages().find((row) => row.id === 'mock-homeadvisor-opportunity-1')!);
assert.equal(ignored.outcome, 'ignored');
assert.equal(listDocs('salesLeads').filter((row) => row.data.source === 'Angi').length, 3);

console.log('angiLeadImport.test.ts passed');
