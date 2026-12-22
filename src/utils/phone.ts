const INVISIBLE_PHONE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type PodiumSendChannel = 'phone' | 'email';

export function stripInvisibleChars(raw: string): string {
  return String(raw || '').replace(INVISIBLE_PHONE_CHARS, '');
}

export function sanitizePhoneDisplay(raw: string): string {
  return stripInvisibleChars(raw).replace(/\s+/g, ' ').trim();
}

export function isValidE164(value: string): boolean {
  return E164_PATTERN.test(value);
}

export function isValidEmailAddress(value: string): boolean {
  return EMAIL_PATTERN.test(String(value || '').trim());
}

/**
 * Normalize a phone number for Podium `/v4/messages`.
 * Strips pasted directional/zero-width characters, converts 10-digit US
 * numbers and 11-digit numbers starting with 1 to `+1XXXXXXXXXX`, and
 * preserves already-valid `+<country><digits>` E.164 values.
 */
export function normalizePhoneForPodium(raw: string): string {
  const cleaned = sanitizePhoneDisplay(raw);
  if (!cleaned) return '';
  const hadPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/\D+/g, '');
  if (!digits) return '';
  if (hadPlus) {
    const e164 = `+${digits}`;
    return isValidE164(e164) ? e164 : '';
  }
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return '';
}

export function resolvePodiumSendChannel(
  requested: unknown,
  phone: string,
  email: string
): PodiumSendChannel {
  const raw = String(requested || '')
    .trim()
    .toLowerCase();
  if (raw === 'email') return 'email';
  if (raw === 'phone' || raw === 'sms' || raw === 'text') return 'phone';
  return normalizePhoneForPodium(phone) ? 'phone' : email.trim() ? 'email' : 'phone';
}

export function isPodiumOptOutError(message: string): boolean {
  const text = String(message || '').toLowerCase();
  return text.includes('opted out') || text.includes('opt out') || text.includes('opt-out');
}

export function formatPodiumOptOutMessage(
  channel: PodiumSendChannel,
  identifier: string
): string {
  if (channel === 'email') {
    return `Podium reported ${identifier} is opted out of email. Try switching Send via Podium to Text (SMS), or use Email Estimate.`;
  }
  return `Podium reported ${identifier} is opted out of SMS. Try switching Send via Podium to Email, or use Email Estimate.`;
}

export function contactTextMatchesQuery(haystack: string, query: string): boolean {
  const q = String(query || '')
    .trim()
    .toLowerCase();
  if (!q) return true;
  const text = String(haystack || '').toLowerCase();
  return q.split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}
