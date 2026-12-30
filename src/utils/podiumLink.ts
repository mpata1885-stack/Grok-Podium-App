import { VALIDATION_LIMITS } from '../types/hvac';
import { normalizeHttpsUrl } from './leadParser';

export const PODIUM_UID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CONVERSATION_QUERY_KEYS = [
  'conversationUid',
  'conversationuid',
  'conversation_uid',
  'conversationId',
  'conversationid',
  'conversation_id',
];

const CONTACT_QUERY_KEYS = [
  'contactUid',
  'contactuid',
  'contact_uid',
  'contactId',
  'contactid',
  'contact_id',
];

const LOCATION_QUERY_KEYS = ['locationUid', 'locationuid', 'location_uid'];

export type PodiumLinkKind = 'conversation' | 'contact' | 'unknown';

export interface ParsedPodiumLink {
  conversationUid: string;
  contactUid: string;
  locationUid: string;
  rawUid: string;
  kind: PodiumLinkKind;
  sourceUrl: string;
}

function emptyParsed(): ParsedPodiumLink {
  return {
    conversationUid: '',
    contactUid: '',
    locationUid: '',
    rawUid: '',
    kind: 'unknown',
    sourceUrl: '',
  };
}

export function isPodiumUid(value: string | undefined | null): boolean {
  return PODIUM_UID_PATTERN.test(String(value || '').trim());
}

function firstQueryUid(params: URLSearchParams, keys: string[]): string {
  for (const key of keys) {
    const value = String(params.get(key) || '').trim();
    if (isPodiumUid(value)) return value;
  }
  return '';
}

function pathSegments(pathname: string): string[] {
  return pathname
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
}

function uidAfter(segments: string[], labels: string[]): string {
  const wanted = new Set(labels.map((label) => label.toLowerCase()));
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (!wanted.has(segments[index].toLowerCase())) continue;
    const next = segments[index + 1];
    if (isPodiumUid(next)) return next;
    if (index + 2 < segments.length && isPodiumUid(segments[index + 2])) {
      return segments[index + 2];
    }
  }
  return '';
}

function firstUidInText(raw: string): string {
  const match = raw.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  );
  return match && isPodiumUid(match[0]) ? match[0] : '';
}

function stripWrappedLink(raw: string): string {
  return raw
    .trim()
    .replace(/^[<(["'`]+/, '')
    .replace(/[>)\]"'`,.;*]+$/, '')
    .trim();
}

function hostLooksLikePodium(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'app.podium.com' || host.endsWith('.podium.com') || host === 'podium.com';
}

function classifyFromPath(segments: string[]): PodiumLinkKind {
  const lowered = segments.map((part) => part.toLowerCase());
  if (
    lowered.includes('inbox') ||
    lowered.includes('conversation') ||
    lowered.includes('conversations') ||
    lowered.includes('redirect-messages') ||
    lowered.includes('messages')
  ) {
    return 'conversation';
  }
  if (lowered.includes('contact') || lowered.includes('contacts')) {
    return 'contact';
  }
  return 'unknown';
}

/**
 * Parse any Podium web link or raw uid the owner might copy.
 * Supports inbox/conversation URLs, contact URLs, query-string uids, and a bare uid.
 */
export function parsePodiumLink(raw: string | undefined | null): ParsedPodiumLink {
  const parsed = emptyParsed();
  const trimmed = stripWrappedLink(String(raw || ''));
  if (!trimmed) return parsed;

  if (isPodiumUid(trimmed)) {
    parsed.rawUid = trimmed;
    parsed.kind = 'unknown';
    return parsed;
  }

  const extractedUid = firstUidInText(trimmed);
  const looksLikeUrl = /podium\.com/i.test(trimmed) || /^https?:\/\//i.test(trimmed);
  if (!looksLikeUrl) {
    if (extractedUid) {
      parsed.rawUid = extractedUid;
      parsed.kind = 'unknown';
    }
    return parsed;
  }

  const safeUrl = normalizeHttpsUrl(trimmed) || normalizeHttpsUrl(`https://${trimmed.replace(/^\/\//, '')}`);
  if (!safeUrl) {
    if (extractedUid) parsed.rawUid = extractedUid;
    return parsed;
  }

  let url: URL;
  try {
    url = new URL(safeUrl);
  } catch {
    if (extractedUid) parsed.rawUid = extractedUid;
    return parsed;
  }

  if (!hostLooksLikePodium(url.hostname)) {
    return parsed;
  }

  parsed.sourceUrl = safeUrl.slice(0, VALIDATION_LIMITS.podiumUrlMax);
  const segments = pathSegments(url.pathname);
  const pathKind = classifyFromPath(segments);

  parsed.conversationUid =
    firstQueryUid(url.searchParams, CONVERSATION_QUERY_KEYS) ||
    uidAfter(segments, ['inbox', 'conversations', 'conversation', 'redirect-messages', 'messages']);
  parsed.contactUid =
    firstQueryUid(url.searchParams, CONTACT_QUERY_KEYS) ||
    uidAfter(segments, ['contacts', 'contact']);
  parsed.locationUid = firstQueryUid(url.searchParams, LOCATION_QUERY_KEYS);

  if (!parsed.conversationUid && !parsed.contactUid && extractedUid) {
    if (pathKind === 'contact') parsed.contactUid = extractedUid;
    else if (pathKind === 'conversation') parsed.conversationUid = extractedUid;
    else parsed.rawUid = extractedUid;
  }

  if (parsed.conversationUid) parsed.kind = 'conversation';
  else if (parsed.contactUid) parsed.kind = 'contact';
  else if (parsed.rawUid) parsed.kind = 'unknown';
  else parsed.kind = pathKind;

  return parsed;
}

export function podiumConversationAppUrl(conversationUid: string | undefined | null): string {
  const uid = String(conversationUid || '').trim();
  if (!isPodiumUid(uid)) return '';
  return `https://app.podium.com/inbox/redirect-messages/${encodeURIComponent(uid)}`;
}

export function parsedPodiumLinkHasUid(parsed: ParsedPodiumLink): boolean {
  return Boolean(parsed.conversationUid || parsed.contactUid || parsed.rawUid);
}
