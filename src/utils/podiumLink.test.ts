import assert from 'node:assert/strict';
import {
  parsePodiumLink,
  parsedPodiumLinkHasUid,
  podiumConversationAppUrl,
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

assert.equal(
  podiumConversationAppUrl(CONVERSATION_UID),
  `https://app.podium.com/inbox/redirect-messages/${CONVERSATION_UID}`
);
assert.equal(podiumConversationAppUrl('nope'), '');

console.log('Podium link parsing tests passed.');
