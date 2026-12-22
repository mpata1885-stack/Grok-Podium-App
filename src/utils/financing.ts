export const DEFAULT_FINANCING_APPLY_URL = 'https://apply.svcfin.com/embedded';

export function resolveFinancingApplyUrl(value?: string | null): string {
  const raw = String(value || '').trim();
  if (/^https:\/\//i.test(raw)) return raw;
  return DEFAULT_FINANCING_APPLY_URL;
}
