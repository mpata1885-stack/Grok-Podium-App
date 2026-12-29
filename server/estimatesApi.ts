import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  DEFAULT_TIER_COPY,
  ESTIMATE_STATUSES,
  MAX_ESTIMATE_OPTIONS,
  type CustomerSearchHit,
  type EstimateLineItem,
  type EstimateLineKind,
  type EstimateStatus,
  type EstimateTier,
  type EstimateTierKey,
  type HvacEstimate,
  type PricebookItem,
} from '../src/types/estimates.ts';
import { VALIDATION_LIMITS } from '../src/types/hvac.ts';
import { persistedDiscountName } from '../src/utils/estimateDiscounts.ts';
import { recommendedTierOf, roundMoney } from '../src/utils/estimateMath.ts';
import {
  defaultEstimateTiers,
  isDefaultEstimateTierKey,
  recommendedTierOfTiers,
  sanitizeEstimateTierKey,
  uniqueEstimateTierKey,
} from '../src/utils/estimateTiers.ts';
import { publicEstimateUrl } from '../src/utils/estimateUrls.ts';
import {
  contactTextMatchesQuery,
  isValidEmailAddress,
  normalizePhoneForPodium,
  resolvePodiumSendChannel,
  sanitizePhoneDisplay,
} from '../src/utils/phone.ts';
import { DEFAULT_PODIUM_URL, podiumContactUrl } from '../src/utils/podium.ts';
import { clampDateStr, clampPhone, clampStr, makeDocId, nowIso } from './sanitize.ts';
import {
  countPricebookItems,
  deleteEstimate,
  getDoc,
  getEstimate,
  getEstimateByShareToken,
  getMeta,
  getPricebookItem,
  getPricebookItemByPodiumUid,
  listDocs,
  listEstimates,
  getMicrosoftTokens,
  listPricebookItems,
  nextEstimateNumber,
  putEstimate,
  searchPricebookItems,
  setMeta,
  upsertPricebookItem,
  type EstimateRow,
  type PricebookItemRow,
} from './store.ts';
import {
  contactFromUnknown,
  hydratePodiumContactByUid,
  hydrateStoredLeadFromPodium,
  lookupPodiumContactByIdentifier,
  mergeCustomerSearchHits,
  podiumQueryLooksLikeIdentifier,
  PodiumSendError,
  resolveAppBaseUrl,
  resolvePodiumLocationUid,
  sendPodiumEstimateMessage,
  syncPodiumProducts,
  upsertLeadFromPodium,
} from './podium.ts';
import { parseStoredProperties } from './podiumProperties.ts';
import {
  isSearchablePodiumCustomer,
  rememberCurrentPodiumContactUid,
} from './podiumContactReconcile.ts';
import { localLeadRecencyMs, podiumRecordRecencyMs, PODIUM_CONTACT_SYNC_LIMIT } from './podiumContactSync.ts';
import {
  buildEstimateEmailHtml,
  defaultEstimateEmailSubject,
  isValidEmail,
  mergeEmailRecipients,
  parseEmailList,
} from './estimateEmail.ts';
import { loadCompanyEmailDirectory } from './companyEmailDirectory.ts';
import {
  isMicrosoftConfigured,
  isMicrosoftConnected,
  resolvePublicBaseUrl,
  sendMicrosoftMail,
} from './microsoft.ts';
import { getFinancingApplyUrl } from './financing.ts';
import {
  syncEstimateToPodiumBestEffort,
  type EstimatePodiumSyncEvent,
} from './podiumEstimateSync.ts';
import { checkEstimateAgainstSelectedPodiumContact } from './podiumContactLookup.ts';

type JsonRecord = Record<string, unknown>;

function actorName(req: Request): string {
  const actor = (req as Request & { actor?: { name?: string; email?: string } }).actor;
  return clampStr(actor?.name || actor?.email || 'Matt', 80) || 'Matt';
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function clampMoney(value: unknown, allowNegative = false): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = roundMoney(num);
  if (!allowNegative) return Math.max(0, Math.min(10_000_000, rounded));
  return Math.max(-10_000_000, Math.min(10_000_000, rounded));
}

function clampQty(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0, Math.min(9999, roundMoney(num)));
}

function clampStatus(value: unknown): EstimateStatus {
  const raw = asString(value);
  return (ESTIMATE_STATUSES as readonly string[]).includes(raw) ? (raw as EstimateStatus) : 'Draft';
}

function clampTierKey(value: unknown, fallback: EstimateTierKey = 'better'): EstimateTierKey {
  return sanitizeEstimateTierKey(value, fallback) || fallback;
}

function resolveTierKey(
  value: unknown,
  tiers: Array<Pick<EstimateTier, 'key'>>,
  fallback: EstimateTierKey
): EstimateTierKey {
  const raw = clampTierKey(value, '');
  if (raw && tiers.some((tier) => tier.key === raw)) return raw;
  if (fallback && tiers.some((tier) => tier.key === fallback)) return fallback;
  return tiers[0]?.key || fallback || 'better';
}

function fallbackTierTitle(key: EstimateTierKey, index: number): string {
  if (isDefaultEstimateTierKey(key)) return DEFAULT_TIER_COPY[key].title;
  return `Option ${index + 1}`;
}

function clampKind(value: unknown): EstimateLineKind {
  const raw = asString(value);
  if (raw === 'addon' || raw === 'discount' || raw === 'item') return raw;
  return 'item';
}

function sanitizeImages(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        const rec = asRecord(item);
        return asString(rec.url || rec.src || rec.href).trim();
      })
      .filter((item) => /^https?:\/\//i.test(item))
      .slice(0, 12);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[|,]/)
      .map((item) => item.trim())
      .filter((item) => /^https?:\/\//i.test(item))
      .slice(0, 12);
  }
  return [];
}

function mapPricebook(row: PricebookItemRow): PricebookItem {
  return { ...row };
}

function emptyLine(): EstimateLineItem {
  return {
    id: makeDocId('line'),
    pricebookItemId: '',
    name: '',
    description: '',
    quantity: 1,
    unitPrice: 0,
    optional: false,
    selected: true,
    kind: 'item',
  };
}

function sanitizeLine(raw: unknown): EstimateLineItem | null {
  const item = asRecord(raw);
  const name = clampStr(asString(item.name), 160);
  const description = clampStr(asString(item.description), 800);
  const kind = clampKind(item.kind);
  if (!name && !description && !asString(item.pricebookItemId) && kind !== 'discount') return null;
  return {
    id: clampStr(asString(item.id), 64) || makeDocId('line'),
    pricebookItemId: clampStr(asString(item.pricebookItemId), 80),
    name: persistedDiscountName(name, kind),
    description,
    quantity: clampQty(item.quantity ?? 1),
    unitPrice: clampMoney(item.unitPrice, kind === 'discount'),
    optional: Boolean(item.optional),
    selected: item.selected === undefined ? true : Boolean(item.selected),
    kind,
  };
}

function sanitizeTiers(raw: unknown, recommendedTier: EstimateTierKey): EstimateTier[] {
  const incoming = Array.isArray(raw) ? raw.map(asRecord) : [];
  if (incoming.length === 0) {
    return defaultEstimateTiers(isDefaultEstimateTierKey(recommendedTier) ? recommendedTier : 'better');
  }
  const used = new Set<string>();
  const tiers = incoming.slice(0, MAX_ESTIMATE_OPTIONS).map((found, index) => {
    const key = uniqueEstimateTierKey(asString(found.key), used, index);
    const lines = Array.isArray(found.lineItems)
      ? found.lineItems.map(sanitizeLine).filter((item): item is EstimateLineItem => Boolean(item)).slice(0, 40)
      : [];
    return {
      key,
      title: clampStr(asString(found.title), 80) || fallbackTierTitle(key, index),
      subtitle: clampStr(asString(found.subtitle), 160),
      summary: clampStr(asString(found.summary), 4000),
      recommended: false,
      lineItems: lines,
    };
  });
  const recommended = recommendedTierOfTiers(tiers, recommendedTier);
  return tiers.map((tier) => ({ ...tier, recommended: tier.key === recommended }));
}

function searchTextFor(estimate: HvacEstimate): string {
  return [
    estimate.estimateNumber,
    estimate.customerName,
    estimate.customerPhone,
    estimate.customerEmail,
    estimate.customerAddress,
    estimate.salesRep,
    estimate.status,
    estimate.notes,
  ]
    .join(' ')
    .toLowerCase();
}

function hydrateEstimate(row: EstimateRow): HvacEstimate {
  const data = row.data;
  const tiers = sanitizeTiers(data.tiers, clampTierKey(data.recommendedTier, 'better'));
  const recommendedTier = recommendedTierOfTiers(tiers, clampTierKey(data.recommendedTier, 'better'));
  const acceptedTierRaw = data.acceptedTier ? clampTierKey(data.acceptedTier, '') : '';
  const estimate: HvacEstimate = {
    id: row.id,
    shareToken: row.shareToken,
    estimateNumber: row.estimateNumber,
    status: clampStatus(row.status || data.status),
    customerName: clampStr(asString(data.customerName) || row.customerName, VALIDATION_LIMITS.nameMax),
    customerPhone: clampPhone(asString(data.customerPhone), VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(asString(data.customerEmail), VALIDATION_LIMITS.emailMax),
    customerAddress: clampStr(asString(data.customerAddress), VALIDATION_LIMITS.addressMax),
    podiumContactUid: clampStr(asString(data.podiumContactUid), 80),
    podiumUrl: clampStr(asString(data.podiumUrl) || DEFAULT_PODIUM_URL, VALIDATION_LIMITS.podiumUrlMax),
    podiumConversationUid: clampStr(asString(data.podiumConversationUid), 80),
    podiumEstimateSyncedAt: asString(data.podiumEstimateSyncedAt),
    podiumNotePostedAt: asString(data.podiumNotePostedAt),
    podiumSyncStatus: clampStr(asString(data.podiumSyncStatus), 40),
    podiumSyncError: clampStr(asString(data.podiumSyncError), 300),
    podiumContactMismatchConfirmedUid: clampStr(asString(data.podiumContactMismatchConfirmedUid), 80),
    salesRep: clampStr(asString(data.salesRep), 80),
    notes: clampStr(asString(data.notes), 4000),
    systemSummary: clampStr(
      data.systemSummary !== undefined ? asString(data.systemSummary) : row.systemSummary,
      4000
    ),
    expirationDate: clampDateStr(asString(data.expirationDate)),
    recommendedTier,
    tiers,
    acceptedTier: acceptedTierRaw && tiers.some((tier) => tier.key === acceptedTierRaw) ? acceptedTierRaw : '',
    acceptedAt: asString(data.acceptedAt),
    acceptedNote: clampStr(asString(data.acceptedNote), 1000),
    sentAt: asString(data.sentAt),
    emailedAt: asString(data.emailedAt) || row.emailedAt,
    emailedTo: asString(data.emailedTo) || row.emailedTo,
    emailSendCount: Number(data.emailSendCount || row.emailSendCount || 0) || 0,
    emailHistory: Array.isArray(data.emailHistory)
      ? data.emailHistory
          .map((item) => {
            const rec = asRecord(item);
            return {
              at: asString(rec.at),
              to: asString(rec.to),
              cc: asString(rec.cc),
              subject: asString(rec.subject),
              from: asString(rec.from),
            };
          })
          .filter((item) => item.at && item.to)
          .slice(-25)
      : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  return estimate;
}

const DEFAULT_ESTIMATE_EMAIL_NOTE =
  'Thanks for having us out today! Here are the Good, Better, and Best options we discussed.';

function personalNoteForFormattedEmail(message: string): string {
  const text = message.trim();
  if (!text) return DEFAULT_ESTIMATE_EMAIL_NOTE;
  if (/here is your Monomoy Mechanical Good \/ Better \/ Best HVAC estimate/i.test(text)) {
    return DEFAULT_ESTIMATE_EMAIL_NOTE;
  }
  return text;
}

async function sendFormattedEstimateEmail(input: {
  estimate: HvacEstimate;
  req: Request;
  to: string;
  ccList?: string[];
  subject?: string;
  personalNote?: string;
}): Promise<{ estimate: HvacEstimate; from: string; to: string }> {
  if (!isMicrosoftConfigured()) {
    throw new Error('Microsoft 365 is not configured. Set MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET.');
  }
  if (!isMicrosoftConnected()) {
    throw new Error('Connect Microsoft 365 before emailing an estimate.');
  }
  const prepared = await fillBlankEstimateAddress(reopenAcceptedEstimateForEmail(input.estimate));
  const origin = resolvePublicBaseUrl(input.req);
  const viewUrl = publicEstimateUrl(origin, prepared.shareToken);
  const subject = input.subject?.trim() || defaultEstimateEmailSubject(prepared.estimateNumber);
  const html = buildEstimateEmailHtml({
    estimate: prepared,
    personalNote: input.personalNote || '',
    viewUrl,
    financingApplyUrl: getFinancingApplyUrl(),
  });
  await sendMicrosoftMail({
    to: [input.to],
    cc: input.ccList || [],
    subject,
    html,
  });
  const fromEmail = getMicrosoftTokens()?.userEmail || '';
  const sentAt = nowIso();
  const history = [
    ...(prepared.emailHistory || []),
    { at: sentAt, to: input.to, cc: (input.ccList || []).join(', '), subject, from: fromEmail },
  ].slice(-25);
  const next = persistEstimate({
    ...prepared,
    customerEmail: prepared.customerEmail || input.to,
    status: prepared.status === 'Draft' ? 'Sent' : prepared.status,
    sentAt: prepared.sentAt || sentAt,
    emailedAt: sentAt,
    emailedTo: input.to,
    emailSendCount: (prepared.emailSendCount || 0) + 1,
    emailHistory: history,
  });
  return {
    estimate: await syncPersistedEstimate(next, 'sent_email', input.req, actorName(input.req)),
    from: fromEmail,
    to: input.to,
  };
}

async function syncPersistedEstimate(
  estimate: HvacEstimate,
  event: EstimatePodiumSyncEvent,
  req: Request,
  senderName?: string,
  confirmPodiumContactMismatch = false
): Promise<HvacEstimate> {
  try {
    const synced = await syncEstimateToPodiumBestEffort(estimate, {
      event,
      baseUrl: resolveAppBaseUrl(req),
      senderName,
      confirmPodiumContactMismatch,
    });
    const row = getEstimate(synced.id);
    return row ? hydrateEstimate(row) : synced;
  } catch (err) {
    console.warn('Podium estimate sync failed after save:', err instanceof Error ? err.message : err);
    return estimate;
  }
}

function persistEstimate(estimate: HvacEstimate): HvacEstimate {
  const sanitizedTiers = sanitizeTiers(estimate.tiers, estimate.recommendedTier);
  const recommendedTier = recommendedTierOf({ ...estimate, tiers: sanitizedTiers });
  const tiers = sanitizedTiers.map((tier) => ({ ...tier, recommended: tier.key === recommendedTier }));
  const next: HvacEstimate = {
    ...estimate,
    recommendedTier,
    tiers,
    acceptedTier:
      estimate.acceptedTier && tiers.some((tier) => tier.key === estimate.acceptedTier)
        ? estimate.acceptedTier
        : '',
    emailedAt: estimate.emailedAt || '',
    emailedTo: estimate.emailedTo || '',
    emailSendCount: Number(estimate.emailSendCount || 0) || 0,
    emailHistory: Array.isArray(estimate.emailHistory) ? estimate.emailHistory : [],
    podiumConversationUid: estimate.podiumConversationUid || '',
    podiumEstimateSyncedAt: estimate.podiumEstimateSyncedAt || '',
    podiumNotePostedAt: estimate.podiumNotePostedAt || '',
    podiumSyncStatus: estimate.podiumSyncStatus || '',
    podiumSyncError: estimate.podiumSyncError || '',
    podiumContactMismatchConfirmedUid: estimate.podiumContactMismatchConfirmedUid || '',
    systemSummary: clampStr(asString(estimate.systemSummary), 4000),
    updatedAt: nowIso(),
  };
  putEstimate({
    id: next.id,
    shareToken: next.shareToken,
    estimateNumber: next.estimateNumber,
    status: next.status,
    customerName: next.customerName,
    searchText: searchTextFor(next),
    data: next as unknown as Record<string, unknown>,
    createdAt: next.createdAt,
    updatedAt: next.updatedAt,
    emailedAt: next.emailedAt,
    emailedTo: next.emailedTo,
    emailSendCount: next.emailSendCount,
    systemSummary: next.systemSummary || '',
  });
  return hydrateEstimate(getEstimate(next.id)!);
}

function defaultExpiration(): string {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createEstimate(input: JsonRecord, salesRepFallback: string): HvacEstimate {
  const ts = nowIso();
  const recommendedTier = clampTierKey(input.recommendedTier, 'better');
  const contactUid = clampStr(asString(input.podiumContactUid), 80);
  const estimate: HvacEstimate = {
    id: makeDocId('gbb'),
    shareToken: crypto.randomBytes(16).toString('hex'),
    estimateNumber: nextEstimateNumber(),
    status: 'Draft',
    customerName: clampStr(asString(input.customerName), VALIDATION_LIMITS.nameMax),
    customerPhone: clampPhone(asString(input.customerPhone), VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(asString(input.customerEmail), VALIDATION_LIMITS.emailMax),
    customerAddress: clampStr(asString(input.customerAddress), VALIDATION_LIMITS.addressMax),
    podiumContactUid: contactUid,
    podiumUrl: clampStr(asString(input.podiumUrl) || podiumContactUrl(contactUid), VALIDATION_LIMITS.podiumUrlMax),
    podiumConversationUid: clampStr(asString(input.podiumConversationUid), 80),
    podiumEstimateSyncedAt: '',
    podiumNotePostedAt: '',
    podiumSyncStatus: '',
    podiumSyncError: '',
    podiumContactMismatchConfirmedUid: '',
    salesRep: clampStr(asString(input.salesRep) || salesRepFallback, 80),
    notes: clampStr(asString(input.notes), 4000),
    systemSummary: clampStr(asString(input.systemSummary), 4000),
    expirationDate: clampDateStr(asString(input.expirationDate)) || defaultExpiration(),
    recommendedTier,
    tiers: Array.isArray(input.tiers)
      ? sanitizeTiers(input.tiers, recommendedTier)
      : defaultEstimateTiers(isDefaultEstimateTierKey(recommendedTier) ? recommendedTier : 'better'),
    acceptedTier: '',
    acceptedAt: '',
    acceptedNote: '',
    sentAt: '',
    emailedAt: '',
    emailedTo: '',
    emailSendCount: 0,
    emailHistory: [],
    createdAt: ts,
    updatedAt: ts,
  };
  return persistEstimate(estimate);
}

function applyEstimatePatch(existing: HvacEstimate, patch: JsonRecord): HvacEstimate {
  const recommendedTier = patch.recommendedTier
    ? clampTierKey(patch.recommendedTier, existing.recommendedTier)
    : existing.recommendedTier;
  const contactUid =
    patch.podiumContactUid !== undefined
      ? clampStr(asString(patch.podiumContactUid), 80)
      : existing.podiumContactUid;
  const next: HvacEstimate = {
    ...existing,
    status:
      patch.status !== undefined
        ? statusFromEstimatePatch(existing.status, clampStatus(patch.status))
        : existing.status,
    customerName:
      patch.customerName !== undefined
        ? clampStr(asString(patch.customerName), VALIDATION_LIMITS.nameMax)
        : existing.customerName,
    customerPhone:
      patch.customerPhone !== undefined
        ? clampPhone(asString(patch.customerPhone), VALIDATION_LIMITS.phoneMax)
        : existing.customerPhone,
    customerEmail:
      patch.customerEmail !== undefined
        ? clampStr(asString(patch.customerEmail), VALIDATION_LIMITS.emailMax)
        : existing.customerEmail,
    customerAddress:
      patch.customerAddress !== undefined
        ? clampStr(asString(patch.customerAddress), VALIDATION_LIMITS.addressMax)
        : existing.customerAddress,
    podiumContactUid: contactUid,
    podiumUrl:
      patch.podiumUrl !== undefined
        ? clampStr(asString(patch.podiumUrl), VALIDATION_LIMITS.podiumUrlMax)
        : contactUid && !existing.podiumUrl
          ? podiumContactUrl(contactUid)
          : existing.podiumUrl,
    podiumConversationUid:
      patch.podiumConversationUid !== undefined
        ? clampStr(asString(patch.podiumConversationUid), 80)
        : existing.podiumConversationUid,
    salesRep: patch.salesRep !== undefined ? clampStr(asString(patch.salesRep), 80) : existing.salesRep,
    notes: patch.notes !== undefined ? clampStr(asString(patch.notes), 4000) : existing.notes,
    systemSummary:
      patch.systemSummary !== undefined ? clampStr(asString(patch.systemSummary), 4000) : existing.systemSummary,
    expirationDate:
      patch.expirationDate !== undefined
        ? clampDateStr(asString(patch.expirationDate))
        : existing.expirationDate,
    recommendedTier,
    tiers: patch.tiers !== undefined ? sanitizeTiers(patch.tiers, recommendedTier) : existing.tiers,
    acceptedTier: existing.acceptedTier,
    acceptedAt: existing.acceptedAt,
    acceptedNote: existing.acceptedNote,
  };
  if (next.status !== 'Accepted') {
    next.acceptedTier = '';
    next.acceptedAt = '';
    next.acceptedNote = '';
  }
  return persistEstimate(next);
}

function estimateHasStoredAcceptance(estimate: HvacEstimate): boolean {
  return Boolean(estimate.acceptedTier || estimate.acceptedAt || estimate.acceptedNote);
}

function unsellEstimateRecord(estimate: HvacEstimate): HvacEstimate {
  return persistEstimate({
    ...estimate,
    status: 'Sent',
    acceptedTier: '',
    acceptedAt: '',
    acceptedNote: '',
  });
}

function reopenAcceptedEstimateForEmail(estimate: HvacEstimate): HvacEstimate {
  if (estimate.status !== 'Accepted' && !estimateHasStoredAcceptance(estimate)) return estimate;
  return unsellEstimateRecord(estimate);
}

function statusFromEstimatePatch(existing: EstimateStatus, requested: EstimateStatus): EstimateStatus {
  if (requested === 'Accepted' && existing !== 'Accepted') return existing;
  return requested;
}

function addressFromHydratedContact(hit: CustomerSearchHit | null): string {
  if (!hit) return '';
  const properties = (hit.properties || []).filter((property) => property.address.trim());
  if (properties.length === 1) return properties[0]?.address || '';
  if (properties.length > 1) return '';
  return hit.customerAddress.trim();
}

async function fillBlankEstimateAddress(estimate: HvacEstimate): Promise<HvacEstimate> {
  if (estimate.customerAddress.trim()) return estimate;
  const contactUid = estimate.podiumContactUid.trim();
  if (!contactUid) return estimate;
  try {
    const hydrated = await hydratePodiumContactByUid(contactUid, {
      phone: estimate.customerPhone,
      email: estimate.customerEmail,
      conversationUid: estimate.podiumConversationUid,
    });
    const address = clampStr(addressFromHydratedContact(hydrated), VALIDATION_LIMITS.addressMax);
    if (!address) return estimate;
    return persistEstimate({
      ...estimate,
      customerAddress: address,
    });
  } catch (err) {
    console.warn('Estimate address hydrate skipped:', err instanceof Error ? err.message : err);
    return estimate;
  }
}

function publicEstimateView(estimate: HvacEstimate) {
  return {
    estimateNumber: estimate.estimateNumber,
    status: estimate.status,
    customerName: estimate.customerName,
    customerPhone: estimate.customerPhone,
    customerEmail: estimate.customerEmail,
    customerAddress: estimate.customerAddress,
    salesRep: estimate.salesRep,
    notes: estimate.notes,
    expirationDate: estimate.expirationDate,
    recommendedTier: estimate.recommendedTier,
    tiers: estimate.tiers,
    acceptedTier: estimate.acceptedTier,
    acceptedAt: estimate.acceptedAt,
    acceptedNote: estimate.acceptedNote,
    companyName: 'Monomoy Mechanical',
    createdAt: estimate.createdAt,
    financingApplyUrl: getFinancingApplyUrl(),
  };
}

function firstFilled(...values: unknown[]): string {
  for (const value of values) {
    const text = asString(value).trim();
    if (text) return text;
  }
  return '';
}

function phoneDigits(value: string): string {
  const digits = sanitizePhoneDisplay(value).replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

function leadToCustomer(id: string, data: JsonRecord, source: string): CustomerSearchHit | null {
  const customerName = clampStr(firstFilled(data.customerName, data.name), VALIDATION_LIMITS.nameMax);
  if (!customerName) return null;
  const podiumContactUid = clampStr(firstFilled(data.podiumContactUid, data.contactUid), 80);
  const storedUrl = clampStr(
    firstFilled(data.podiumUrl, data.podiumPageUrl, data.estimatePageUrl, data.serviceTitanUrl),
    VALIDATION_LIMITS.podiumUrlMax
  );
  return {
    id,
    customerName,
    customerPhone: clampPhone(firstFilled(data.customerPhone, data.phone), VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(firstFilled(data.customerEmail, data.email), VALIDATION_LIMITS.emailMax),
    customerAddress: clampStr(
      firstFilled(data.address, data.customerAddress, data.streetAddress),
      VALIDATION_LIMITS.addressMax
    ),
    podiumContactUid,
    podiumUrl: storedUrl || podiumContactUrl(podiumContactUid),
    properties: parseStoredProperties(data.podiumProperties).map((property) => ({
      uid: property.uid,
      name: property.name,
      address: property.address,
    })),
    source,
  };
}

function collectCustomerHits(): Array<CustomerSearchHit & { recencyMs: number }> {
  const hits: Array<CustomerSearchHit & { recencyMs: number }> = [];
  for (const row of listDocs('salesLeads')) {
    if (!isSearchablePodiumCustomer(row.data)) continue;
    const hit = leadToCustomer(row.id, row.data, 'Podium / Sales');
    if (hit) hits.push({ ...hit, recencyMs: localLeadRecencyMs(row.data) });
  }
  return hits;
}

function stripCustomerHitRecency(hit: CustomerSearchHit & { recencyMs?: number }): CustomerSearchHit {
  const { recencyMs: _recencyMs, ...rest } = hit;
  return rest;
}

function sortCustomerHitsNewestFirst(
  hits: Array<CustomerSearchHit & { recencyMs?: number }>
): Array<CustomerSearchHit & { recencyMs?: number }> {
  return [...hits].sort((left, right) => {
    const recency = Number(right.recencyMs || 0) - Number(left.recencyMs || 0);
    if (recency !== 0) return recency;
    return left.customerName.localeCompare(right.customerName);
  });
}

function mergeCustomerHits(hits: CustomerSearchHit[]): CustomerSearchHit[] {
  return mergeCustomerSearchHits(hits);
}

function customerMatchesQuery(hit: CustomerSearchHit, query: string): boolean {
  if (!query) return true;
  const haystack = [
    hit.customerName,
    hit.customerPhone,
    hit.customerEmail,
    hit.customerAddress,
    hit.podiumContactUid,
  ].join(' ');
  if (contactTextMatchesQuery(haystack, query)) return true;
  const digits = phoneDigits(query);
  return Boolean(digits && phoneDigits(hit.customerPhone).includes(digits));
}

function mergedEstimateCustomersNewestFirst(): Array<CustomerSearchHit & { recencyMs?: number }> {
  return sortCustomerHitsNewestFirst(mergeCustomerHits(collectCustomerHits()));
}

function mappedLiveContactToHit(contact: Record<string, unknown>, leadId: string): CustomerSearchHit | null {
  const mapped = contactFromUnknown(contact);
  const customerName = clampStr(mapped.name, VALIDATION_LIMITS.nameMax);
  if (!customerName && !mapped.phone && !mapped.email && !mapped.uid) return null;
  return {
    id: leadId,
    customerName: customerName || mapped.phone || mapped.email || 'Podium contact',
    customerPhone: clampPhone(mapped.phone, VALIDATION_LIMITS.phoneMax),
    customerEmail: clampStr(mapped.email, VALIDATION_LIMITS.emailMax),
    customerAddress: clampStr(mapped.address, VALIDATION_LIMITS.addressMax),
    podiumContactUid: clampStr(mapped.uid, 80),
    podiumUrl: podiumContactUrl(mapped.uid),
    properties: mapped.properties.map((property) => ({
      uid: property.uid,
      name: property.name,
      address: property.address,
    })),
    source: 'Podium live',
  };
}

export async function searchCustomers(
  query: string,
  limit = PODIUM_CONTACT_SYNC_LIMIT
): Promise<CustomerSearchHit[]> {
  const q = query.trim().toLowerCase();
  const merged = mergedEstimateCustomersNewestFirst();
  const matched = q
    ? merged.filter((hit) => customerMatchesQuery(hit, q))
    : merged.slice(0, PODIUM_CONTACT_SYNC_LIMIT);
  const results: Array<CustomerSearchHit & { recencyMs?: number }> = [...matched];

  if (query.trim() && podiumQueryLooksLikeIdentifier(query)) {
    try {
      const live = await lookupPodiumContactByIdentifier(query);
      if (live) {
        const mappedName = asString(live.name);
        const mappedPhone = asString(live.phoneNumber || live.phone);
        const mappedEmail = asString(live.email);
        const mappedUid = asString(live.uid);
        const mappedAddress = asString(live.address);
        const mapped = contactFromUnknown(live);
        rememberCurrentPodiumContactUid(mapped.uid || mappedUid);
        const hydrated = mapped.uid || mappedUid ? await hydratePodiumContactByUid(mapped.uid || mappedUid) : null;
        const upserted = upsertLeadFromPodium({
          contactUid: mapped.uid || mappedUid,
          name: mapped.name || mappedName,
          phone: mapped.phone || mappedPhone,
          email: mapped.email || mappedEmail,
          address: hydrated?.customerAddress || mapped.address || mappedAddress,
          properties: hydrated?.properties || mapped.properties,
          note: 'Discovered via live Podium identifier lookup.',
          podiumRecencyMs: podiumRecordRecencyMs(live),
        });
        const liveHit = hydrated || mappedLiveContactToHit(live, upserted.leadId || mapped.uid || mappedUid);
        if (liveHit) {
          const alreadyPresent = results.some(
            (hit) =>
              hit.id === liveHit.id ||
              (liveHit.podiumContactUid && hit.podiumContactUid === liveHit.podiumContactUid)
          );
          if (!alreadyPresent) results.unshift({ ...liveHit, recencyMs: Date.now() });
        }
      }
    } catch (err) {
      console.warn('Estimate customer identifier lookup skipped:', err instanceof Error ? err.message : err);
    }
  }

  return sortCustomerHitsNewestFirst(results)
    .slice(0, Math.max(0, limit))
    .map(stripCustomerHitRecency);
}

export function findCustomerHitById(id: string): CustomerSearchHit | null {
  const collections: Array<{ name: 'salesLeads' | 'plumbingLeads' | 'installJobs'; source: string }> = [
    { name: 'salesLeads', source: 'Podium / Sales' },
    { name: 'plumbingLeads', source: 'Plumbing' },
    { name: 'installJobs', source: 'Install' },
  ];
  for (const collection of collections) {
    const data = getDoc(collection.name, id);
    if (!data) continue;
    if (collection.name === 'salesLeads' && !isSearchablePodiumCustomer(data) && String(data.podiumContactUid || '')) {
      return null;
    }
    const hit = leadToCustomer(id, data, collection.source);
    if (!hit) return null;
    return (
      mergeCustomerHits(collectCustomerHits()).find(
        (item) =>
          item.id === hit.id ||
          (hit.podiumContactUid && item.podiumContactUid === hit.podiumContactUid) ||
          (phoneDigits(hit.customerPhone) && phoneDigits(item.customerPhone) === phoneDigits(hit.customerPhone)) ||
          (hit.customerEmail && item.customerEmail.toLowerCase() === hit.customerEmail.toLowerCase())
      ) || hit
    );
  }
  return null;
}

function parseCsv(text: string): JsonRecord[] {
  const rows: string[][] = [];
  let current = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(current);
      current = '';
    } else if (ch === '\n') {
      row.push(current);
      rows.push(row);
      row = [];
      current = '';
    } else if (ch !== '\r') {
      current += ch;
    }
  }
  if (current || row.length) {
    row.push(current);
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.trim().toLowerCase().replace(/[^a-z0-9]+/g, ''));
  return rows.slice(1).flatMap((cols) => {
    if (cols.every((col) => !col.trim())) return [];
    const rec: JsonRecord = {};
    headers.forEach((header, index) => {
      rec[header] = cols[index] ?? '';
    });
    return [rec];
  });
}

function normalizeImportRecord(raw: JsonRecord): JsonRecord {
  const lower: JsonRecord = {};
  for (const [key, value] of Object.entries(raw)) {
    lower[key.toLowerCase().replace(/[^a-z0-9]+/g, '')] = value;
  }
  return {
    uid: lower.uid || lower.podiumuid || lower.productuid || '',
    xid: lower.xid || lower.sku || lower.externalid || '',
    name: lower.name || lower.item || lower.product || lower.title || '',
    description: lower.description || lower.desc || lower.details || '',
    price: lower.price || lower.unitprice || lower.amount || 0,
    images: lower.images || lower.image || lower.imageurl || '',
    category: lower.category || lower.type || '',
  };
}

function upsertImportedItem(raw: JsonRecord, source: string): PricebookItemRow | null {
  const mapped = normalizeImportRecord(raw);
  const name = clampStr(asString(mapped.name), 160);
  if (!name) return null;
  const uid = clampStr(asString(mapped.uid), 80);
  const existing = uid ? getPricebookItemByPodiumUid(uid) : null;
  const ts = nowIso();
  const item: PricebookItemRow = {
    id: existing?.id || (uid ? `pb_${uid}` : makeDocId('pb')),
    uid,
    xid: clampStr(asString(mapped.xid), 80),
    name,
    description: clampStr(asString(mapped.description), 2000),
    price: clampMoney(mapped.price),
    images: sanitizeImages(mapped.images),
    category: clampStr(asString(mapped.category), 80),
    source,
    archived: false,
    createdAt: existing?.createdAt || ts,
    updatedAt: ts,
  };
  return upsertPricebookItem(item);
}

export function isPublicEstimatePath(pathname: string): boolean {
  return pathname.startsWith('/public/estimates/');
}

export function registerEstimateRoutes(app: Express): void {
  app.get('/api/company-emails', async (req, res) => {
    try {
      res.json(await loadCompanyEmailDirectory(req));
    } catch (err) {
      sendError(res, 502, err instanceof Error ? err.message : 'Unable to load company email addresses.');
    }
  });

  app.get('/api/customers/search', async (req, res) => {
    const q = asString(req.query.q);
    try {
      res.json({ customers: await searchCustomers(q, PODIUM_CONTACT_SYNC_LIMIT) });
    } catch (err) {
      sendError(res, 502, err instanceof Error ? err.message : 'Customer search failed.');
    }
  });

  app.post('/api/customers/hydrate', async (req, res) => {
    const body = asRecord(req.body);
    const id = clampStr(asString(body.id), 80);
    if (!id) {
      sendError(res, 400, 'Customer id is required.');
      return;
    }
    try {
      await hydrateStoredLeadFromPodium(id);
    } catch (err) {
      console.warn('Customer hydrate from Podium skipped:', err instanceof Error ? err.message : err);
    }
    const customer = findCustomerHitById(id);
    if (!customer) {
      sendError(res, 404, 'Customer was not found.');
      return;
    }
    res.json({ customer: stripCustomerHitRecency(customer) });
  });

  const sendPricebookSearch = (req: Request, res: Response, forcePaged: boolean) => {
    const includeArchived = asString(req.query.includeArchived) === '1';
    const q = asString(req.query.q).trim();
    const category = asString(req.query.category).trim();
    const limitRaw = asString(req.query.limit);
    const offsetRaw = asString(req.query.offset);
    const paged = forcePaged || Boolean(limitRaw || offsetRaw || category);
    if (!paged) {
      const items = listPricebookItems(includeArchived)
        .filter((item) => {
          if (!q) return true;
          return [item.name, item.description, item.category, item.xid, item.uid]
            .join(' ')
            .toLowerCase()
            .includes(q.toLowerCase());
        })
        .map(mapPricebook);
      res.json({
        items,
        count: countPricebookItems(false),
        total: items.length,
        lastSyncAt: getMeta('pricebook_last_sync_at') || null,
        lastSyncError: getMeta('pricebook_last_sync_error') || null,
        lastSyncCount: Number(getMeta('pricebook_last_sync_count') || '0') || 0,
      });
      return;
    }
    const limit = Math.max(1, Math.min(200, Number(limitRaw) || 50));
    const offset = Math.max(0, Number(offsetRaw) || 0);
    const result = searchPricebookItems({
      q,
      category,
      includeArchived,
      limit,
      offset,
    });
    res.json({
      items: result.items.map(mapPricebook),
      count: countPricebookItems(false),
      total: result.total,
      categories: result.categories,
      limit,
      offset,
      lastSyncAt: getMeta('pricebook_last_sync_at') || null,
      lastSyncError: getMeta('pricebook_last_sync_error') || null,
      lastSyncCount: Number(getMeta('pricebook_last_sync_count') || '0') || 0,
    });
  };

  app.get('/api/pricebook/search', (req, res) => {
    sendPricebookSearch(req, res, true);
  });

  app.get('/api/pricebook', (req, res) => {
    sendPricebookSearch(req, res, false);
  });

  app.post('/api/pricebook', (req, res) => {
    const body = asRecord(req.body);
    const name = clampStr(asString(body.name), 160);
    if (!name) {
      sendError(res, 400, 'Pricebook item name is required.');
      return;
    }
    const ts = nowIso();
    const item = upsertPricebookItem({
      id: makeDocId('pb'),
      uid: clampStr(asString(body.uid), 80),
      xid: clampStr(asString(body.xid), 80),
      name,
      description: clampStr(asString(body.description), 2000),
      price: clampMoney(body.price),
      images: sanitizeImages(body.images),
      category: clampStr(asString(body.category), 80),
      source: 'manual',
      archived: false,
      createdAt: ts,
      updatedAt: ts,
    });
    res.json({ item: mapPricebook(item) });
  });

  app.patch('/api/pricebook/:id', (req, res) => {
    const existing = getPricebookItem(req.params.id);
    if (!existing) {
      sendError(res, 404, 'Pricebook item not found.');
      return;
    }
    const body = asRecord(req.body);
    const next = upsertPricebookItem({
      ...existing,
      uid: body.uid !== undefined ? clampStr(asString(body.uid), 80) : existing.uid,
      xid: body.xid !== undefined ? clampStr(asString(body.xid), 80) : existing.xid,
      name: body.name !== undefined ? clampStr(asString(body.name), 160) || existing.name : existing.name,
      description:
        body.description !== undefined ? clampStr(asString(body.description), 2000) : existing.description,
      price: body.price !== undefined ? clampMoney(body.price) : existing.price,
      images: body.images !== undefined ? sanitizeImages(body.images) : existing.images,
      category: body.category !== undefined ? clampStr(asString(body.category), 80) : existing.category,
      archived: body.archived !== undefined ? Boolean(body.archived) : existing.archived,
      source: existing.source === 'podium' && body.source !== 'podium' ? existing.source : existing.source,
      updatedAt: nowIso(),
    });
    res.json({ item: mapPricebook(next) });
  });

  app.delete('/api/pricebook/:id', (req, res) => {
    const existing = getPricebookItem(req.params.id);
    if (!existing) {
      sendError(res, 404, 'Pricebook item not found.');
      return;
    }
    const next = upsertPricebookItem({ ...existing, archived: true, updatedAt: nowIso() });
    res.json({ item: mapPricebook(next) });
  });

  app.post('/api/pricebook/import', (req, res) => {
    const body = asRecord(req.body);
    let records: JsonRecord[] = [];
    if (Array.isArray(body.items)) {
      records = body.items.map(asRecord);
    } else if (typeof body.json === 'string' && body.json.trim()) {
      try {
        const parsed: unknown = JSON.parse(body.json);
        records = Array.isArray(parsed)
          ? parsed.map(asRecord)
          : Array.isArray(asRecord(parsed).items)
            ? (asRecord(parsed).items as unknown[]).map(asRecord)
            : [];
      } catch {
        sendError(res, 400, 'JSON import must be an array of items or { items: [...] }.');
        return;
      }
    } else if (typeof body.csv === 'string' && body.csv.trim()) {
      records = parseCsv(body.csv);
    } else {
      sendError(res, 400, 'Provide CSV text, JSON text, or an items array to import.');
      return;
    }
    let imported = 0;
    let skipped = 0;
    for (const record of records.slice(0, 2000)) {
      const saved = upsertImportedItem(record, 'import');
      if (saved) imported += 1;
      else skipped += 1;
    }
    res.json({ ok: true, imported, skipped, count: countPricebookItems(false) });
  });

  app.post('/api/podium/sync-products', async (_req, res) => {
    try {
      const result = await syncPodiumProducts();
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Podium product sync failed.';
      setMeta('pricebook_last_sync_error', message.slice(0, 400));
      sendError(res, 502, message);
    }
  });

  app.get('/api/estimates', (req, res) => {
    const q = asString(req.query.q).trim().toLowerCase();
    const status = asString(req.query.status).trim();
    const estimates = listEstimates()
      .map(hydrateEstimate)
      .filter((estimate) => {
        if (status && estimate.status !== status) return false;
        if (!q) return true;
        return searchTextFor(estimate).includes(q);
      });
    res.json({ estimates });
  });

  app.post('/api/estimates/podium-contact-check', async (req, res) => {
    const body = asRecord(req.body);
    const result = await checkEstimateAgainstSelectedPodiumContact({
      customerName: clampStr(asString(body.customerName), VALIDATION_LIMITS.nameMax),
      customerPhone: clampPhone(asString(body.customerPhone), VALIDATION_LIMITS.phoneMax),
      podiumContactUid: clampStr(asString(body.podiumContactUid), 80),
    });
    res.json(result);
  });

  app.post('/api/estimates', async (req, res) => {
    const body = asRecord(req.body);
    const estimate = createEstimate(body, actorName(req));
    res.json({
      estimate: await syncPersistedEstimate(
        estimate,
        'created',
        req,
        actorName(req),
        Boolean(body.confirmPodiumContactMismatch)
      ),
    });
  });

  app.get('/api/estimates/:id', async (req, res) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    res.json({ estimate: await fillBlankEstimateAddress(hydrateEstimate(row)) });
  });

  app.patch('/api/estimates/:id', async (req, res) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    const body = asRecord(req.body);
    const estimate = applyEstimatePatch(hydrateEstimate(row), body);
    res.json({
      estimate: await syncPersistedEstimate(
        estimate,
        'saved',
        req,
        actorName(req),
        Boolean(body.confirmPodiumContactMismatch)
      ),
    });
  });

  app.post('/api/estimates/:id/sync-podium-profile', async (req, res) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    const estimate = hydrateEstimate(row);
    res.json({
      estimate: await syncPersistedEstimate(estimate, 'resync', req, actorName(req)),
    });
  });

  app.post('/api/estimates/:id/unsell', async (req, res) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    const estimate = hydrateEstimate(row);
    if (estimate.status !== 'Accepted' && !estimateHasStoredAcceptance(estimate)) {
      sendError(res, 400, 'Only an accepted estimate can be unsold.');
      return;
    }
    const unsold = unsellEstimateRecord(estimate);
    res.json({
      estimate: await syncPersistedEstimate(unsold, 'unsold', req, actorName(req)),
    });
  });

  app.post('/api/estimates/:id/duplicate', async (req, res) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    const source = hydrateEstimate(row);
    const copy = createEstimate(
      {
        ...source,
        customerName: source.customerName,
        status: 'Draft',
      },
      source.salesRep || actorName(req)
    );
    const duplicated = persistEstimate({
      ...copy,
      customerName: source.customerName,
      customerPhone: source.customerPhone,
      customerEmail: source.customerEmail,
      customerAddress: source.customerAddress,
      podiumContactUid: source.podiumContactUid,
      podiumUrl: source.podiumUrl,
      podiumConversationUid: source.podiumConversationUid,
      podiumEstimateSyncedAt: '',
      podiumNotePostedAt: '',
      podiumSyncStatus: '',
      podiumSyncError: '',
      salesRep: source.salesRep,
      notes: source.notes,
      systemSummary: source.systemSummary || '',
      expirationDate: source.expirationDate,
      recommendedTier: source.recommendedTier,
      tiers: source.tiers.map((tier) => ({
        ...tier,
        lineItems: tier.lineItems.map((item) => ({ ...item, id: makeDocId('line') })),
      })),
      status: 'Draft',
      acceptedTier: '',
      acceptedAt: '',
      acceptedNote: '',
      sentAt: '',
      emailedAt: '',
      emailedTo: '',
      emailSendCount: 0,
      emailHistory: [],
    });
    res.json({ estimate: await syncPersistedEstimate(duplicated, 'created', req, actorName(req)) });
  });

  app.delete('/api/estimates/:id', (req, res) => {
    if (!deleteEstimate(req.params.id)) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/estimates/:id/send-email', async (req, res) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    const estimate = hydrateEstimate(row);
    const body = asRecord(req.body);
    const to = clampStr(asString(body.to) || estimate.customerEmail, VALIDATION_LIMITS.emailMax);
    const ccRaw = clampStr(asString(body.cc), 2000);
    const ccFromArray = Array.isArray(body.ccEmails)
      ? body.ccEmails.map((item) => clampStr(asString(item), VALIDATION_LIMITS.emailMax)).filter(Boolean)
      : [];
    const ccList = mergeEmailRecipients(parseEmailList(ccRaw), ccFromArray);
    const subject =
      clampStr(asString(body.subject), 180) || defaultEstimateEmailSubject(estimate.estimateNumber);
    const personalNote = clampStr(asString(body.personalNote), 2000);
    if (!isValidEmail(to)) {
      sendError(res, 400, 'Enter a valid customer email address before sending.');
      return;
    }
    if (ccList.some((item) => !isValidEmail(item))) {
      sendError(res, 400, 'Enter a valid CC email address, or leave CC blank.');
      return;
    }
    const estimateForSend = await fillBlankEstimateAddress(
      body.systemSummary !== undefined
        ? persistEstimate({
            ...estimate,
            systemSummary: clampStr(asString(body.systemSummary), 4000),
          })
        : estimate
    );
    try {
      const sent = await sendFormattedEstimateEmail({
        estimate: estimateForSend,
        req,
        to,
        ccList,
        subject,
        personalNote,
      });
      res.json({
        ok: true,
        estimate: sent.estimate,
        from: sent.from,
        to: sent.to,
        savedToSentItems: true,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to send the estimate email.';
      const status = /not configured|Connect Microsoft 365/i.test(message) ? 400 : 502;
      sendError(res, status, message);
    }
  });

  const sendEstimateViaPodium = async (req: Request, res: Response) => {
    const row = getEstimate(req.params.id);
    if (!row) {
      sendError(res, 404, 'Estimate not found.');
      return;
    }
    const estimate = hydrateEstimate(row);
    const body = asRecord(req.body);
    const message = clampStr(asString(body.message), 1600);
    const phone = clampPhone(asString(body.phone) || estimate.customerPhone, VALIDATION_LIMITS.phoneMax);
    const email = clampStr(asString(body.email) || estimate.customerEmail, VALIDATION_LIMITS.emailMax);
    const channel = resolvePodiumSendChannel(body.channel, phone, email);
    if (channel === 'phone') {
      if (!message) {
        sendError(res, 400, 'Message text is required.');
        return;
      }
      const normalizedPhone = normalizePhoneForPodium(phone);
      if (!normalizedPhone) {
        sendError(res, 400, 'Add a valid customer phone number before sending a Podium text.');
        return;
      }
    } else if (!isValidEmailAddress(email)) {
      sendError(res, 400, 'Add a valid customer email before sending the formatted estimate.');
      return;
    }
    if (channel === 'email') {
      try {
        const sent = await sendFormattedEstimateEmail({
          estimate: {
            ...estimate,
            customerPhone: phone || estimate.customerPhone,
            customerEmail: email || estimate.customerEmail,
          },
          req,
          to: email,
          personalNote: personalNoteForFormattedEmail(message),
        });
        res.json({
          ok: true,
          estimate: sent.estimate,
          channel: 'email',
          delivery: 'microsoft365',
          from: sent.from,
          to: sent.to,
        });
      } catch (err) {
        const sendMessage = err instanceof Error ? err.message : 'Unable to send the formatted estimate email.';
        const status = /not configured|Connect Microsoft 365/i.test(sendMessage) ? 400 : 502;
        sendError(
          res,
          status,
          /Connect Microsoft 365|not configured/i.test(sendMessage)
            ? `${sendMessage} Podium email can only send a plain-text message, so estimate emails go through Microsoft 365.`
            : sendMessage
        );
      }
      return;
    }
    try {
      const sent = await sendPodiumEstimateMessage({
        body: message,
        contactName: estimate.customerName,
        phone,
        email,
        channel,
        locationUid: await resolvePodiumLocationUid(),
      });
      const next = persistEstimate({
        ...estimate,
        customerPhone: phone || estimate.customerPhone,
        customerEmail: email || estimate.customerEmail,
        status: estimate.status === 'Accepted' ? 'Accepted' : 'Sent',
        sentAt: nowIso(),
      });
      res.json({
        ok: true,
        estimate: await syncPersistedEstimate(next, 'sent_podium', req, actorName(req)),
        podium: sent,
        channel,
      });
    } catch (err) {
      if (err instanceof PodiumSendError) {
        res.status(err.status).json({
          error: err.message,
          optedOut: err.optedOut,
          channel: err.channel,
          identifier: err.identifier,
        });
        return;
      }
      sendError(res, 502, err instanceof Error ? err.message : 'Unable to send the estimate through Podium.');
    }
  };

  app.post('/api/estimates/:id/send', sendEstimateViaPodium);
  app.post('/api/estimates/:id/send-podium', sendEstimateViaPodium);

  app.get('/api/public/estimates/:shareToken', async (req, res) => {
    const row = getEstimateByShareToken(req.params.shareToken);
    if (!row) {
      sendError(res, 404, 'This estimate link is invalid or has expired.');
      return;
    }
    res.json({ estimate: publicEstimateView(await fillBlankEstimateAddress(hydrateEstimate(row))) });
  });

  app.post('/api/public/estimates/:shareToken/approve', async (req, res) => {
    const row = getEstimateByShareToken(req.params.shareToken);
    if (!row) {
      sendError(res, 404, 'This estimate link is invalid or has expired.');
      return;
    }
    const estimate = hydrateEstimate(row);
    if (estimate.status === 'Declined') {
      sendError(res, 400, 'This estimate is no longer available to approve.');
      return;
    }
    const body = asRecord(req.body);
    const tier = resolveTierKey(body.tier, estimate.tiers, estimate.recommendedTier);
    const next = persistEstimate({
      ...estimate,
      status: 'Accepted',
      acceptedTier: tier,
      acceptedAt: nowIso(),
      acceptedNote: clampStr(asString(body.note), 1000),
    });
    const synced = await syncPersistedEstimate(next, 'accepted', req, next.customerName || 'Customer');
    res.json({ ok: true, estimate: publicEstimateView(synced) });
  });
}

export { emptyLine };
