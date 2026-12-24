import {
  DEFAULT_TIER_COPY,
  ESTIMATE_TIER_KEYS,
  MAX_ESTIMATE_OPTIONS,
  type DefaultEstimateTierKey,
  type EstimateTier,
  type EstimateTierKey,
} from '../types/estimates';

export function isDefaultEstimateTierKey(value: string): value is DefaultEstimateTierKey {
  return (ESTIMATE_TIER_KEYS as readonly string[]).includes(value);
}

export function defaultEstimateTier(key: DefaultEstimateTierKey, recommended: boolean): EstimateTier {
  const copy = DEFAULT_TIER_COPY[key];
  return {
    key,
    title: copy.title,
    subtitle: copy.subtitle,
    summary: copy.summary,
    recommended,
    lineItems: [],
  };
}

export function defaultEstimateTiers(recommendedTier: EstimateTierKey = 'better'): EstimateTier[] {
  const recommended = isDefaultEstimateTierKey(recommendedTier) ? recommendedTier : 'better';
  return ESTIMATE_TIER_KEYS.map((key) => defaultEstimateTier(key, key === recommended));
}

export function sanitizeEstimateTierKey(value: unknown, fallback = ''): EstimateTierKey {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return raw || fallback;
}

export function uniqueEstimateTierKey(desired: string, used: Set<string>, index: number): EstimateTierKey {
  const base = sanitizeEstimateTierKey(desired, `option_${index + 1}`);
  let key = base;
  let suffix = 2;
  while (used.has(key)) {
    key = `${base}_${suffix}`.slice(0, 40);
    suffix += 1;
  }
  used.add(key);
  return key;
}

export function recommendedTierOfTiers(
  tiers: Array<Pick<EstimateTier, 'key' | 'recommended'>>,
  preferred?: EstimateTierKey
): EstimateTierKey {
  if (preferred && tiers.some((tier) => tier.key === preferred)) return preferred;
  const flagged = tiers.find((tier) => tier.recommended);
  return flagged?.key || tiers[0]?.key || 'better';
}

export function nextEstimateOption(tiers: EstimateTier[]): EstimateTier {
  const usedKeys = new Set(tiers.map((tier) => tier.key));
  for (const key of ESTIMATE_TIER_KEYS) {
    if (!usedKeys.has(key)) return defaultEstimateTier(key, false);
  }
  let index = Math.max(tiers.length + 1, 4);
  let key = `option_${index}`;
  while (usedKeys.has(key)) {
    index += 1;
    key = `option_${index}`;
  }
  return {
    key,
    title: `Option ${index}`,
    subtitle: '',
    summary: '',
    recommended: false,
    lineItems: [],
  };
}

export function canAddEstimateOption(tiers: EstimateTier[]): boolean {
  return tiers.length < MAX_ESTIMATE_OPTIONS;
}

export function canDeleteEstimateOption(tiers: EstimateTier[]): boolean {
  return tiers.length > 1;
}

export function addEstimateOption(tiers: EstimateTier[]): EstimateTier[] {
  if (!canAddEstimateOption(tiers)) return tiers;
  return [...tiers, nextEstimateOption(tiers)];
}

export function removeEstimateOption(
  tiers: EstimateTier[],
  key: EstimateTierKey,
  recommendedTier: EstimateTierKey
): { tiers: EstimateTier[]; recommendedTier: EstimateTierKey } {
  if (!canDeleteEstimateOption(tiers)) {
    return { tiers, recommendedTier: recommendedTierOfTiers(tiers, recommendedTier) };
  }
  const nextTiers = tiers.filter((tier) => tier.key !== key);
  if (nextTiers.length === tiers.length) {
    return { tiers, recommendedTier: recommendedTierOfTiers(tiers, recommendedTier) };
  }
  const nextRecommended = recommendedTierOfTiers(
    nextTiers,
    recommendedTier === key ? undefined : recommendedTier
  );
  return {
    tiers: nextTiers.map((tier) => ({ ...tier, recommended: tier.key === nextRecommended })),
    recommendedTier: nextRecommended,
  };
}

export function estimateOptionGridClass(optionCount: number): string {
  if (optionCount <= 1) return 'grid-cols-1';
  if (optionCount === 2) return 'grid-cols-1 md:grid-cols-2';
  if (optionCount === 3) return 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';
  return 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4';
}

export function estimateEmailCardsPerRow(optionCount: number): number {
  if (optionCount <= 1) return 1;
  if (optionCount === 2) return 2;
  return 3;
}

export function estimateOptionsLabel(tiers: Array<Pick<EstimateTier, 'title'>>): string {
  const titles = tiers.map((tier) => tier.title.trim()).filter(Boolean);
  if (titles.length === 0) return 'Estimate options';
  if (titles.length === 1) return titles[0] || 'Estimate option';
  if (titles.length === 2) return `${titles[0]} / ${titles[1]}`;
  if (titles.length === 3) return `${titles[0]} / ${titles[1]} / ${titles[2]}`;
  return `${titles.length} options`;
}
