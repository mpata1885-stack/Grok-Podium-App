import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { decodeProofpointUrl } from './angiLeadParser.ts';
import {
  buildScorpionDedupeKey,
  parseScorpionLeadEmail,
  scorpionLeadLooksLikeAngiRelay,
} from './scorpionLeadParser.ts';

const fixturesDir = path.resolve(process.cwd(), 'server/fixtures');

function sampleHtml(n: number): string {
  return fs.readFileSync(path.join(fixturesDir, `scorpion-lead-sample-${n}.html`), 'utf8');
}

function stripForwardHeader(html: string): string {
  return html.replace(/<hr>[\s\S]*?Subject:<\/b>[\s\S]*?<\/font><\/div>/i, '');
}

const proofpoint =
  'https://urldefense.proofpoint.com/v2/url?u=https-3A__app.scorpion.co_communications_customers_messages-3FaccountId-3D11111111-2D1111-2D4111-2D8111-2D111111111111-26commId-3D22222222-2D2222-2D4222-2D8222-2D222222222222&amp;d=DwMCAg&amp;c=FAKE';
assert.equal(
  decodeProofpointUrl(proofpoint),
  'https://app.scorpion.co/communications/customers/messages?accountId=11111111-1111-4111-8111-111111111111&commId=22222222-2222-4222-8222-222222222222'
);

const sample1Forward = parseScorpionLeadEmail({
  from: 'Christopher Liberty <cliberty@monomoymechanical.com>',
  subject: 'Fw: New Contact Form Submitted on monomoymechanical.com',
  html: sampleHtml(1),
  receivedAt: '2026-10-29T15:00:00Z',
});
assert.equal(sample1Forward.kind, 'lead');
assert.equal(sample1Forward.lead?.customerName, 'Jane Sample');
assert.equal(sample1Forward.lead?.customerPhone, '+15085550142');
assert.equal(sample1Forward.lead?.customerEmail, 'jane.sample@example.com');
assert.equal(sample1Forward.lead?.street, '12 Example Lane');
assert.equal(sample1Forward.lead?.city, 'Harwich');
assert.equal(sample1Forward.lead?.state, 'MA');
assert.equal(sample1Forward.lead?.zip, '02645');
assert.match(sample1Forward.lead?.comments || '', /gas water heater/);
assert.equal(sample1Forward.lead?.scorpionSubType, 'Contact Form');
assert.equal(sample1Forward.lead?.campaign, 'Branding - HVAC 2.0 (218263)');
assert.equal(sample1Forward.lead?.formPage, 'contact-us/');
assert.equal(
  sample1Forward.lead?.formId,
  'a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4'
);
assert.equal(sample1Forward.lead?.dedupeKey.startsWith('scorpion:form:'), true);
assert.equal(sample1Forward.lead?.forwarded, true);
assert.equal(sample1Forward.lead?.originalSentAt, '2026-10-27T16:58:00.000Z');
assert.equal((sample1Forward.lead?.address || '').includes('Valencia'), false);
assert.equal((sample1Forward.lead?.address || '').includes('Boston'), false);

const sample1Direct = parseScorpionLeadEmail({
  from: 'Scorpion Elite Marketing Team <e@scorpioncontact.com>',
  subject: 'New Contact Form Submitted on monomoymechanical.com',
  html: stripForwardHeader(sampleHtml(1)),
  receivedAt: '2026-10-27T16:58:00Z',
});
assert.equal(sample1Direct.kind, 'lead');
assert.equal(sample1Direct.lead?.customerName, 'Jane Sample');
assert.equal(sample1Direct.lead?.dedupeKey, sample1Forward.lead?.dedupeKey);
assert.equal(sample1Direct.lead?.forwarded, false);

const sample2Forward = parseScorpionLeadEmail({
  from: 'Christopher Liberty <cliberty@monomoymechanical.com>',
  subject: 'Fw: New Appointment Request from Daniel Example',
  html: sampleHtml(2),
  receivedAt: '2026-10-22T12:00:00Z',
});
assert.equal(sample2Forward.kind, 'lead');
assert.equal(sample2Forward.lead?.customerName, 'Daniel Example');
assert.equal(sample2Forward.lead?.customerPhone, '+17745550136');
assert.equal(sample2Forward.lead?.customerEmail, 'daniel.example@example.com');
assert.equal(sample2Forward.lead?.street, '28 Sample Street');
assert.equal(sample2Forward.lead?.city, 'Eastham');
assert.equal(sample2Forward.lead?.zip, '02642');
assert.equal(sample2Forward.lead?.serviceDescription, 'Boiler Services');
assert.equal(sample2Forward.lead?.requestedAppointment, 'Oct 21, 2026 9:00am EDT');
assert.equal(sample2Forward.lead?.scorpionSubType, 'Appointment Request');
assert.equal(sample2Forward.lead?.commId, '22222222-2222-4222-8222-222222222222');
assert.equal(sample2Forward.lead?.dedupeKey, 'scorpion:comm:22222222-2222-4222-8222-222222222222');
assert.match(sample2Forward.lead?.scorpionUrl || '', /commId=22222222-2222-4222-8222-222222222222/);
assert.equal(sample2Forward.lead?.originalSentAt, '2026-10-21T00:14:00.000Z');
assert.equal(sample2Forward.lead?.referringSite, 'Google');

const sample2Direct = parseScorpionLeadEmail({
  from: 'Scorpion <noreply@notifications.scorpion.co>',
  subject: 'New Appointment Request from Daniel Example',
  html: stripForwardHeader(sampleHtml(2)),
  receivedAt: '2026-10-21T00:15:00Z',
});
assert.equal(sample2Direct.kind, 'lead');
assert.equal(sample2Direct.lead?.commId, sample2Forward.lead?.commId);
assert.equal(sample2Direct.lead?.dedupeKey, sample2Forward.lead?.dedupeKey);

const sample3Forward = parseScorpionLeadEmail({
  from: 'Monomoy Mechanical <info@monomoymechanical.com>',
  subject: 'Fw: New AI Chat Opportunity from Morgan Testwell',
  html: sampleHtml(3),
  receivedAt: '2026-12-18T14:00:00Z',
});
assert.equal(sample3Forward.kind, 'lead');
assert.equal(sample3Forward.lead?.customerName, 'Morgan Testwell');
assert.equal(sample3Forward.lead?.customerPhone, '+16175550187');
assert.equal(sample3Forward.lead?.customerEmail, '');
assert.equal(sample3Forward.lead?.address, '');
assert.equal(sample3Forward.lead?.scorpionSubType, 'AI Chat');
assert.equal(sample3Forward.lead?.campaign, 'HVAC | Cape Cod | Reserve');
assert.match(sample3Forward.lead?.comments || '', /furnace stopped working/);
assert.equal((sample3Forward.lead?.comments || '').includes('##END##'), false);
assert.equal(sample3Forward.lead?.commId, '44444444-4444-4444-8444-444444444444');
assert.equal(sample3Forward.lead?.originalSentAt, '2026-12-17T15:05:00.000Z');

const sample3Direct = parseScorpionLeadEmail({
  from: 'Scorpion <noreply@notifications.scorpion.co>',
  subject: 'New AI Chat Opportunity from Morgan Testwell',
  html: stripForwardHeader(sampleHtml(3)),
});
assert.equal(sample3Direct.kind, 'lead');
assert.equal(sample3Direct.lead?.dedupeKey, sample3Forward.lead?.dedupeKey);

const signIn = parseScorpionLeadEmail({
  from: 'Scorpion App <confirm@scorpion.co>',
  subject: 'Confirm your identity',
  html: '<html><body><p>Your verification code is 123456</p></body></html>',
});
assert.equal(signIn.kind, 'ignored');

const invite = parseScorpionLeadEmail({
  from: 'Scorpion <welcome@scorpion.co>',
  subject: 'Welcome to Scorpion',
  html: '<html><body><p>You have been invited</p></body></html>',
});
assert.equal(invite.kind, 'ignored');

const reply = parseScorpionLeadEmail({
  from: 'Christopher Liberty <cliberty@monomoymechanical.com>',
  subject: 'Re: New Appointment Request from Daniel Example',
  html: sampleHtml(2),
});
assert.equal(reply.kind, 'ignored');
assert.equal(reply.reason, 'reply_quotes_lead');

const contractor = parseScorpionLeadEmail({
  from: 'Contractor Commerce <no-reply@contractorcommerce.com>',
  subject: 'New Appointment Request',
  html: '<html><body><p>You have a new Appointment Request</p></body></html>',
});
assert.equal(contractor.kind, 'ignored');

const staffSummary = parseScorpionLeadEmail({
  from: 'Christopher Liberty <cliberty@monomoymechanical.com>',
  subject: 'New Scorpion leads this morning - please confirm you have seen these',
  html: '<html><body><p>Jane Sample 508-555-0142 contact form</p></body></html>',
});
assert.equal(staffSummary.kind, 'ignored');

const fallbackKey = buildScorpionDedupeKey({
  commId: '',
  formId: '',
  template: 'B',
  leadType: 'Text',
  originalSentAt: '2026-10-21T00:14:00.000Z',
  customerName: 'Daniel Example',
  customerPhone: '+17745550136',
  customerEmail: 'daniel.example@example.com',
  comments: 'Need service',
});
assert.equal(fallbackKey.startsWith('scorpion:hash:'), true);
assert.equal(
  fallbackKey,
  buildScorpionDedupeKey({
    commId: '',
    formId: '',
    template: 'B',
    leadType: 'Text',
    originalSentAt: '2026-10-21T00:14:00.000Z',
    customerName: 'Daniel Example',
    customerPhone: '(774) 555-0136',
    customerEmail: 'Daniel.Example@example.com',
    comments: 'Need service',
  })
);

const angiRelay = parseScorpionLeadEmail({
  from: 'Scorpion <noreply@notifications.scorpion.co>',
  subject: 'New Angi Contact Form from Emily Carter',
  html: fs.readFileSync(path.join(fixturesDir, 'scorpion-angi-relay.html'), 'utf8'),
  receivedAt: '2026-12-28T15:04:00Z',
});
assert.equal(angiRelay.kind, 'lead');
assert.equal(angiRelay.lead?.scorpionSubType, 'Angi');
assert.equal(scorpionLeadLooksLikeAngiRelay(angiRelay.lead!), true);
assert.equal(angiRelay.lead?.leadOid, '900000101');

console.log('scorpionLeadParser.test.ts passed');
