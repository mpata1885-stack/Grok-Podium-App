import { DEFAULT_FINANCING_APPLY_URL, resolveFinancingApplyUrl } from '../src/utils/financing.ts';

export function getFinancingApplyUrl(): string {
  return resolveFinancingApplyUrl(process.env.FINANCING_APPLY_URL || DEFAULT_FINANCING_APPLY_URL);
}
