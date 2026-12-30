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

const JOB_QUERY_KEYS = [
  'jobUid',
  'jobuid',
  'job_uid',
  'jobId',
  'jobid',
  'job_id',
];

// `_sid` on Podium HVAC job pages is often a selected-row/session id, not the job uid.
// Use it only when the URL has no path uid and no explicit jobUid/jobId.
const JOB_SID_QUERY_KEYS = ['_sid', 'sid'];

export type PodiumLinkKind = 'conversation' | 'contact' | 'job' | 'unknown';

export interface ParsedPodiumLink {
  conversationUid: string;
  contactUid: string;
  jobUid: string;
  locationUid: string;
  rawUid: string;
  kind: PodiumLinkKind;
  sourceUrl: string;
  isJobLink: boolean;
}

function emptyParsed(): ParsedPodiumLink {
  return {
    conversationUid: '',
    contactUid: '',
    jobUid: '',
    locationUid: '',
    rawUid: '',
    kind: 'unknown',
    sourceUrl: '',
    isJobLink: false,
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

function pathLooksLikeJobs(segments: string[]): boolean {
  const lowered = segments.map((part) => part.toLowerCase());
  if (lowered.includes('jobs') || lowered.includes('job')) return true;
  const joined = `/${lowered.join('/')}`;
  return joined.includes('/hvac/jobs') || joined.includes('/jobs');
}

function classifyFromPath(segments: string[]): PodiumLinkKind {
  const lowered = segments.map((part) => part.toLowerCase());
  if (pathLooksLikeJobs(segments)) {
    return 'job';
  }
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
  parsed.isJobLink = pathKind === 'job';

  parsed.conversationUid =
    firstQueryUid(url.searchParams, CONVERSATION_QUERY_KEYS) ||
    uidAfter(segments, ['inbox', 'conversations', 'conversation', 'redirect-messages', 'messages']);
  parsed.contactUid =
    firstQueryUid(url.searchParams, CONTACT_QUERY_KEYS) ||
    uidAfter(segments, ['contacts', 'contact']);
  parsed.locationUid = firstQueryUid(url.searchParams, LOCATION_QUERY_KEYS);
  parsed.jobUid =
    uidAfter(segments, ['jobs', 'job']) ||
    firstQueryUid(url.searchParams, JOB_QUERY_KEYS) ||
    firstQueryUid(url.searchParams, JOB_SID_QUERY_KEYS);

  const leftoverUid =
    extractedUid && extractedUid !== parsed.locationUid ? extractedUid : '';

  if (!parsed.conversationUid && !parsed.contactUid && !parsed.jobUid && leftoverUid) {
    if (pathKind === 'contact') parsed.contactUid = leftoverUid;
    else if (pathKind === 'conversation') parsed.conversationUid = leftoverUid;
    else if (pathKind === 'job') parsed.jobUid = leftoverUid;
    else parsed.rawUid = leftoverUid;
  }

  if (parsed.jobUid || parsed.isJobLink) parsed.kind = 'job';
  else if (parsed.conversationUid) parsed.kind = 'conversation';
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
  return Boolean(parsed.conversationUid || parsed.contactUid || parsed.jobUid || parsed.rawUid);
}

export function podiumPasteShouldFill(raw: string | undefined | null): boolean {
  const parsed = parsePodiumLink(raw);
  return parsedPodiumLinkHasUid(parsed) || parsed.isJobLink;
}
