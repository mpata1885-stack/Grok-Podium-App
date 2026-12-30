import { sanitizePhoneDisplay } from './phone';

export interface PodiumContactMatchInput {
  estimateName: string;
  estimatePhone: string;
  contactName: string;
  contactPhone: string;
}

export interface PodiumContactMatchResult {
  nameMatches: boolean;
  phoneMatches: boolean;
  bothMatch: boolean;
  mismatches: Array<'name' | 'phone'>;
}

export function normalizeContactName(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeContactPhone(value: string): string {
  const digits = sanitizePhoneDisplay(value).replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

export function compareEstimateToPodiumContact(input: PodiumContactMatchInput): PodiumContactMatchResult {
  const nameMatches = normalizeContactName(input.estimateName) === normalizeContactName(input.contactName);
  const phoneMatches = normalizeContactPhone(input.estimatePhone) === normalizeContactPhone(input.contactPhone);
  const mismatches: Array<'name' | 'phone'> = [];
  if (!nameMatches) mismatches.push('name');
  if (!phoneMatches) mismatches.push('phone');
  return {
    nameMatches,
    phoneMatches,
    bothMatch: nameMatches && phoneMatches,
    mismatches,
  };
}

export function describePodiumContactMismatches(input: PodiumContactMatchInput): string[] {
  const result = compareEstimateToPodiumContact(input);
  const lines: string[] = [];
  if (!result.nameMatches) {
    lines.push(
      `The name does not match. This estimate has "${input.estimateName.trim() || 'no name'}", and the Podium contact is "${input.contactName.trim() || 'no name'}".`
    );
  }
  if (!result.phoneMatches) {
    lines.push(
      `The phone number does not match. This estimate has "${input.estimatePhone.trim() || 'no phone'}", and the Podium contact has "${input.contactPhone.trim() || 'no phone'}".`
    );
  }
  return lines;
}
