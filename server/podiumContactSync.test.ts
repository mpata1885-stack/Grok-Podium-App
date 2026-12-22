import assert from 'node:assert/strict';
import {
  PODIUM_CONTACT_SYNC_LIMIT,
  podiumContactSyncKey,
  podiumRecordRecencyMs,
  selectMostRecentPodiumContacts,
  sortPodiumRecordsNewestFirst,
} from './podiumContactSync.ts';

function contact(index: number, updatedAt: string, createdAt = updatedAt) {
  return {
    uid: `contact-${String(index).padStart(3, '0')}`,
    name: `Customer ${index}`,
    updatedAt,
    createdAt,
  };
}

{
  assert.equal(PODIUM_CONTACT_SYNC_LIMIT, 50);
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

console.log('Podium 50-contact sync limit tests passed.');
