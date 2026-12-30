import type { EstimateLineItem, EstimateTier, EstimateTierKey, HvacEstimate } from '../types/estimates';

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function lineItemAmount(item: EstimateLineItem): number {
  const qty = Number.isFinite(item.quantity) ? item.quantity : 0;
  const price = Number.isFinite(item.unitPrice) ? item.unitPrice : 0;
  const raw = roundMoney(qty * price);
  if (item.kind === 'discount') return -Math.abs(raw);
  return raw;
}

export function isLineIncluded(item: EstimateLineItem): boolean {
  if (item.optional && !item.selected) return false;
  return true;
}

export function tierSubtotal(tier: EstimateTier): number {
  return roundMoney(
    tier.lineItems
      .filter((item) => item.kind !== 'discount' && isLineIncluded(item))
      .reduce((sum, item) => sum + lineItemAmount(item), 0)
  );
}

export function tierDiscountTotal(tier: EstimateTier): number {
  return roundMoney(
    tier.lineItems
      .filter((item) => item.kind === 'discount' && isLineIncluded(item))
      .reduce((sum, item) => sum + Math.abs(lineItemAmount(item)), 0)
  );
}

export function tierTotal(tier: EstimateTier): number {
  return roundMoney(Math.max(0, tierSubtotal(tier) - tierDiscountTotal(tier)));
}

export function formatMoney(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(roundMoney(value));
}

export function recommendedTierOf(estimate: Pick<HvacEstimate, 'recommendedTier' | 'tiers'>): EstimateTierKey {
  if (estimate.recommendedTier && estimate.tiers.some((tier) => tier.key === estimate.recommendedTier)) {
    return estimate.recommendedTier;
  }
  const flagged = estimate.tiers.find((tier) => tier.recommended);
  return flagged?.key || estimate.tiers[0]?.key || 'better';
}

export function makeLineId(): string {
  return `line_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
