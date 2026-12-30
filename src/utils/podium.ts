import { VALIDATION_LIMITS } from '../types/hvac';
import { normalizeHttpsUrl } from './leadParser';

export const PODIUM_APP_ORIGIN = 'https://app.podium.com';
export const PODIUM_LOCATION_UID = '01a0f376-61e5-7646-b631-fd52943ff46e';
export const DEFAULT_PODIUM_URL =
  'https://app.podium.com/hvac?locationUid=01a0f376-61e5-7646-b631-fd52943ff46e&viewAllLocations=false';

export function isPodiumUrl(url: string | undefined): boolean {
  const safe = normalizeHttpsUrl(url);
  if (!safe) return false;
  try {
    const host = new URL(safe).hostname.toLowerCase();
    return host === 'app.podium.com' || host.endsWith('.podium.com');
  } catch {
    return false;
  }
}

export function isLegacyServiceTitanUrl(url: string | undefined): boolean {
  const safe = normalizeHttpsUrl(url);
  if (!safe) return false;
  try {
    return /(^|\.)servicetitan\.com$/i.test(new URL(safe).hostname);
  } catch {
    return false;
  }
}

/** Prefer an explicit per-record URL; otherwise fall back to the Monomoy Podium workspace. */
export function resolvePodiumUrl(...candidates: Array<string | undefined | null>): string {
  for (const candidate of candidates) {
    const safe = normalizeHttpsUrl(candidate || '');
    if (safe) return safe;
  }
  return DEFAULT_PODIUM_URL;
}

export function podiumContactUrl(contactUid: string | undefined | null): string {
  const uid = (contactUid || '').trim();
  if (!uid) return DEFAULT_PODIUM_URL;
  return `https://app.podium.com/inbox?locationUid=${encodeURIComponent(PODIUM_LOCATION_UID)}&contactUid=${encodeURIComponent(uid)}`;
}

export function podiumConversationUrl(conversationUid: string | undefined | null): string {
  const uid = (conversationUid || '').trim();
  if (!uid) return '';
  return `https://app.podium.com/inbox/redirect-messages/${encodeURIComponent(uid)}`;
}

export function readStoredPodiumUrl(record: Record<string, unknown> | null | undefined): string {
  if (!record) return '';
  const preferred = [
    record.podiumUrl,
    record.podiumPageUrl,
    record.serviceTitanUrl,
    record.estimatePageUrl,
  ];
  for (const value of preferred) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, VALIDATION_LIMITS.podiumUrlMax);
    }
  }
  return '';
}

export function clampPodiumUrl(raw: string | undefined): string {
  return normalizeHttpsUrl(raw).slice(0, VALIDATION_LIMITS.podiumUrlMax);
}
