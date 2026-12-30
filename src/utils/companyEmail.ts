export const COMPANY_EMAIL_DOMAIN = 'monomoymechanical.com';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

export function normalizeEmailAddress(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmailAddress(value: string): boolean {
  const email = value.trim();
  return email.length > 2 && email.length <= 160 && EMAIL_PATTERN.test(email);
}

export function isCompanyEmailAddress(value: string): boolean {
  const email = normalizeEmailAddress(value);
  return isValidEmailAddress(email) && email.endsWith(`@${COMPANY_EMAIL_DOMAIN}`);
}

export function parseEmailList(value: string): string[] {
  return value
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function mergeEmailRecipients(...groups: Array<string[] | string>): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const group of groups) {
    const items = Array.isArray(group) ? group : parseEmailList(group);
    for (const item of items) {
      const email = item.trim();
      const key = normalizeEmailAddress(email);
      if (!email || seen.has(key)) continue;
      seen.add(key);
      merged.push(email);
    }
  }
  return merged;
}
