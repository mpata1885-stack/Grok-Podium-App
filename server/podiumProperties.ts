import { isBlockedPodiumLocation } from './podiumLocationGuard.ts';

type JsonRecord = Record<string, unknown>;

export interface PodiumContactProperty {
  uid: string;
  name: string;
  address: string;
  locationUid?: string;
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

export function formatPodiumAddress(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  const address = asRecord(value);
  return [
    firstString(
      address.addressLine1,
      address.line1,
      address.street,
      address.address1,
      address.streetAddress
    ),
    firstString(address.addressLine2, address.line2, address.address2),
    firstString(address.city),
    firstString(address.state, address.region),
    firstString(address.postalCode, address.zip, address.zipCode),
  ]
    .filter(Boolean)
    .join(', ');
}

function propertyIsInactive(record: JsonRecord): boolean {
  return Boolean(firstString(record.archivedAt, record.deletedAt, record.archived_at, record.deleted_at));
}

export function propertyFromUnknown(value: unknown): PodiumContactProperty | null {
  if (typeof value === 'string' && value.trim()) {
    return { uid: '', name: '', address: value.trim(), locationUid: '' };
  }
  const record = asRecord(value);
  if (Object.keys(record).length === 0) return null;
  if (propertyIsInactive(record)) return null;
  const locationUid = firstString(record.locationUid, record.location_uid, asRecord(record.location).uid);
  if (locationUid && isBlockedPodiumLocation(locationUid)) return null;
  const nestedAddress = record.address ?? record.serviceAddress ?? record.propertyAddress;
  const address =
    formatPodiumAddress(nestedAddress) ||
    formatPodiumAddress(record) ||
    firstString(record.formattedAddress, record.fullAddress, record.streetAddress);
  if (!address) return null;
  return {
    uid: firstString(record.uid, record.id, record.propertyUid),
    name: firstString(record.name, record.label, record.title),
    address,
    locationUid,
  };
}

function collectPropertyValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  if (Array.isArray(record.data)) return record.data;
  if (Array.isArray(record.properties)) return record.properties;
  if (Array.isArray(record.items)) return record.items;
  if (Object.keys(record).length > 0 && (record.address || record.uid || record.line1 || record.addressLine1)) {
    return [record];
  }
  return [];
}

export function propertiesFromUnknown(value: unknown): PodiumContactProperty[] {
  const seen = new Set<string>();
  const properties: PodiumContactProperty[] = [];
  for (const item of collectPropertyValues(value)) {
    const property = propertyFromUnknown(item);
    if (!property) continue;
    const key = property.uid || property.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    properties.push(property);
  }
  return properties;
}

export function propertiesFromContactRecord(value: unknown): PodiumContactProperty[] {
  const contact = asRecord(value);
  const after = asRecord(contact.after);
  const nested = asRecord(contact.contact);
  const source =
    Object.keys(after).length > 0 ? after : Object.keys(nested).length > 0 ? nested : contact;
  return mergeContactProperties(
    propertiesFromUnknown(source.properties),
    propertiesFromUnknown(contact.properties),
    propertiesFromUnknown(source.property),
    propertiesFromUnknown(contact.property)
  );
}

export function mergeContactProperties(
  ...groups: Array<PodiumContactProperty[] | undefined>
): PodiumContactProperty[] {
  const merged: PodiumContactProperty[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const property of group || []) {
      const key = property.uid || property.address.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(property);
    }
  }
  return merged;
}

export function addressFromProperties(
  properties: PodiumContactProperty[],
  fallback = ''
): string {
  if (properties.length === 1) return properties[0]?.address || fallback;
  if (properties.length > 1) return '';
  return fallback;
}

export function parseStoredProperties(value: unknown): PodiumContactProperty[] {
  if (typeof value === 'string' && value.trim()) {
    try {
      return propertiesFromUnknown(JSON.parse(value) as unknown);
    } catch {
      return [];
    }
  }
  return propertiesFromUnknown(value);
}

export function propertyContactUids(value: unknown): string[] {
  const record = asRecord(value);
  const uids = asArray(record.contacts)
    .map((item) => firstString(asRecord(item).contactUid, asRecord(item).uid, item))
    .filter(Boolean);
  const direct = firstString(record.contactUid, record.contact_uid);
  if (direct) uids.push(direct);
  return Array.from(new Set(uids));
}

export function propertyAccountUid(value: unknown): string {
  const record = asRecord(value);
  return firstString(record.accountUid, record.account_uid, asRecord(record.account).uid);
}

export function accountContactUids(value: unknown): string[] {
  const record = asRecord(value);
  if (firstString(record.archivedAt, record.deletedAt, record.archived_at, record.deleted_at)) {
    return [];
  }
  const locationUid = firstString(record.locationUid, record.location_uid, asRecord(record.location).uid);
  if (locationUid && isBlockedPodiumLocation(locationUid)) return [];
  const uids = asArray(record.contacts)
    .map((item) => firstString(asRecord(item).contactUid, asRecord(item).uid, item))
    .filter(Boolean);
  const direct = firstString(record.contactUid, record.contact_uid);
  if (direct) uids.push(direct);
  return Array.from(new Set(uids));
}

export function accountUidFromUnknown(value: unknown): string {
  const record = asRecord(value);
  return firstString(record.uid, record.id, record.accountUid);
}

export function indexAccountsByUid(records: unknown[]): Map<string, string[]> {
  const indexed = new Map<string, string[]>();
  for (const record of records) {
    const uid = accountUidFromUnknown(record);
    if (!uid) continue;
    const contacts = accountContactUids(record);
    if (contacts.length === 0) continue;
    indexed.set(uid, contacts);
  }
  return indexed;
}

export function indexPropertiesByContactUid(
  records: unknown[],
  accounts: unknown[] = []
): Map<string, PodiumContactProperty[]> {
  const indexed = new Map<string, PodiumContactProperty[]>();
  const contactsByAccount = indexAccountsByUid(accounts);
  for (const record of records) {
    const property = propertyFromUnknown(record);
    if (!property) continue;
    const contactUids = new Set(propertyContactUids(record));
    const accountUid = propertyAccountUid(record);
    for (const contactUid of contactsByAccount.get(accountUid) || []) {
      contactUids.add(contactUid);
    }
    for (const contactUid of contactUids) {
      const current = indexed.get(contactUid) || [];
      indexed.set(contactUid, mergeContactProperties(current, [property]));
    }
  }
  return indexed;
}
