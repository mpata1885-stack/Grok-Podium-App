import {
  SalesLeadEstimate,
  SalesLeadStatus,
  SalesLeadTag,
  VALIDATION_LIMITS,
} from '../src/types/hvac.ts';
import { sanitizePhoneDisplay } from '../src/utils/phone.ts';

export function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function clampPhone(val: string, maxLen: number = VALIDATION_LIMITS.phoneMax): string {
  return sanitizePhoneDisplay(val).slice(0, maxLen);
}

export function clampCoord(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, val));
}

export function clampHttpsUrl(val: string | undefined, maxLen: number): string {
  const trimmed = (val || '').trim().slice(0, maxLen);
  if (!trimmed) return '';
  return /^https:\/\/.+/.test(trimmed) ? trimmed : '';
}

export function clampDateStr(val: string | undefined): string {
  const trimmed = (val || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

export function clampDurationDays(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  const rounded = Math.round(val * 100) / 100;
  return Math.max(VALIDATION_LIMITS.minDurationDays, Math.min(VALIDATION_LIMITS.maxDurationDays, rounded));
}

export function clampElectrical(val: string | undefined): '' | 'Yes' | 'No' | 'NA' | '?' {
  const v = (val || '').trim();
  if (v === 'Yes' || v === 'No' || v === 'NA' || v === '?') return v;
  return '';
}

export function clampUtilities(val: string | undefined): '' | 'Yes' | 'No' | 'NA' {
  const v = (val || '').trim();
  if (v === 'Yes' || v === 'No' || v === 'NA') return v;
  return '';
}

export function clampStartTime(val: string | undefined): '' | '8AM' | '1PM' {
  const v = (val || '').trim().toUpperCase();
  if (v === '8AM' || v === '1PM') return v;
  return '';
}

export function clampJasonEquipmentType(val: string | undefined): '' | 'Hot Water Heater' | 'Generator' {
  const v = (val || '').trim();
  if (v === 'Hot Water Heater' || v === 'Generator') return v;
  return '';
}

export function sanitizeStringArray(arr: unknown, maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => clampStr(String(item || ''), maxItemLen))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

export function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function clampSalesLeadStatus(val: string | undefined): SalesLeadStatus {
  if (val === 'open' || val === 'follow_up' || val === 'won' || val === 'lost') return val;
  return 'open';
}

export function clampSalesLeadTag(val: string | undefined): SalesLeadTag {
  if (val === 'no_reply' || val === 'no_estimate' || val === 'needs_time' || val === 'has_questions') {
    return val;
  }
  return '';
}

export function sanitizeSalesEstimates(arr: unknown): SalesLeadEstimate[] {
  if (!Array.isArray(arr)) return [];
  const results: SalesLeadEstimate[] = [];
  for (let i = 0; i < arr.length && results.length < VALIDATION_LIMITS.maxLeadEstimates; i += 1) {
    const raw = arr[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const rawId = clampStr(String(item.id || ''), 64) || `est_${Date.now().toString(36)}_${i}`;
    const title = clampStr(String(item.title || ''), VALIDATION_LIMITS.estimateTitleMax);
    const numAmount = Number(item.amount);
    const amount =
      Number.isFinite(numAmount) && numAmount >= 0
        ? Math.min(10000000, Math.round(numAmount * 100) / 100)
        : 0;
    const podiumUrl = clampHttpsUrl(
      typeof item.podiumUrl === 'string' && item.podiumUrl.trim()
        ? item.podiumUrl
        : typeof item.serviceTitanUrl === 'string'
          ? item.serviceTitanUrl
          : '',
      VALIDATION_LIMITS.podiumUrlMax
    );
    const estimateNumber = clampStr(
      String(item.estimateNumber || '').replace(/^#+/, ''),
      VALIDATION_LIMITS.estimateNumberMax
    );
    if (!title && amount === 0 && !podiumUrl && !estimateNumber) continue;
    const cleanEstimate: SalesLeadEstimate = {
      id: rawId,
      title: title || (estimateNumber ? `Estimate #${estimateNumber}` : 'Untitled Estimate'),
      amount,
      serviceTitanUrl: podiumUrl,
      podiumUrl,
    };
    if (estimateNumber) cleanEstimate.estimateNumber = estimateNumber;
    const createdDate = clampDateStr(String(item.createdDate || item.estimateCreatedDate || ''));
    if (createdDate) cleanEstimate.createdDate = createdDate;
    const status = clampStr(String(item.status || item.estimateStatus || ''), 40);
    if (status) cleanEstimate.status = status;
    results.push(cleanEstimate);
  }
  return results;
}

export function defaultTodayStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeSoldEstimateIds(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    if (clean.length >= VALIDATION_LIMITS.maxLeadEstimates) break;
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 64);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
  }
  return clean;
}

export function clampPlumbingLeadStatus(val: string | undefined): 'open' | 'scheduled' | 'completed' {
  if (val === 'open' || val === 'scheduled' || val === 'completed') return val;
  return 'open';
}

export function nowIso(): string {
  return new Date().toISOString();
}
