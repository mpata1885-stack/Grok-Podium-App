import assert from 'node:assert/strict';
import {
  addressFromProperties,
  formatPodiumAddress,
  indexPropertiesByContactUid,
  propertiesFromContactRecord,
  propertiesFromUnknown,
  propertyFromUnknown,
} from './podiumProperties.ts';
import { BLOCKED_PODIUM_LOCATION_UID, PREFERRED_PODIUM_LOCATION_UID } from './podiumLocationGuard.ts';

{
  assert.equal(
    formatPodiumAddress({
      line1: '10 Pequot Way',
      city: 'Canton',
      state: 'Massachusetts',
      postalCode: '02021',
    }),
    '10 Pequot Way, Canton, Massachusetts, 02021'
  );
  assert.equal(
    formatPodiumAddress({
      addressLine1: '10 Pequot Way',
      addressLine2: 'Unit 2',
      city: 'Canton',
      state: 'MA',
      postalCode: '02021',
    }),
    '10 Pequot Way, Unit 2, Canton, MA, 02021'
  );
}

{
  const property = propertyFromUnknown({
    uid: 'prop-1',
    name: 'Home',
    locationUid: PREFERRED_PODIUM_LOCATION_UID,
    address: {
      line1: '10 Pequot Way',
      city: 'Canton',
      state: 'Massachusetts',
      postalCode: '02021',
    },
    contacts: [{ contactUid: 'contact-matt', relationship: 'owner' }],
  });
  assert.equal(property?.address, '10 Pequot Way, Canton, Massachusetts, 02021');
  assert.equal(property?.name, 'Home');
}

{
  assert.equal(
    propertyFromUnknown({
      uid: 'prop-blocked',
      locationUid: BLOCKED_PODIUM_LOCATION_UID,
      address: { line1: '1 Test Way', city: 'Nowhere' },
    }),
    null
  );
  assert.equal(
    propertyFromUnknown({
      uid: 'prop-archived',
      archivedAt: '2026-12-01T00:00:00Z',
      address: { line1: '1 Old Way', city: 'Canton' },
    }),
    null
  );
}

{
  const nested = propertiesFromContactRecord({
    uid: 'contact-matt',
    name: 'Matt Patalano',
    address: null,
    properties: [
      {
        uid: 'prop-home',
        name: 'Home',
        address: {
          line1: '10 Pequot Way',
          city: 'Canton',
          state: 'Massachusetts',
          postalCode: '02021',
        },
      },
    ],
  });
  assert.equal(nested.length, 1);
  assert.equal(nested[0]?.address, '10 Pequot Way, Canton, Massachusetts, 02021');
  assert.equal(addressFromProperties(nested), '10 Pequot Way, Canton, Massachusetts, 02021');
}

{
  const multiple = propertiesFromUnknown([
    {
      uid: 'prop-a',
      name: 'Home',
      address: { line1: '10 Pequot Way', city: 'Canton', state: 'MA', postalCode: '02021' },
    },
    {
      uid: 'prop-b',
      name: 'Rental',
      address: { line1: '22 Shore Rd', city: 'Chatham', state: 'MA', postalCode: '02633' },
    },
  ]);
  assert.equal(multiple.length, 2);
  assert.equal(addressFromProperties(multiple, 'fallback'), '');
}

{
  const indexed = indexPropertiesByContactUid([
    {
      uid: 'prop-home',
      locationUid: PREFERRED_PODIUM_LOCATION_UID,
      address: { line1: '10 Pequot Way', city: 'Canton', state: 'MA', postalCode: '02021' },
      contacts: [{ contactUid: '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9', relationship: 'owner' }],
    },
    {
      uid: 'prop-blocked',
      locationUid: BLOCKED_PODIUM_LOCATION_UID,
      address: { line1: '1 Test Way', city: 'Nowhere' },
      contacts: [{ contactUid: '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9' }],
    },
  ]);
  const matt = indexed.get('01a27f1b-b154-7b38-bfb4-6d67ce1e43f9') || [];
  assert.equal(matt.length, 1);
  assert.equal(matt[0]?.uid, 'prop-home');
}

{
  const indexed = indexPropertiesByContactUid(
    [
      {
        uid: 'prop-account-home',
        accountUid: 'acct-matt',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        address: { line1: '10 Pequot Way', city: 'Canton', state: 'MA', postalCode: '02021' },
        contacts: [],
      },
      {
        uid: 'prop-other-home',
        accountUid: 'acct-other',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        address: { line1: '22 Shore Rd', city: 'Chatham', state: 'MA', postalCode: '02633' },
        contacts: [],
      },
    ],
    [
      {
        uid: 'acct-matt',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        contacts: [{ contactUid: '01a27f1b-b154-7b38-bfb4-6d67ce1e43f9', role: 'owner' }],
      },
      {
        uid: 'acct-other',
        locationUid: PREFERRED_PODIUM_LOCATION_UID,
        contacts: [{ contactUid: 'contact-other', role: 'owner' }],
      },
    ]
  );
  const matt = indexed.get('01a27f1b-b154-7b38-bfb4-6d67ce1e43f9') || [];
  assert.equal(matt.length, 1);
  assert.equal(matt[0]?.uid, 'prop-account-home');
  assert.equal(matt[0]?.address.includes('10 Pequot Way'), true);
  const other = indexed.get('contact-other') || [];
  assert.equal(other.length, 1);
  assert.equal(other[0]?.uid, 'prop-other-home');
}

console.log('podiumProperties tests passed');
