import type { EstimateLineItem, EstimateLineKind } from '../types/estimates';

export const MASS_SAVE_INSTANT_REBATE_NAME = 'Mass Save Instant Rebate';
export const DEFAULT_DISCOUNT_LINE_NAME = 'Discount / rebate';
export const DISCOUNT_PRESET_CUSTOM = '__custom__';
export const DISCOUNT_PRESET_UNSET = '';

export const DISCOUNT_NAME_PRESETS = [MASS_SAVE_INSTANT_REBATE_NAME] as const;

export function isDiscountLine(item: Pick<EstimateLineItem, 'kind'>): boolean {
  return item.kind === 'discount';
}

export function discountNameSelectValue(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return DISCOUNT_PRESET_UNSET;
  if (trimmed === MASS_SAVE_INSTANT_REBATE_NAME) return MASS_SAVE_INSTANT_REBATE_NAME;
  return DISCOUNT_PRESET_CUSTOM;
}

export function nameAfterDiscountPreset(currentName: string, preset: string): string {
  if (preset === MASS_SAVE_INSTANT_REBATE_NAME) return MASS_SAVE_INSTANT_REBATE_NAME;
  if (preset === DISCOUNT_PRESET_CUSTOM) {
    return currentName.trim() === MASS_SAVE_INSTANT_REBATE_NAME ? '' : currentName;
  }
  if (preset === DISCOUNT_PRESET_UNSET) return '';
  return currentName;
}

export function newDiscountLineDefaults(): Pick<EstimateLineItem, 'name' | 'kind' | 'unitPrice'> {
  return {
    name: '',
    kind: 'discount',
    unitPrice: 0,
  };
}

export function estimateLineDisplayName(
  item: Pick<EstimateLineItem, 'name' | 'kind'> | { name?: string; kind?: EstimateLineKind | string }
): string {
  const name = String(item.name || '').trim();
  if (name) return name;
  return item.kind === 'discount' ? DEFAULT_DISCOUNT_LINE_NAME : 'Line item';
}

export function persistedDiscountName(name: string, kind: EstimateLineKind): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed;
  return kind === 'discount' ? DEFAULT_DISCOUNT_LINE_NAME : 'Line item';
}
