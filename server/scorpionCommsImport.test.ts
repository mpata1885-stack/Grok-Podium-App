import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  BLOCKED_PODIUM_LOCATION_UID,
  PREFERRED_PODIUM_LOCATION_UID,
} from './podiumLocationGuard.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scorpion-comms-'));
process.env.DATA_DIR = dataDir;
process.env.SCORPION_IMPORT_TOKEN = 'test-import-token';
process.env.PODIUM_CREATE_SCORPION_CONTACTS = 'true';
process.env.SCORPION_COMMS_PODIUM_DELAY_MS = '0';
process.env.PODIUM_API_BASE = 'https://api.podium.com/v4';
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.PODIUM_SCORPION_IMPORT_MESSAGES = 'true';

const { openStore, savePodiumConnection, markConsumedScorpionNoteAttemptsForTests } = await import('./store.ts');
const { registerScorpionCommsRoutes, buildScorpionContactCreateBody, resetScorpionTagCacheForTests, formatScorpionImportedBody } = await import(
  './scorpionCommsImport.ts'
);
const { isPodiumLeadIntakePaused } = await import('./podiumLeadIntake.ts');

openStore();
savePodiumConnection({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60 * 60 * 1000,
  locationUid: PREFERRED_PODIUM_LOCATION_UID,
});

assert.equal(isPodiumLeadIntakePaused(), true);
assert.equal(
  formatScorpionImportedBody('2026-12-30T18:56:00.000Z', 'Need a quote.'),
  "[Via Scorpion: Dec 30 1:56 PM. Customer contacted a different number. Let them know you're from Monomoy Mechanical]\n\nNeed a quote."
);
process.env.SCORPION_HEADER_INCLUDE_TIME = 'false';
assert.equal(
  formatScorpionImportedBody('2026-12-30T18:56:00.000Z', 'Need a quote.'),
  "[Via Scorpion: Customer contacted a different number. Let them know you're from Monomoy Mechanical]\n\nNeed a quote."
);
delete process.env.SCORPION_HEADER_INCLUDE_TIME;

const requested: Array<{ method: string; url: string; body: string }> = [];
const originalFetch = globalThis.fetch;
const existingPhones = new Set(['+15085550100']);
let createCount = 0;
let failNextCreate = false;
let rateLimitNextGet = false;
let failNextTag = false;
let failNextImport = false;
let createReturnsIdentifierOnly = false;
const createdUidByPhone = new Map<string, string>();
const TAG_UID = 'tag-scorpion-1';

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = String(init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? init.body : '';
  requested.push({ method, url, body });
  assert.equal(url.includes(BLOCKED_PODIUM_LOCATION_UID), false);
  assert.equal(body.includes(BLOCKED_PODIUM_LOCATION_UID), false);

  if (url.includes('/v4/locations')) {
    return new Response(JSON.stringify({ data: [{ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (method === 'GET' && url.includes('/v4/contact_tags')) {
    return new Response(
      JSON.stringify({ data: [{ uid: TAG_UID, label: 'Scorpion' }, { uid: 'tag-other', label: 'Other' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (method === 'POST' && url.includes('/tags/')) {
    if (failNextTag) {
      failNextTag = false;
      return new Response(JSON.stringify({ message: 'tag failed' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    assert.equal(url.includes(`/tags/${TAG_UID}`), true);
    return new Response(JSON.stringify({ data: { uid: TAG_UID } }), { status: 202, headers: { 'Content-Type': 'application/json' } });
  }
  if (method === 'GET' && url.includes('/v4/users')) {
    return new Response(
      JSON.stringify({
        data: [
          { uid: 'user-matt', firstName: 'Matthew', lastName: 'Patalano', locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }] },
          { uid: 'user-monica', firstName: 'Monica', lastName: 'Houle', locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }] },
          { uid: 'user-jason', firstName: 'Jason', lastName: 'Houle', locations: [{ uid: PREFERRED_PODIUM_LOCATION_UID }] },
        ],
        metadata: {},
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (url.includes('/assignees')) {
    if (method === 'GET') {
      return new Response(JSON.stringify({ data: { assignees: [{ uid: 'user-existing' }] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const parsed = JSON.parse(body) as { assigneeUids?: string[] };
    assert.equal(parsed.assigneeUids?.includes('user-existing'), true);
    assert.equal(parsed.assigneeUids?.includes('user-matt'), true);
    assert.equal(parsed.assigneeUids?.includes('user-monica'), true);
    return new Response(JSON.stringify({ data: { assigneeUids: parsed.assigneeUids } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (method === 'PUT' && url.includes('/v4/conversations/')) {
    const parsed = JSON.parse(body) as { closed?: boolean };
    assert.equal(parsed.closed, false);
    return new Response(JSON.stringify({ data: { closed: false } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (method === 'GET' && url.includes('/v4/conversations/') && !url.includes('/notes')) {
    const uid = decodeURIComponent(url.split('/v4/conversations/')[1] || '');
    return new Response(
      JSON.stringify({
        data: {
          uid,
          locationUid: PREFERRED_PODIUM_LOCATION_UID,
          channel: { type: 'phone', identifier: '+15085550100' },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (method === 'GET' && url.includes('/v4/conversations?')) {
    return new Response(
      JSON.stringify({
        data: [
          {
            uid: 'conv-mismatch',
            locationUid: PREFERRED_PODIUM_LOCATION_UID,
            channel: { type: 'phone', identifier: '+15085550888' },
          },
        ],
        metadata: {},
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (method === 'GET' && url.includes('/v4/contacts/')) {
    if (rateLimitNextGet) {
      rateLimitNextGet = false;
      return new Response(JSON.stringify({ message: 'rate limited' }), {
        status: 429,
        headers: { 'Retry-After': 'Wed, 21 Oct 2015 07:28:00 GMT' },
      });
    }
    const identifier = decodeURIComponent(url.split('/v4/contacts/')[1] || '');
    if (createdUidByPhone.has(identifier)) {
      const uid = createdUidByPhone.get(identifier);
      return new Response(
        JSON.stringify({ data: { uid, name: 'Created Person', conversations: [{ uid: `conv-${uid}` }] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (existingPhones.has(identifier) || identifier === 'existing@example.com') {
      return new Response(
        JSON.stringify({
          data: {
            uid: 'contact-existing',
            name: 'Existing Person',
            phoneNumbers: ['+15085550100'],
            emails: ['existing@example.com'],
            conversations: [{ uid: 'conv-existing' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (identifier === 'email-only@example.com') {
      return new Response(
        JSON.stringify({
          data: {
            uid: 'contact-email-only',
            name: 'Email Only',
            phoneNumbers: [],
            emails: ['email-only@example.com'],
            conversations: [{ uid: 'conv-email-only' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (identifier === 'mismatch@example.com') {
      return new Response(
        JSON.stringify({
          data: {
            uid: 'contact-mismatch',
            name: 'Ron Example',
            phoneNumbers: ['+15085550888'],
            emails: ['mismatch@example.com'],
            conversations: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ message: 'not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  if (method === 'POST' && url.endsWith('/v4/import/messages')) {
    const parsed = JSON.parse(body) as {
      body?: string;
      channel?: { type?: string; identifier?: string };
      contactName?: string;
      direction?: string;
      locationUid?: string;
      publishedAt?: string;
    };
    assert.equal(parsed.direction, 'inbound');
    assert.equal(parsed.locationUid, PREFERRED_PODIUM_LOCATION_UID);
    assert.ok(parsed.channel?.type === 'phone' || parsed.channel?.type === 'email');
    assert.ok(parsed.channel?.identifier);
    assert.match(String(parsed.publishedAt || ''), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(parsed.contactName ? true : false, true);
    if (failNextImport) {
      failNextImport = false;
      return new Response(JSON.stringify({ message: 'publishedAt is invalid', code: 'bad_request' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    assert.ok(parsed.body);
    assert.match(
      String(parsed.body),
      /^\[Via Scorpion: [A-Z][a-z]{2} \d{1,2} \d{1,2}:\d{2} [AP]M\. Customer contacted a different number\. Let them know you're from Monomoy Mechanical\]\n\n/
    );
    if (parsed.channel?.type === 'email') assert.equal((parsed as { subject?: string }).subject, 'Scorpion lead');
    return new Response(JSON.stringify({ data: { uid: 'imported-message-1' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (method === 'POST' && url.includes('/v4/conversations/') && url.endsWith('/notes')) {
    const parsed = JSON.parse(body) as { body?: string; senderName?: string };
    assert.equal(parsed.senderName, 'Monomoy Mechanical');
    assert.match(String(parsed.body || ''), /^Imported from Scorpion \(/);
    return new Response(JSON.stringify({ data: { uid: 'note-1' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (method === 'POST' && url.endsWith('/v4/contacts')) {
    if (failNextCreate) {
      failNextCreate = false;
      return new Response(JSON.stringify({ message: 'nope' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    createCount += 1;
    const parsed = JSON.parse(body) as { phoneNumber?: string; locations?: string[] };
    assert.deepEqual(parsed.locations, [PREFERRED_PODIUM_LOCATION_UID]);
    const uid = `contact-created-${createCount}`;
    if (parsed.phoneNumber) {
      existingPhones.add(parsed.phoneNumber);
      createdUidByPhone.set(parsed.phoneNumber, uid);
    }
    if (createReturnsIdentifierOnly) {
      return new Response(
        JSON.stringify({
          data: { identifier: parsed.phoneNumber || '' },
          metadata: { url: 'https://api.podium.com/v4/contacts', version: '2021.04.01' },
        }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ data: { uid } }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ error: `unexpected ${method} ${url}` }), { status: 404 });
}) as typeof fetch;

const app = express();
app.use(express.json());
registerScorpionCommsRoutes(app);
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
const baseUrl = `http://127.0.0.1:${address.port}`;

async function postImport(body: unknown, token = 'test-import-token') {
  const response = await originalFetch(`${baseUrl}/api/scorpion-comms/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Import-Token': token },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as { results?: Array<Record<string, unknown>>; error?: string } };
}

const missing = await postImport({ items: [] }, '');
assert.equal(missing.status, 401);
const wrong = await postImport({ items: [] }, 'wrong');
assert.equal(wrong.status, 401);

const before = await postImport({
  items: [
    {
      scorpionId: 'old-1',
      type: 'form',
      receivedAt: '2026-12-29T20:00:00.000Z',
      name: 'Old Call',
      phone: '5085550199',
    },
  ],
});
assert.equal(before.json.results?.[0]?.status, 'skipped');
assert.equal(requested.some((row) => row.url.includes('/contacts/')), false);

const dec30 = await postImport({
  items: [
    {
      scorpionId: 'dec30-1',
      type: 'form',
      receivedAt: '2026-12-30T15:00:00.000Z',
      name: 'Dec 30 Call',
      phone: '5085550122',
    },
  ],
});
assert.equal(dec30.json.results?.[0]?.status, 'created');

const created = await postImport({
  items: [
    {
      scorpionId: 'comm-1',
      type: 'form',
      receivedAt: '2026-12-31T15:00:00.000Z',
      name: 'Pat Customer',
      phone: '5085550144',
      email: 'pat@example.com',
      address: '12 Main Street, Hyannis, MA',
      summary: 'Boiler estimate',
      message: 'Need a boiler quote.',
      messages: [
        {
          messageId: 'comm-1-msg-1',
          receivedAt: '2026-12-31T15:00:00.000Z',
          body: 'Need a boiler quote.',
          channel: 'form',
        },
        {
          messageId: 'comm-1-auto',
          receivedAt: '2026-12-31T15:01:00.000Z',
          body: 'Thanks, we will follow up.',
          channel: 'form',
          automated: true,
        },
      ],
    },
  ],
});
assert.equal(created.json.results?.[0]?.status, 'created');
assert.equal(created.json.results?.[0]?.podiumContactUid, createdUidByPhone.get('+15085550144'));
assert.equal(created.json.results?.[0]?.noteStatus, 'added');
assert.equal(created.json.results?.[0]?.importStatus, 'imported');
assert.equal(created.json.results?.[0]?.assignStatus, 'assigned');
assert.equal(created.json.results?.[0]?.openStatus, 'opened');
assert.equal(
  (created.json.results?.[0]?.messages as Array<{ messageId: string; status: string }> | undefined)?.some(
    (row) => row.messageId === 'comm-1-msg-1' && row.status === 'imported'
  ),
  true
);
assert.equal(
  requested.some(
    (row) =>
      row.method === 'POST' &&
      row.url.endsWith('/v4/import/messages') &&
      row.body.includes("[Via Scorpion: Dec 31 10:00 AM. Customer contacted a different number. Let them know you're from Monomoy Mechanical]") &&
      row.body.includes('Need a boiler quote.')
  ),
  true
);
assert.equal(
  requested.some((row) => row.method === 'POST' && row.url.endsWith('/v4/import/messages') && row.body.includes('Thanks, we will follow up.')),
  false
);
const createCall = requested.find(
  (row) => row.method === 'POST' && row.url.endsWith('/v4/contacts') && row.body.includes('+15085550144')
);
assert.ok(createCall);
assert.deepEqual(JSON.parse(createCall!.body), {
  name: 'Pat Customer',
  locations: [PREFERRED_PODIUM_LOCATION_UID],
  phoneNumber: '+15085550144',
  email: 'pat@example.com',
  address: { addressLine1: '12 Main Street, Hyannis, MA' },
  tags: [TAG_UID],
});
assert.equal(requested.some((row) => row.method === 'GET' && row.url.includes('/v4/contact_tags')), true);
assert.equal(
  requested.some((row) => row.method === 'POST' && row.url.includes('/v4/contacts/') && row.url.includes(`/tags/${TAG_UID}`)),
  true
);

const again = await postImport({
  items: [
    {
      scorpionId: 'comm-1',
      type: 'form',
      receivedAt: '2026-12-31T15:00:00.000Z',
      name: 'Pat Customer',
      phone: '5085550144',
    },
  ],
});
assert.equal(again.json.results?.[0]?.status, 'created');
assert.equal(again.json.results?.[0]?.noteStatus, 'already');
assert.equal(createCount, 2);

const existing = await postImport({
  items: [
    {
      scorpionId: 'comm-existing',
      type: 'text',
      receivedAt: '2026-12-31T16:00:00.000Z',
      name: 'Existing Person',
      phone: '5085550100',
      message: 'Called about a furnace.',
    },
  ],
});
assert.equal(existing.json.results?.[0]?.status, 'existing');
assert.equal(existing.json.results?.[0]?.podiumContactUid, 'contact-existing');
assert.equal(existing.json.results?.[0]?.noteStatus, 'skipped');
assert.equal(existing.json.results?.[0]?.noteReason, 'existing contact');
assert.equal(existing.json.results?.[0]?.importStatus, 'imported');
assert.equal(
  requested.some(
    (row) =>
      row.method === 'POST' &&
      row.url.endsWith('/v4/import/messages') &&
      row.body.includes('Called about a furnace.') &&
      row.body.includes('+15085550100')
  ),
  true
);
assert.equal(
  requested.some((row) => row.method === 'POST' && row.url.includes('/v4/conversations/conv-existing/notes')),
  false
);
assert.equal(
  requested.some((row) => row.method === 'POST' && row.url.includes('/contacts/') && row.url.includes('5085550100') && row.url.includes('/tags/')),
  false
);
assert.equal(
  requested.filter((row) => row.method === 'POST' && row.url.endsWith('/v4/contacts')).length,
  2
);
assert.equal(
  requested.some((row) => row.method !== 'GET' && row.method !== 'POST' && row.url.includes('/v4/contacts')),
  false
);

const batch = await postImport({
  items: [
    {
      scorpionId: 'batch-1',
      type: 'chat',
      receivedAt: '2026-12-31T17:00:00.000Z',
      name: 'Batch One',
      phone: '5085550166',
    },
    {
      scorpionId: 'batch-2',
      type: 'form',
      receivedAt: '2026-12-31T17:05:00.000Z',
      name: 'Batch Two',
      phone: '5085550166',
    },
  ],
});
assert.equal(batch.json.results?.[0]?.status, 'created');
assert.equal(batch.json.results?.[1]?.status, 'duplicate');
assert.equal(createCount, 3);

const skipped = await postImport({
  items: [
    {
      scorpionId: 'no-contact',
      type: 'form',
      receivedAt: '2026-12-31T18:00:00.000Z',
      name: 'No Phone',
    },
  ],
});
assert.equal(skipped.json.results?.[0]?.status, 'skipped');

const postsBeforeDryRun = requested.filter((row) => row.method === 'POST').length;
const dry = await postImport({
  dryRun: true,
  items: [
    {
      scorpionId: 'dry-1',
      type: 'lsa',
      receivedAt: '2026-12-31T18:30:00.000Z',
      name: 'Dry Run',
      phone: '5085550177',
    },
  ],
});
assert.equal(dry.json.results?.[0]?.status, 'created');
assert.equal(dry.json.results?.[0]?.reason, 'dry_run');
assert.equal(requested.filter((row) => row.method === 'POST').length, postsBeforeDryRun);

failNextCreate = true;
const failed = await postImport({
  items: [
    {
      scorpionId: 'retry-1',
      type: 'appointment',
      receivedAt: '2026-12-31T19:00:00.000Z',
      name: 'Retry Person',
      email: 'retry@example.com',
    },
  ],
});
assert.equal(failed.json.results?.[0]?.status, 'error');
const retried = await postImport({
  items: [
    {
      scorpionId: 'retry-1',
      type: 'appointment',
      receivedAt: '2026-12-31T19:00:00.000Z',
      name: 'Retry Person',
      email: 'retry@example.com',
    },
  ],
});
assert.equal(retried.json.results?.[0]?.status, 'created');

rateLimitNextGet = true;
const limited = await postImport({
  items: [
    {
      scorpionId: 'rate-1',
      type: 'thumbtack',
      receivedAt: '2026-12-31T19:30:00.000Z',
      name: 'Rate Person',
      phone: '5085550188',
    },
  ],
});
assert.equal(limited.json.results?.[0]?.status, 'created');

process.env.PODIUM_CREATE_SCORPION_CONTACTS = 'false';
const disabled = await postImport({
  items: [
    {
      scorpionId: 'off-1',
      type: 'email',
      receivedAt: '2026-12-31T20:00:00.000Z',
      name: 'Disabled',
      email: 'disabled@example.com',
    },
  ],
});
assert.equal(disabled.json.results?.[0]?.status, 'skipped');
assert.equal(disabled.json.results?.[0]?.reason, 'create_disabled');

process.env.PODIUM_CREATE_SCORPION_CONTACTS = 'true';
failNextTag = true;
const tagFailed = await postImport({
  items: [
    {
      scorpionId: 'tag-retry-1',
      type: 'form',
      receivedAt: '2026-12-31T20:30:00.000Z',
      name: 'Tag Retry',
      phone: '5085550191',
    },
  ],
});
assert.equal(tagFailed.json.results?.[0]?.status, 'created');
assert.ok(tagFailed.json.results?.[0]?.tagError);
const createsBeforeTagRetry = createCount;
const tagPostsBeforeRetry = requested.filter((row) => row.method === 'POST' && row.url.includes('/tags/')).length;
const tagRetried = await postImport({
  items: [
    {
      scorpionId: 'tag-retry-1',
      type: 'form',
      receivedAt: '2026-12-31T20:30:00.000Z',
      name: 'Tag Retry',
      phone: '5085550191',
    },
  ],
});
assert.equal(tagRetried.json.results?.[0]?.status, 'created');
assert.ok(tagRetried.json.results?.[0]?.tagError);
assert.equal(createCount, createsBeforeTagRetry);
assert.equal(requested.filter((row) => row.method === 'POST' && row.url.includes('/tags/')).length, tagPostsBeforeRetry);

resetScorpionTagCacheForTests();
process.env.PODIUM_SCORPION_TAG_UID = 'tag-override';
assert.equal(process.env.PODIUM_SCORPION_TAG_UID, 'tag-override');
delete process.env.PODIUM_SCORPION_TAG_UID;

assert.deepEqual(
  buildScorpionContactCreateBody({
    scorpionId: 'x',
    type: 'form',
    receivedAt: '2026-12-31T15:00:00.000Z',
    name: 'Pat Customer',
    phone: '+15085550144',
    email: 'pat@example.com',
    address: '12 Main Street',
    summary: '',
    message: '',
    messages: [],
    explicitMessages: false,
  }, TAG_UID).tags,
  [TAG_UID]
);

createReturnsIdentifierOnly = true;
const noUid = await postImport({
  items: [
    {
      scorpionId: 'nouid-1',
      type: 'form',
      receivedAt: '2026-12-31T21:00:00.000Z',
      name: 'No Uid',
      phone: '5085550133',
    },
  ],
});
assert.equal(noUid.json.results?.[0]?.status, 'created');
assert.equal(noUid.json.results?.[0]?.podiumContactUid, createdUidByPhone.get('+15085550133'));
assert.equal(
  requested.some(
    (row) => row.method === 'POST' && row.url.includes('/v4/contacts/') && row.url.includes('5085550133') && row.url.includes(`/tags/${TAG_UID}`)
  ),
  true
);

openStore()
  .prepare(
    `INSERT INTO scorpion_comms (
      scorpion_id, type, received_at, name, phone, email, address, summary, status, podium_contact_uid, error, tag_error, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  .run(
    'stuck-1',
    'call',
    '2026-12-31T18:38:00.000Z',
    'Stuck Person',
    '+15083613487',
    '',
    '',
    '',
    'error',
    '',
    'Podium contact create did not return a uid.',
    '',
    Date.now()
  );
existingPhones.add('+15083613487');
createdUidByPhone.set('+15083613487', '01a2cd65-2825-recovered');
const createsBeforeRecovery = createCount;
const recovered = await postImport({
  items: [
    {
      scorpionId: 'stuck-1',
      type: 'form',
      receivedAt: '2026-12-31T18:38:00.000Z',
      name: 'Stuck Person',
      phone: '5083613487',
    },
  ],
});
assert.equal(recovered.json.results?.[0]?.status, 'created');
assert.equal(recovered.json.results?.[0]?.podiumContactUid, '01a2cd65-2825-recovered');
assert.equal(createCount, createsBeforeRecovery);
assert.equal(
  requested.some(
    (row) => row.method === 'POST' && row.url.includes('/v4/contacts/') && row.url.includes('5083613487') && row.url.includes(`/tags/${TAG_UID}`)
  ),
  true
);

openStore()
  .prepare(
    `INSERT INTO scorpion_comms (
      scorpion_id, type, received_at, name, phone, email, address, summary, status, podium_contact_uid, error, tag_error, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  .run(
    'deleted-error-1',
    'call',
    '2026-12-31T18:38:00.000Z',
    'Deleted Contact',
    '+15085550999',
    '',
    '',
    '',
    'error',
    '',
    'Podium contact create did not return a uid.',
    '',
    Date.now()
  );
const unrelated = await postImport({
  items: [
    {
      scorpionId: 'unrelated-1',
      type: 'form',
      receivedAt: '2026-12-31T22:00:00.000Z',
      name: 'Unrelated',
      phone: '5085550140',
    },
  ],
});
assert.equal(unrelated.json.results?.[0]?.status, 'created');
const leftover = openStore()
  .prepare('SELECT status, error FROM scorpion_comms WHERE scorpion_id = ?')
  .get('deleted-error-1') as { status: string; error: string };
assert.equal(leftover.status, 'error');
assert.equal(leftover.error, 'Podium contact create did not return a uid.');

const notesBeforeBackfill = requested.filter((row) => row.method === 'POST' && row.url.includes('/notes')).length;
const createsBeforeBackfill = createCount;
const backfill = await postImport({
  items: [
    {
      scorpionId: 'comm-1',
      type: 'form',
      receivedAt: '2026-12-31T15:00:00.000Z',
      name: 'Pat Customer',
      phone: '5085550144',
      message: 'Need a boiler quote this week.',
      summary: 'form lead',
    },
  ],
});
assert.equal(backfill.json.results?.[0]?.status, 'created');
assert.equal(backfill.json.results?.[0]?.noteStatus, 'already');
assert.equal(createCount, createsBeforeBackfill);
const storedMessage = openStore()
  .prepare('SELECT message, note_added_at FROM scorpion_comms WHERE scorpion_id = ?')
  .get('comm-1') as { message: string; note_added_at: string };
assert.equal(storedMessage.message, 'Need a boiler quote this week.');
assert.ok(storedMessage.note_added_at);
assert.equal(
  requested.filter((row) => row.method === 'POST' && row.url.includes('/notes')).length,
  notesBeforeBackfill
);

const mismatch = await postImport({
  items: [
    {
      scorpionId: 'comm-mismatch',
      type: 'thumbtack',
      receivedAt: '2026-12-31T17:00:00.000Z',
      name: 'Ron Example',
      phone: '2136864655',
      email: 'mismatch@example.com',
      message: 'Need a furnace tune-up.',
    },
  ],
});
assert.equal(mismatch.json.results?.[0]?.status, 'existing');
assert.equal(mismatch.json.results?.[0]?.podiumContactUid, 'contact-mismatch');
assert.equal(mismatch.json.results?.[0]?.noteStatus, 'skipped');
assert.equal(mismatch.json.results?.[0]?.noteReason, 'existing contact');
assert.equal(mismatch.json.results?.[0]?.importStatus, 'imported');
assert.equal(
  requested.some(
    (row) =>
      row.method === 'POST' &&
      row.url.endsWith('/v4/import/messages') &&
      row.body.includes('Need a furnace tune-up.') &&
      row.body.includes("[Via Scorpion: Dec 31 12:00 PM. Customer contacted a different number. Let them know you're from Monomoy Mechanical]") &&
      row.body.includes('+15085550888') &&
      row.body.includes('Ron Example')
  ),
  true
);
assert.equal(
  requested.some((row) => row.method === 'POST' && row.url.includes('/v4/conversations/conv-mismatch/notes')),
  false
);
assert.equal(
  requested.some((row) => row.method !== 'GET' && row.url.includes('/v4/contacts/') && row.url.includes('mismatch')),
  false
);

const emailOnly = await postImport({
  items: [
    {
      scorpionId: 'comm-email',
      type: 'email',
      receivedAt: '2026-12-31T17:30:00.000Z',
      name: 'Email Only',
      email: 'email-only@example.com',
      message: 'Please email me the estimate.',
    },
  ],
});
assert.equal(emailOnly.json.results?.[0]?.status, 'existing');
assert.equal(emailOnly.json.results?.[0]?.importStatus, 'imported');
assert.equal(
  requested.some(
    (row) =>
      row.method === 'POST' &&
      row.url.endsWith('/v4/import/messages') &&
      row.body.includes('"type":"email"') &&
      row.body.includes('"subject":"Scorpion lead"') &&
      row.body.includes("[Via Scorpion: Dec 31 12:30 PM. Customer contacted a different number. Let them know you're from Monomoy Mechanical]")
  ),
  true
);

const callItem = await postImport({
  items: [
    {
      scorpionId: 'call-hidden',
      type: 'call',
      receivedAt: '2026-12-31T18:00:00.000Z',
      name: 'Call Person',
      phone: '5085550191',
      summary: 'Called about heat',
    },
  ],
});
assert.equal(callItem.json.results?.[0]?.status, 'skipped');
assert.equal(callItem.json.results?.[0]?.reason, 'call_excluded');
assert.equal(
  openStore().prepare('SELECT scorpion_id FROM scorpion_comms WHERE scorpion_id = ?').get('call-hidden'),
  undefined
);

openStore()
  .prepare(
    `INSERT INTO scorpion_comms (
      scorpion_id, type, received_at, name, phone, email, address, summary, status, podium_contact_uid, error, updated_at
    ) VALUES (?, 'call', ?, ?, ?, '', '', '', 'existing', 'contact-call', '', ?)`
  )
  .run('stored-call', '2026-12-31T12:00:00.000Z', 'Stored Call', '+15085550191', Date.now());

openStore()
  .prepare(
    `INSERT INTO scorpion_comms (
      scorpion_id, type, received_at, name, phone, email, address, summary, status, podium_contact_uid, error, note_error, updated_at
    ) VALUES (?, 'form', ?, 'Ian Silva', '+17743686812', '', '', '', 'created', 'contact-ian', '', 'No Podium conversation exists yet for an internal note.', ?)`
  )
  .run('msg-form-2026-12-30T13:56:00-05:00-7743686812', '2026-12-30T13:56:00-05:00', Date.now());
markConsumedScorpionNoteAttemptsForTests();
const ian = openStore()
  .prepare('SELECT note_attempted_at, note_error FROM scorpion_comms WHERE scorpion_id = ?')
  .get('msg-form-2026-12-30T13:56:00-05:00-7743686812') as { note_attempted_at: string; note_error: string };
assert.ok(ian.note_attempted_at);
assert.equal(ian.note_error, 'No Podium conversation exists yet for an internal note.');
const notesBeforeIanRetry = requested.filter((row) => row.method === 'POST' && row.url.includes('/notes')).length;
const ianRetry = await postImport({
  items: [
    {
      scorpionId: 'msg-form-2026-12-30T13:56:00-05:00-7743686812',
      type: 'form',
      receivedAt: '2026-12-30T13:56:00-05:00',
      name: 'Ian Silva',
      phone: '7743686812',
      message: 'Retry should not post a note.',
    },
  ],
});
assert.equal(ianRetry.json.results?.[0]?.noteStatus, 'skipped');
assert.equal(ianRetry.json.results?.[0]?.importReason, 'held_for_explicit_backfill');
assert.equal(requested.filter((row) => row.method === 'POST' && row.url.includes('/notes')).length, notesBeforeIanRetry);

const ianBackfill = await postImport({
  backfillCreated: true,
  items: [
    {
      scorpionId: 'msg-form-2026-12-30T13:56:00-05:00-7743686812',
      type: 'form',
      receivedAt: '2026-12-30T13:56:00-05:00',
      name: 'Ian Silva',
      phone: '7743686812',
      messages: [
        {
          messageId: 'ian-msg-1',
          receivedAt: '2026-12-30T13:56:00-05:00',
          body: 'Looking for a plumbing job.',
        },
        {
          messageId: 'ian-old',
          receivedAt: '2026-12-29T13:56:00-05:00',
          body: 'Too old to import.',
        },
      ],
    },
  ],
});
assert.equal(
  (ianBackfill.json.results?.[0]?.messages as Array<{ messageId: string; status: string; reason?: string }>).find((row) => row.messageId === 'ian-msg-1')?.status,
  'imported'
);
assert.equal(
  (ianBackfill.json.results?.[0]?.messages as Array<{ messageId: string; status: string; reason?: string }>).find((row) => row.messageId === 'ian-old')?.reason,
  'before_cutoff'
);

const importsBeforeRepeat = requested.filter((row) => row.method === 'POST' && row.url.endsWith('/v4/import/messages')).length;
const repeatMessage = await postImport({
  items: [
    {
      scorpionId: 'comm-1',
      type: 'form',
      receivedAt: '2026-12-31T15:00:00.000Z',
      name: 'Pat Customer',
      phone: '5085550144',
      messages: [
        {
          messageId: 'comm-1-msg-1',
          receivedAt: '2026-12-31T15:00:00.000Z',
          body: 'Need a boiler quote.',
        },
        {
          messageId: 'comm-1-msg-2',
          receivedAt: '2026-12-31T16:00:00.000Z',
          body: 'Following up on the boiler.',
        },
      ],
    },
  ],
});
assert.equal(repeatMessage.json.results?.[0]?.status, 'created');
assert.equal(
  (repeatMessage.json.results?.[0]?.messages as Array<{ messageId: string; status: string }>).find((row) => row.messageId === 'comm-1-msg-1')?.status,
  'already'
);
assert.equal(
  (repeatMessage.json.results?.[0]?.messages as Array<{ messageId: string; status: string }>).find((row) => row.messageId === 'comm-1-msg-2')?.status,
  'imported'
);
assert.equal(
  requested.filter((row) => row.method === 'POST' && row.url.endsWith('/v4/import/messages')).length,
  importsBeforeRepeat + 1
);

existingPhones.add('+19780000000');
process.env.SCORPION_IMPORT_TEST_PHONE = '+19780000000';
failNextImport = true;
const failedImport = await postImport({
  items: [
    {
      scorpionId: 'test-retry-1',
      type: 'text',
      receivedAt: '2026-12-31T15:30:00-05:00',
      name: 'Contact Contact',
      phone: '9780000000',
      message: 'TEST - Scorpion import test from the app. Please ignore.',
      messages: [
        {
          messageId: 'test-retry-m1',
          receivedAt: '2026-12-31T15:30:00-05:00',
          body: 'TEST - Scorpion import test from the app. Please ignore.',
          channel: 'text',
        },
      ],
    },
  ],
});
assert.equal(failedImport.json.results?.[0]?.importStatus, 'error');
assert.match(String((failedImport.json.results?.[0]?.messages as Array<{ reason?: string }>)?.[0]?.reason || ''), /publishedAt is invalid/);
const retriedImport = await postImport({
  items: [
    {
      scorpionId: 'test-retry-1',
      type: 'text',
      receivedAt: '2026-12-31T15:30:00-05:00',
      name: 'Contact Contact',
      phone: '9780000000',
    },
  ],
});
assert.equal(
  (retriedImport.json.results?.[0]?.messages as Array<{ messageId: string; status: string }>).find((row) => row.messageId === 'test-retry-m1')?.status,
  'imported'
);
delete process.env.SCORPION_IMPORT_TEST_PHONE;

const importsBeforeAssignOnly = requested.filter((row) => row.method === 'POST' && row.url.endsWith('/v4/import/messages')).length;
const assignOnly = await postImport({
  assignOnly: true,
  scorpionIds: ['comm-1'],
});
assert.equal(assignOnly.json.results?.[0]?.assignStatus, 'assigned');
assert.equal(assignOnly.json.results?.[0]?.openStatus, 'opened');
assert.equal(
  requested.filter((row) => row.method === 'POST' && row.url.endsWith('/v4/import/messages')).length,
  importsBeforeAssignOnly
);

const listed = await originalFetch(`${baseUrl}/api/scorpion-comms`);
assert.equal(listed.status, 200);
const listedJson = (await listed.json()) as {
  items?: Array<{ scorpionId: string; message: string; type: string; messages?: Array<{ messageId: string }> }>;
};
assert.equal(listedJson.items?.some((row) => row.scorpionId === 'comm-1' && row.message === 'Need a boiler quote this week.'), true);
assert.equal(
  listedJson.items?.some((row) => row.scorpionId === 'comm-1' && row.messages?.some((message) => message.messageId === 'comm-1-msg-2')),
  true
);
assert.equal(listedJson.items?.some((row) => row.type === 'call' || row.scorpionId === 'stored-call'), false);
assert.equal(
  (openStore().prepare('SELECT status FROM scorpion_comms WHERE scorpion_id = ?').get('stored-call') as { status: string }).status,
  'existing'
);

server.close();
console.log('scorpionCommsImport tests passed');
