import type { EstimateTier, EstimateTierKey } from '../types/estimates';

export const ESTIMATE_TIER_RAIL_WIDTH_PX = 60;

export type EstimateTierCollapseState = Record<string, boolean>;

export function defaultEstimateTierCollapseState(
  tiers: Array<Pick<EstimateTier, 'key'>> = []
): EstimateTierCollapseState {
  return Object.fromEntries(tiers.map((tier) => [tier.key, false]));
}

export function toggleEstimateTierCollapsed(
  state: EstimateTierCollapseState,
  key: EstimateTierKey
): EstimateTierCollapseState {
  return {
    ...state,
    [key]: !state[key],
  };
}

export function estimateTierGridTemplateColumns(
  tiers: Array<Pick<EstimateTier, 'key'>>,
  collapsed: EstimateTierCollapseState
): string {
  if (tiers.length === 0) return 'minmax(0, 1fr)';
  return tiers
    .map((tier) => (collapsed[tier.key] ? `${ESTIMATE_TIER_RAIL_WIDTH_PX}px` : 'minmax(0, 1fr)'))
    .join(' ');
}

export function collapsedEstimateTierCount(
  tiers: Array<Pick<EstimateTier, 'key'>>,
  collapsed: EstimateTierCollapseState
): number {
  return tiers.filter((tier) => collapsed[tier.key]).length;
}

export function pruneEstimateTierCollapseState(
  state: EstimateTierCollapseState,
  tiers: Array<Pick<EstimateTier, 'key'>>
): EstimateTierCollapseState {
  const next: EstimateTierCollapseState = {};
  for (const tier of tiers) {
    next[tier.key] = Boolean(state[tier.key]);
  }
  return next;
}
