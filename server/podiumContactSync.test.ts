import assert from 'node:assert/strict';
import {
  PODIUM_CONTACT_LIST_PATH,
  PODIUM_CONTACT_SYNC_LIMIT,
  PODIUM_CONTACT_SYNC_MAX_PAGES,
  PODIUM_CONVERSATION_SYNC_MAX_PAGES,
  collectPagedItems,
  formatPodiumContactSyncSummary,
  podiumContactSyncKey,
  podiumConversationMessagesPath,
  localLeadRecencyMs,
  mergePodiumRecencyMs,
  podiumIdTimestampMs,
  podiumRecordRecencyMs,
  rankFetchedPodiumContacts,
  selectMostRecentPodiumContacts,
  sortPodiumRecordsNewestFirst,
  ulidTimestampMs,
  uuidV7TimestampMs,
} from './podiumContactSync.ts';

function contact(index: number, updatedAt: string, createdAt = updatedAt, uid?: string) {
  return {
    uid: uid || `contact-${String(index).padStart(3, '0')}`,
    name: `Customer ${index}`,
    updatedAt,
    createdAt,
  };
}

function uuidV7FromMs(timestampMs: number, suffix = '7646b631fd52943ff46e'): string {
  const hex = timestampMs.toString(16).padStart(12, '0');
  const rest = suffix.replace(/[^0-9a-f]/gi, '').padEnd(20, '0').slice(0, 20);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${rest.slice(0, 3)}-${rest.slice(3, 7)}-${rest.slice(7, 19)}`;
}

function ulidFromMs(timestampMs: number): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let remaining = timestampMs;
  let time = '';
  for (let index = 0; index < 10; index += 1) {
    time = alphabet[remaining % 32] + time;
    remaining = Math.floor(remaining / 32);
  }
  return `${time}ABCDEFGHJKMNPQRS`;
}

{
  assert.equal(PODIUM_CONTACT_SYNC_LIMIT, 50);
  assert.equal(PODIUM_CONTACT_SYNC_MAX_PAGES, 500);
  assert.equal(PODIUM_CONVERSATION_SYNC_MAX_PAGES, 5);
  assert.equal(PODIUM_CONTACT_LIST_PATH.includes('order='), false);
  assert.equal(PODIUM_CONTACT_LIST_PATH, '/contacts?limit=100');
  assert.equal(podiumConversationMessagesPath('abc-123'), '/conversations/abc-123/messages');
  assert.equal(podiumConversationMessagesPath('abc-123').includes('limit='), false);
  assert.equal(podiumConversationMessagesPath('abc-123').includes('order='), false);
}

{
  const newer = podiumRecordRecencyMs({
    updatedAt: '2026-12-20T12:00:00.000Z',
    createdAt: '2020-01-01T00:00:00.000Z',
  });
  const older = podiumRecordRecencyMs({
    createdAt: '2026-12-01T00:00:00.000Z',
  });
  assert.ok(newer > older);
}

{
  const conversationNewerThanNestedContact = podiumRecordRecencyMs({
    uid: 'conversation-1',
    updatedAt: '2026-12-22T18:00:00.000Z',
    contact: {
      uid: 'contact-nested',
      updatedAt: '2024-01-01T00:00:00.000Z',
    },
  });
  assert.equal(conversationNewerThanNestedContact, Date.parse('2026-12-22T18:00:00.000Z'));
}

{
  const records = [
    contact(1, '2024-01-01T00:00:00.000Z'),
    contact(2, '2026-12-21T00:00:00.000Z'),
    contact(3, '2025-06-01T00:00:00.000Z'),
  ];
  const sorted = sortPodiumRecordsNewestFirst(records);
  assert.deepEqual(
    sorted.map((item) => item.uid),
    ['contact-002', 'contact-003', 'contact-001']
  );
}

{
  const ranked = Array.from({ length: 80 }, (_, index) => {
    const day = String((index % 28) + 1).padStart(2, '0');
    const month = index < 50 ? '12' : '01';
    const year = index < 50 ? '2026' : '2024';
    const record = contact(index + 1, `${year}-${month}-${day}T00:00:00.000Z`);
    return {
      key: podiumContactSyncKey({ uid: record.uid }),
      recencyMs: podiumRecordRecencyMs(record),
      value: record,
    };
  });
  const selected = selectMostRecentPodiumContacts(ranked);
  assert.equal(selected.length, 50);
  assert.ok(selected.every((item) => item.value.updatedAt.startsWith('2026-12')));
  assert.equal(
    selected.some((item) => item.value.updatedAt.startsWith('2024-')),
    false
  );
}

{
  const older = {
    key: podiumContactSyncKey({ uid: 'same-contact', phone: '5085550100' }),
    recencyMs: podiumRecordRecencyMs({ updatedAt: '2026-01-01T00:00:00.000Z' }),
    value: { uid: 'same-contact', source: 'contacts' },
  };
  const newer = {
    key: podiumContactSyncKey({ uid: 'same-contact', phone: '5085550100' }),
    recencyMs: podiumRecordRecencyMs({
      lastItemAt: '2026-12-22T00:00:00.000Z',
      updatedAt: '2026-12-22T00:00:00.000Z',
    }),
    value: { uid: 'same-contact', source: 'conversation' },
  };
  const selected = selectMostRecentPodiumContacts([older, newer], 50);
  assert.equal(selected.length, 1);
  assert.equal(selected[0]?.value.source, 'conversation');
}

{
  const selected = selectMostRecentPodiumContacts(
    [
      {
        key: podiumContactSyncKey({ phone: '+1 (508) 555-0199' }),
        recencyMs: 2,
        value: 'phone',
      },
      {
        key: podiumContactSyncKey({ email: 'Pat@Example.com' }),
        recencyMs: 1,
        value: 'email',
      },
    ],
    1
  );
  assert.equal(selected.length, 1);
  assert.equal(selected[0]?.value, 'phone');
}

{
  const uuidV7 = uuidV7FromMs(Date.parse('2026-12-21T15:04:05.000Z'));
  const ulid = ulidFromMs(Date.parse('2026-11-02T00:00:00.000Z'));
  const randomUuid = 'c4d9168e-e075-4705-8eb5-54b506623c4d';
  assert.equal(uuidV7TimestampMs(uuidV7), Date.parse('2026-12-21T15:04:05.000Z'));
  assert.equal(ulidTimestampMs(ulid), Date.parse('2026-11-02T00:00:00.000Z'));
  assert.equal(uuidV7TimestampMs(randomUuid), 0);
  assert.equal(podiumIdTimestampMs(randomUuid), 0);
  assert.equal(podiumRecordRecencyMs({ uid: randomUuid, name: 'Legacy Contact' }), 0);
  assert.equal(
    podiumRecordRecencyMs({ uid: uuidV7, name: 'Timestamped Contact' }),
    Date.parse('2026-12-21T15:04:05.000Z')
  );
}

async function testMultiPagePaginationKeepsNewestFromLaterPages() {
  const pages: Array<Array<ReturnType<typeof contact>>> = [[], [], []];
  for (let index = 1; index <= 120; index += 1) {
    const pageIndex = index <= 50 ? 0 : index <= 100 ? 1 : 2;
    const newerOnLaterPages = index > 70;
    const updatedAt = newerOnLaterPages
      ? `2026-12-${String((index % 20) + 1).padStart(2, '0')}T12:00:00.000Z`
      : `2024-01-${String((index % 27) + 1).padStart(2, '0')}T00:00:00.000Z`;
    pages[pageIndex]?.push(contact(index, updatedAt));
  }

  const collected = await collectPagedItems({
    maxPages: PODIUM_CONTACT_SYNC_MAX_PAGES,
    fetchPage: async (cursor) => {
      const page = cursor ? Number(cursor) : 0;
      const items = pages[page] || [];
      const nextCursor = page + 1 < pages.length ? String(page + 1) : '';
      return { items, nextCursor };
    },
  });

  assert.equal(collected.length, 120);
  const ranked = rankFetchedPodiumContacts(collected, []);
  assert.equal(ranked.length, 50);
  assert.ok(ranked.every((item) => String(item.value.record.updatedAt).startsWith('2026-12')));
  assert.ok(ranked.some((item) => Number(String(item.value.record.uid).slice(-3)) > 70));
  assert.equal(
    ranked.some((item) => String(item.value.record.updatedAt).startsWith('2024-')),
    false
  );
}

{
  const timestampedNewer = {
    uid: uuidV7FromMs(Date.parse('2026-12-20T00:00:00.000Z')),
    name: 'UUID contact',
  };
  const timestampedOlder = {
    uid: ulidFromMs(Date.parse('2026-06-01T00:00:00.000Z')),
    name: 'ULID contact',
  };
  const randomOlder = {
    uid: 'a1b2c3d4-e5f6-4789-8abc-def012345678',
    name: 'Random ID contact',
  };
  const explicitNewest = contact(9, '2026-12-22T08:00:00.000Z');
  const ranked = rankFetchedPodiumContacts(
    [randomOlder, timestampedOlder, timestampedNewer, explicitNewest],
    [
      {
        uid: 'conversation-new',
        updatedAt: '2026-12-22T09:00:00.000Z',
        contact: { uid: 'conversation-contact', name: 'Inbox Customer' },
      },
    ]
  );
  assert.deepEqual(
    ranked.map((item) => item.value.record.uid || item.value.record.name),
    ['conversation-new', explicitNewest.uid, timestampedNewer.uid, timestampedOlder.uid, randomOlder.uid]
  );
}

{
  assert.equal(
    formatPodiumContactSyncSummary(50, 587),
    'Synced 50 most recent contacts (scanned 587 total)'
  );
}

{
  const uuidV7 = uuidV7FromMs(Date.parse('2026-12-18T00:00:00.000Z'));
  const recency = localLeadRecencyMs({
    podiumContactUid: uuidV7,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    podiumSyncedAt: '2026-12-22T12:00:00.000Z',
  });
  assert.equal(recency, Date.parse('2026-12-18T00:00:00.000Z'));
  assert.equal(
    localLeadRecencyMs({ podiumContactUid: uuidV7 }),
    Date.parse('2026-12-18T00:00:00.000Z')
  );
  assert.equal(
    localLeadRecencyMs({
      podiumContactUid: uuidV7,
      podiumRecencyMs: Date.parse('2026-12-21T15:00:00.000Z'),
      podiumSyncedAt: '2026-12-22T18:19:00.000Z',
      updatedAt: '2026-12-22T18:19:00.000Z',
    }),
    Date.parse('2026-12-21T15:00:00.000Z')
  );
  assert.equal(
    localLeadRecencyMs({
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    }),
    Date.parse('2026-03-01T00:00:00.000Z')
  );
  assert.equal(
    mergePodiumRecencyMs('2026-12-20T00:00:00.000Z', Date.parse('2026-12-22T17:07:00.000Z')),
    Date.parse('2026-12-22T17:07:00.000Z')
  );
  assert.equal(mergePodiumRecencyMs(0, undefined, ''), 0);
  assert.equal(
    localLeadRecencyMs({
      podiumContactUid: 'uid-distinct-a',
      podiumRecencyMs: 0,
      createdAt: '2026-12-22T23:29:20.437Z',
      updatedAt: '2026-12-22T23:29:20.437Z',
      podiumSyncedAt: '2026-12-22T23:29:20.437Z',
    }),
    0
  );
}

await testMultiPagePaginationKeepsNewestFromLaterPages();

console.log('Podium 50-contact sync limit tests passed.');
