export const BLOCKED_PODIUM_LOCATION_UID = '01a29ede-b6db-77d0-9c26-f7d44b4b5380';
export const BLOCKED_PODIUM_LOCATION_NAME = 'Test Location A';
export const PREFERRED_PODIUM_LOCATION_UID = '01a0f376-61e5-7646-b631-fd52943ff46e';

export const BLOCKED_PODIUM_OAUTH_ERROR =
  'Connection blocked: Podium returned only Test Location A. Please sign in to your Monomoy Mechanical Podium account and try again.';

export const BLOCKED_PODIUM_RECONNECT_ERROR =
  'Podium is connected to blocked Test Location A. Disconnect and reconnect your Monomoy Mechanical Podium account.';

export const BLOCKED_PODIUM_LOCATION_REJECT_ERROR =
  'Cannot select blocked Test Location A. Choose the Monomoy Mechanical Podium location instead.';

export interface PodiumLocationIdentity {
  uid?: string | null;
  locationUid?: string | null;
  name?: string | null;
}

function normalizeUid(value: string | null | undefined): string {
  return String(value || '').trim();
}

function normalizeName(value: string | null | undefined): string {
  return String(value || '').trim().toLowerCase();
}

export function isBlockedPodiumLocation(
  location: PodiumLocationIdentity | string | null | undefined
): boolean {
  if (location == null) return false;
  if (typeof location === 'string') {
    const value = location.trim();
    if (!value) return false;
    return (
      value === BLOCKED_PODIUM_LOCATION_UID ||
      value.toLowerCase() === BLOCKED_PODIUM_LOCATION_NAME.toLowerCase()
    );
  }
  const uid = normalizeUid(location.locationUid || location.uid);
  const name = normalizeName(location.name);
  return uid === BLOCKED_PODIUM_LOCATION_UID || name === BLOCKED_PODIUM_LOCATION_NAME.toLowerCase();
}

export function filterAllowedPodiumLocations<T extends PodiumLocationIdentity>(locations: T[]): T[] {
  return locations.filter((location) => !isBlockedPodiumLocation(location));
}

export function selectPreferredPodiumLocation<T extends PodiumLocationIdentity & { archived?: boolean }>(
  locations: T[]
): T | null {
  const allowed = filterAllowedPodiumLocations(locations);
  const active = allowed.filter((location) => !location.archived);
  const pool = active.length > 0 ? active : allowed;
  return pool.find((location) => normalizeUid(location.locationUid || location.uid) === PREFERRED_PODIUM_LOCATION_UID) || pool[0] || null;
}
