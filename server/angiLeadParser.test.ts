import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  decodeProofpointUrl,
  parseAngiLeadEmail,
  parseMailboxAddress,
} from './angiLeadParser.ts';
import { microsoftRefreshScopes, microsoftScopesIncludeMailRead, microsoftTokenHasMailRead } from './microsoft.ts';
import type { MicrosoftTokenRow } from './store.ts';

const fixturesDir = path.resolve(process.cwd(), 'server/fixtures');

function sampleHtml(n: number): string {
  return fs.readFileSync(path.join(fixturesDir, `angi-lead-sample-${n}.html`), 'utf8');
}

assert.equal(parseMailboxAddress('Angi <no-reply@angi.com>'), 'no-reply@angi.com');
assert.equal(parseMailboxAddress('NO-REPLY@ANGI.COM'), 'no-reply@angi.com');

const proofpoint =
  'https://urldefense.proofpoint.com/v2/url?u=https-3A__office.angi.com_app_h_100000001_leads_lead-2Dboard_-3FleadId-3D800000101-26template-5Fid-3D112-26todo-5Fid-3D600000101-26entry-5Fpoint-5Fid-3D31597050&amp;d=DwMCAg&amp;c=FAKE';
assert.equal(
  decodeProofpointUrl(proofpoint),
  'https://office.angi.com/app/h/100000001/leads/lead-board/?leadId=800000101&template_id=112&todo_id=600000101&entry_point_id=31597050'
);

const sample1 = parseAngiLeadEmail({
  from: 'Angi <no-reply@angi.com>',
  subject: 'New Customer Match: Gas Boiler or Radiator Heat Install - from Angi #900000101',
  html: sampleHtml(1),
  receivedAt: '2026-12-28T15:04:00Z',
});
assert.equal(sample1.kind, 'lead');
assert.ok(sample1.lead);
assert.equal(sample1.lead?.customerName, 'Emily Carter');
assert.equal(sample1.lead?.customerPhone, '+15085550142');
assert.equal(sample1.lead?.customerEmail, 'emily.carter@example.com');
assert.equal(sample1.lead?.street, '42 Maple Street');
assert.equal(sample1.lead?.city, 'Plymouth');
assert.equal(sample1.lead?.state, 'MA');
assert.equal(sample1.lead?.zip, '02360');
assert.equal(sample1.lead?.jobNumber, '900000101');
assert.equal(sample1.lead?.leadId, '800000101');
assert.equal(sample1.lead?.leadType, 'Opportunity');
assert.equal(sample1.lead?.comments, 'I need a new gas boiler installed in my single-family home.');
assert.equal(
  sample1.lead?.serviceDescription,
  'Install a Natural Gas or Propane Fired Boiler or Radiator Heating System'
);
assert.match(sample1.lead?.angiUrl || '', /leadId=800000101/);
assert.equal(sample1.lead?.customerPhone.includes('877'), false);
assert.equal((sample1.lead?.address || '').includes('Indianapolis'), false);
assert.equal((sample1.lead?.address || '').includes('947-3639'), false);

const sample2 = parseAngiLeadEmail({
  from: 'Angi <no-reply@angi.com>',
  subject: 'New Customer Match: Gas Furnace - Install - from Angi #900000102',
  html: sampleHtml(2),
});
assert.equal(sample2.kind, 'lead');
assert.equal(sample2.lead?.customerName, 'daniel.brooks@example.com');
assert.equal(sample2.lead?.customerPhone, '+15085550143');
assert.equal(sample2.lead?.customerEmail, 'daniel.brooks@example.com');
assert.equal(sample2.lead?.street, '18 Oak Avenue Apt 2');
assert.equal(sample2.lead?.city, 'Hyannis');
assert.equal(sample2.lead?.zip, '02601');
assert.equal(sample2.lead?.jobNumber, '900000102');
assert.equal(sample2.lead?.leadType, 'Standard');
assert.equal(sample2.lead?.comments, '');
assert.equal(sample2.lead?.leadId, '800000102');

const sample3 = parseAngiLeadEmail({
  from: 'Angi <no-reply@angi.com>',
  subject: 'New Lead',
  html: sampleHtml(3),
});
assert.equal(sample3.kind, 'lead');
assert.equal(sample3.lead?.customerName, 'Michael Reed');
assert.equal(sample3.lead?.customerPhone, '+17745550144');
assert.equal(sample3.lead?.city, 'SANDWICH');
assert.equal(sample3.lead?.zip, '02563');
assert.equal(sample3.lead?.jobNumber, '900000103');
assert.equal(sample3.lead?.leadType, '');
assert.equal(sample3.lead?.comments, '');
assert.equal(sample3.lead?.leadId, '800000103');
assert.equal(
  sample3.lead?.serviceDescription,
  'Install a Central Air Conditioning System'
);

const messageEmail = parseAngiLeadEmail({
  from: 'Angi <no-reply@angi.com>',
  subject: 'New Angi message received',
  html: '<html><body><p>Emily Carter has sent you a message about an Angi project.</p></body></html>',
});
assert.equal(messageEmail.kind, 'ignored');

const receiptEmail = parseAngiLeadEmail({
  from: 'Angi <no-reply@angi.com>',
  subject: 'Receipt for lead #900000101',
  html: '<html><body><p>Thanks for purchasing a lead.</p><p>Lead fee</p></body></html>',
});
assert.equal(receiptEmail.kind, 'ignored');

const opportunityEmail = parseAngiLeadEmail({
  from: 'Angi <newlead@homeadvisor.com>',
  subject: 'New Opportunity: a homeowner requested you',
  html: '<html><body><p>There’s a new Opportunity near you</p><p>Lead #: 900000199</p></body></html>',
});
assert.equal(opportunityEmail.kind, 'ignored');

const marketingEmail = parseAngiLeadEmail({
  from: 'Angi Pro <updates@pros.angi.com>',
  subject: 'Time to ask customers for reviews',
  html: '<html><body><p>You have a new lead!</p></body></html>',
});
assert.equal(marketingEmail.kind, 'ignored');

assert.equal(microsoftScopesIncludeMailRead('User.Read Mail.Send'), false);
assert.equal(microsoftScopesIncludeMailRead('https://graph.microsoft.com/Mail.Read Mail.Send'), true);

const oldToken: MicrosoftTokenRow = {
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresAt: Date.now() + 3600_000,
  userEmail: 'matt@example.com',
  displayName: 'Matt',
  scopes: 'User.Read Mail.Send',
  connectedAt: Date.now(),
  updatedAt: Date.now(),
};
assert.equal(microsoftTokenHasMailRead(oldToken), false);
assert.equal(microsoftRefreshScopes(oldToken).includes('Mail.Read'), false);
assert.equal(microsoftRefreshScopes(oldToken).includes('Mail.Send'), true);

const newToken: MicrosoftTokenRow = { ...oldToken, scopes: 'offline_access User.Read Mail.Send Mail.Read' };
assert.equal(microsoftTokenHasMailRead(newToken), true);
assert.equal(microsoftRefreshScopes(newToken).includes('Mail.Read'), true);

console.log('angiLeadParser.test.ts passed');
