import { formatMoney, roundMoney } from './estimateMath.ts';

export const DEFAULT_FINANCING_APPLY_URL = 'https://apply.svcfin.com/embedded';
export const FINANCING_APR = 0.0899;
export const FINANCING_TERM_MONTHS = 120;
export const FINANCING_PROVIDER_NAME = 'Service Finance';

export const FINANCING_TERMS_COPY =
  'Estimated monthly payment is based on 120 months at 8.99% APR, subject to credit approval. Actual terms are determined by Service Finance Company after you apply.';

export function monthlyPayment(total: number, apr = FINANCING_APR, months = FINANCING_TERM_MONTHS): number {
  const principal = roundMoney(total);
  if (!Number.isFinite(principal) || principal <= 0) return 0;
  if (!Number.isFinite(apr) || apr <= 0 || !Number.isFinite(months) || months <= 0) return 0;
  const monthlyRate = apr / 12;
  const factor = Math.pow(1 + monthlyRate, months);
  const payment = (principal * (monthlyRate * factor)) / (factor - 1);
  return roundMoney(payment);
}

export function formatMonthlyPayment(total: number): string {
  return formatMoney(monthlyPayment(total));
}

export function monthlyPaymentLabel(total: number): string {
  return `Est. monthly payment of ${formatMonthlyPayment(total)}/mo for ${FINANCING_TERM_MONTHS} mo`;
}

export function resolveFinancingApplyUrl(value?: string | null): string {
  const raw = String(value || '').trim();
  if (/^https:\/\//i.test(raw)) return raw;
  return DEFAULT_FINANCING_APPLY_URL;
}
