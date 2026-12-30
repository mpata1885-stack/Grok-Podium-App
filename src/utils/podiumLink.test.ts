import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parsePodiumLink,
  parsedPodiumLinkHasUid,
  podiumConversationAppUrl,
  podiumPasteShouldFill,
} from './podiumLink.ts';

const CONVERSATION_UID = '01a0f376-61e5-7646-b631-aaaaaaaaaaaa';
const CONTACT_UID = '01a0f376-61e5-7646-b631-bbbbbbbbbbbb';
const LOCATION_UID = '01a0f376-61e5-7646-b631-fd52943ff46e';

{
  const parsed = parsePodiumLink(`https://app.podium.com/inbox/${CONVERSATION_UID}`);
  assert.equal(parsed.conversationUid, CONVERSATION_UID);
  assert.equal(parsed.kind, 'conversation');
  assert.equal(parsedPodiumLinkHasUid(parsed), true);
}

{
  const parsed = parsePodiumLink(
    `https://app.podium.com/inbox/redirect-messages/${CONVERSATION_UID}`
  );
  assert.equal(parsed.conversationUid, CONVERSATION_UID);
  assert.equal(parsed.kind, 'conversation');
}

{
  const parsed = parsePodiumLink(
    `https://app.podium.com/inbox?locationUid=${LOCATION_UID}&conversationUid=${CONVERSATION_UID}`
  );
  assert.equal(parsed.conversationUid, CONVERSATION_UID);
  assert.equal(parsed.locationUid, LOCATION_UID);
}

{
  const parsed = parsePodiumLink(
    `https://app.podium.com/inbox?locationUid=${LOCATION_UID}&contactUid=${CONTACT_UID}`
  );
  assert.equal(parsed.contactUid, CONTACT_UID);
  assert.equal(parsed.kind, 'contact');
  assert.equal(parsed.locationUid, LOCATION_UID);
}

{
  const parsed = parsePodiumLink(`https://app.podium.com/contacts/${CONTACT_UID}`);
  assert.equal(parsed.contactUid, CONTACT_UID);
  assert.equal(parsed.kind, 'contact');
}

{
  const parsed = parsePodiumLink(`https://app.podium.com/contact/${CONTACT_UID}/`);
  assert.equal(parsed.contactUid, CONTACT_UID);
}

{
  const parsed = parsePodiumLink(
    `https://app.podium.com/hvac?locationUid=${LOCATION_UID}&contactUid=${CONTACT_UID}&viewAllLocations=false`
  );
  assert.equal(parsed.contactUid, CONTACT_UID);
  assert.equal(parsed.kind, 'contact');
}

{
  const parsed = parsePodiumLink(
    `<https://app.podium.com/inbox/${CONVERSATION_UID}?contactUid=${CONTACT_UID}>`
  );
  assert.equal(parsed.conversationUid, CONVERSATION_UID);
  assert.equal(parsed.contactUid, CONTACT_UID);
}

{
  const parsed = parsePodiumLink(`  ${CONVERSATION_UID}  `);
  assert.equal(parsed.rawUid, CONVERSATION_UID);
  assert.equal(parsed.kind, 'unknown');
}

{
  const parsed = parsePodiumLink(`app.podium.com/inbox/${CONVERSATION_UID}`);
  assert.equal(parsed.conversationUid, CONVERSATION_UID);
}

{
  const parsed = parsePodiumLink(
    `https://app.podium.com/conversations/${CONVERSATION_UID}/messages`
  );
  assert.equal(parsed.conversationUid, CONVERSATION_UID);
}

{
  const parsed = parsePodiumLink('https://example.com/inbox/' + CONVERSATION_UID);
  assert.equal(parsedPodiumLinkHasUid(parsed), false);
}

{
  const parsed = parsePodiumLink('not a podium link');
  assert.equal(parsedPodiumLinkHasUid(parsed), false);
}

const OWNER_JOB_LINK =
  'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&viewAllLocations=false&_s=hv_jb_e&_sid=01a2a848-d175-7200-96bc-b1c71468e37c';

{
  const parsed = parsePodiumLink(OWNER_JOB_LINK);
  assert.equal(parsed.isJobLink, true);
  assert.equal(parsed.kind, 'job');
  assert.equal(parsed.jobUid, '01a2a848-d175-7200-96bc-b1c71468e37c');
  assert.equal(parsed.locationUid, '01a0f376-61e5-7646-b631-fd52943ff46e');
  assert.equal(parsed.rawUid, '');
  assert.equal(parsedPodiumLinkHasUid(parsed), true);
  assert.equal(podiumPasteShouldFill(OWNER_JOB_LINK), true);
}

{
  const parsed = parsePodiumLink(
    'https://app.podium.com/jobs/01a2a848-d175-7200-96bc-b1c71468e37c'
  );
  assert.equal(parsed.jobUid, '01a2a848-d175-7200-96bc-b1c71468e37c');
  assert.equal(parsed.kind, 'job');
}

{
  const parsed = parsePodiumLink(
    'https://app.podium.com/hvac/jobs/01a2c81b-0de8-780a-97ee-4eea3a360c14?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&_sid=01a2a848-d175-7200-96bc-b1c71468e37c'
  );
  assert.equal(parsed.jobUid, '01a2c81b-0de8-780a-97ee-4eea3a360c14');
  assert.equal(parsed.kind, 'job');
}

{
  const parsed = parsePodiumLink(
    'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&jobUid=01a2c81b-0de8-780a-97ee-4eea3a360c14&_sid=01a2a848-d175-7200-96bc-b1c71468e37c'
  );
  assert.equal(parsed.jobUid, '01a2c81b-0de8-780a-97ee-4eea3a360c14');
}

{
  const parsed = parsePodiumLink(OWNER_JOB_LINK);
  assert.equal(parsed.jobUid, '01a2a848-d175-7200-96bc-b1c71468e37c');
}

{
  const parsed = parsePodiumLink(
    'https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e'
  );
  assert.equal(parsed.isJobLink, true);
  assert.equal(parsed.jobUid, '');
  assert.equal(podiumPasteShouldFill('https://app.podium.com/hvac/jobs?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e'), true);
}

assert.equal(podiumPasteShouldFill('not a podium link'), false);
assert.equal(podiumPasteShouldFill('https://example.com/jobs/01a2a848-d175-7200-96bc-b1c71468e37c'), false);

assert.equal(
  podiumConversationAppUrl(CONVERSATION_UID),
  `https://app.podium.com/inbox/redirect-messages/${CONVERSATION_UID}`
);
assert.equal(podiumConversationAppUrl('nope'), '');

const modalSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../components/PlumbingLeadModal.tsx'),
  'utf8'
);
assert.equal(modalSource.includes('onPaste={handlePodiumLinkPaste}'), true);
assert.equal(modalSource.includes('void handleFillFromPodium(text)'), true);
assert.equal(modalSource.includes('{fillError && ('), true);

const viewSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../components/PlumbingView.tsx'),
  'utf8'
);
assert.equal(viewSource.includes('onClick={openNewJobFromPodium}'), true);
assert.equal(viewSource.includes('focusPodiumLink={focusPodiumLink}'), true);
assert.equal(viewSource.includes('Add Manually'), false);
assert.equal(viewSource.includes('Import from Podium'), true);

console.log('Podium link parsing tests passed.');
