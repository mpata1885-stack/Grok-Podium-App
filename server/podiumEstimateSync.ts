import type { EstimateTier, EstimateTierKey, HvacEstimate } from '../src/types/estimates.ts';
import { formatMoney, recommendedTierOf, tierTotal } from '../src/utils/estimateMath.ts';
import { sanitizePhoneDisplay } from '../src/utils/phone.ts';
import {
  BLOCKED_PODIUM_RECONNECT_ERROR,
  createPodiumConversationNote,
  fetchPodiumContactSnapshot,
  isCurrentPodiumLocationBlocked,
  isPodiumSessionConnected,
  resolvePodiumConversationUid,
  updatePodiumContactEstimateAttributes,
} from './podium.ts';
import { checkEstimateAgainstSelectedPodiumContact } from './podiumContactLookup.ts';
import { isBlockedPodiumLocation } from './podiumLocationGuard.ts';
import { clampStr, nowIso } from './sanitize.ts';
import { getEstimate, listDocs, putEstimate, type EstimateRow } from './store.ts';

export type EstimatePodiumSyncEvent =
  | 'created'
  | 'saved'
  | 'sent_email'
  | 'sent_podium'
  | 'accepted'
  | 'unsold'
  | 'resync';

export interface EstimatePodiumSyncOptions {
  event: EstimatePodiumSyncEvent;
  baseUrl: string;
  senderName?: string;
  confirmPodiumContactMismatch?: boolean;
}

type JsonRecord = Record<string, unknown>;

function asString(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function phoneDigits(value: string): string {
  const digits = sanitizePhoneDisplay(value).replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

function hostedEstimateUrl(baseUrl: string, shareToken: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/estimate/${shareToken}`;
}

export function approvedEstimatePriceValue(estimate: HvacEstimate): string {
  if (estimate.status !== 'Accepted' || !estimate.acceptedTier) return '';
  const accepted = estimate.tiers.find((tier) => tier.key === estimate.acceptedTier);
  if (!accepted) return '';
  return tierTotal(accepted).toFixed(2);
}

function signerNameFromNote(note: string, fallback: string): string {
  const match = note.match(/Signed by:\s*(.+)/i);
  const signed = match?.[1]?.split('\n')[0]?.trim() || '';
  return signed || fallback || 'Customer';
}

function optionLine(tier: EstimateTier, recommended: boolean): string {
  const title = tier.title || tier.key;
  const marker = recommended ? ' (Recommended)' : '';
  return `${title}${marker}: ${formatMoney(tierTotal(tier))}`;
}

export function formatEstimateSentNote(estimate: HvacEstimate, channel: 'email' | 'podium', estimateUrl: string): string {
  const recommended = recommendedTierOf(estimate);
  const status = channel === 'email' ? 'Sent via Email' : 'Sent via Podium';
  const options = estimate.tiers.map((tier) => optionLine(tier, tier.key === recommended)).join('\n');
  return [
    `Estimate ${estimate.estimateNumber} sent.`,
    `Status: ${status}`,
    options,
    `View estimate: ${estimateUrl}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatEstimateAcceptedNote(estimate: HvacEstimate, estimateUrl: string): string {
  const acceptedKey = (estimate.acceptedTier || recommendedTierOf(estimate)) as EstimateTierKey;
  const accepted = estimate.tiers.find((tier) => tier.key === acceptedKey);
  const title = accepted?.title || acceptedKey;
  const total = accepted ? formatMoney(tierTotal(accepted)) : '';
  const signer = signerNameFromNote(estimate.acceptedNote, estimate.customerName);
  return [
    `Estimate ${estimate.estimateNumber} accepted.`,
    `Accepted option: ${title}${total ? ` — ${total}` : ''}`,
    `Signed by: ${signer}`,
    estimate.acceptedAt ? `Signed at: ${estimate.acceptedAt}` : '',
    `View estimate: ${estimateUrl}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatEstimateUnsoldNote(estimate: HvacEstimate, estimateUrl: string): string {
  return [
    `Estimate ${estimate.estimateNumber} unsold.`,
    'Status: Sent',
    'The previous customer signature and accepted option were cleared.',
    `View estimate: ${estimateUrl}`,
  ].join('\n');
}

function matchLeadForEstimate(estimate: HvacEstimate): JsonRecord | null {
  const collections: Array<'salesLeads' | 'plumbingLeads'> = ['salesLeads', 'plumbingLeads'];
  const contactUid = estimate.podiumContactUid.trim();
  const phone = phoneDigits(estimate.customerPhone);
  const email = estimate.customerEmail.trim().toLowerCase();
  for (const collection of collections) {
    const rows = listDocs(collection);
    if (contactUid) {
      const byUid = rows.find((row) => String(row.data.podiumContactUid || '') === contactUid);
      if (byUid) return byUid.data;
      continue;
    }
    if (phone) {
      const byPhone = rows.find((row) => phoneDigits(String(row.data.customerPhone || row.data.phone || '')) === phone);
      if (byPhone) return byPhone.data;
    }
    if (email) {
      const byEmail = rows.find(
        (row) => String(row.data.customerEmail || row.data.email || '').trim().toLowerCase() === email
      );
      if (byEmail) return byEmail.data;
    }
  }
  return null;
}

function persistSyncFields(estimate: HvacEstimate, updates: Partial<HvacEstimate>): HvacEstimate {
  const row = getEstimate(estimate.id);
  if (!row) return { ...estimate, ...updates };
  const nextData = {
    ...row.data,
    ...estimate,
    ...updates,
    updatedAt: nowIso(),
  };
  const nextRow: EstimateRow = {
    ...row,
    status: String(nextData.status || row.status),
    customerName: String(nextData.customerName || row.customerName),
    data: nextData,
    updatedAt: String(nextData.updatedAt),
  };
  putEstimate(nextRow);
  return { ...estimate, ...updates, updatedAt: String(nextData.updatedAt) };
}

function shouldPostNote(event: EstimatePodiumSyncEvent, estimate: HvacEstimate): boolean {
  if (event === 'sent_email' || event === 'sent_podium' || event === 'accepted' || event === 'unsold') {
    return true;
  }
  return event === 'resync' && estimate.status === 'Accepted';
}

export async function syncEstimateToPodiumBestEffort(
  estimate: HvacEstimate,
  options: EstimatePodiumSyncOptions
): Promise<HvacEstimate> {
  try {
    return await syncEstimateToPodium(estimate, options);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Podium estimate sync failed.';
    console.warn('Podium estimate sync skipped:', message);
    return persistSyncFields(estimate, {
      podiumSyncStatus: 'error',
      podiumSyncError: clampStr(message, 300),
    });
  }
}

async function syncEstimateToPodium(
  estimate: HvacEstimate,
  options: EstimatePodiumSyncOptions
): Promise<HvacEstimate> {
  const lead = matchLeadForEstimate(estimate);
  const contactUid = clampStr(estimate.podiumContactUid || asString(lead?.podiumContactUid), 80);
  const conversationUidHint = clampStr(
    estimate.podiumConversationUid || asString(lead?.podiumConversationUid),
    80
  );
  if (!contactUid && !estimate.customerPhone && !estimate.customerEmail) {
    return persistSyncFields(estimate, {
      podiumSyncStatus: '',
      podiumSyncError: '',
    });
  }
  if (!contactUid) {
    return persistSyncFields(estimate, {
      podiumContactUid: estimate.podiumContactUid,
      podiumSyncStatus: 'skipped',
      podiumSyncError: 'No Podium contact is linked to this estimate.',
    });
  }
  if (!isPodiumSessionConnected()) {
    return persistSyncFields(estimate, {
      podiumContactUid: contactUid,
      podiumSyncStatus: 'skipped',
      podiumSyncError: 'Podium is not connected.',
    });
  }
  if (isCurrentPodiumLocationBlocked() || isBlockedPodiumLocation(asString(lead?.locationUid))) {
    return persistSyncFields(estimate, {
      podiumContactUid: contactUid,
      podiumSyncStatus: 'skipped',
      podiumSyncError: BLOCKED_PODIUM_RECONNECT_ERROR,
    });
  }

  const snapshot = await fetchPodiumContactSnapshot({
    contactUid,
    conversationUid: conversationUidHint,
    phone: estimate.customerPhone,
    email: estimate.customerEmail,
  });
  if (!snapshot?.uid) {
    return persistSyncFields(estimate, {
      podiumContactUid: contactUid,
      podiumSyncStatus: 'skipped',
      podiumSyncError: 'The linked Podium contact was not found. DispatchFlow will not write this estimate onto a different contact.',
    });
  }
  const resolvedContactUid = snapshot.uid;
  if (resolvedContactUid !== contactUid) {
    return persistSyncFields(estimate, {
      podiumContactUid: contactUid,
      podiumSyncStatus: 'skipped',
      podiumSyncError: 'Podium returned a different contact than the one selected on this estimate.',
    });
  }

  const mismatch = await checkEstimateAgainstSelectedPodiumContact({
    customerName: estimate.customerName,
    customerPhone: estimate.customerPhone,
    podiumContactUid: contactUid,
  });
  const mismatchConfirmed =
    Boolean(options.confirmPodiumContactMismatch) ||
    estimate.podiumContactMismatchConfirmedUid === contactUid;
  if (!mismatch.bothMatch && !mismatchConfirmed) {
    const contactLabel = mismatch.contact?.name || contactUid;
    return persistSyncFields(estimate, {
      podiumContactUid: contactUid,
      podiumContactMismatchConfirmedUid: '',
      podiumSyncStatus: 'skipped',
      podiumSyncError: clampStr(
        `Podium contact ${contactLabel} does not match this estimate's name and phone. Confirm the selected contact before syncing.`,
        300
      ),
    });
  }

  const estimateUrl = hostedEstimateUrl(options.baseUrl, estimate.shareToken);

  await updatePodiumContactEstimateAttributes({
    contactUid: resolvedContactUid,
    conversationUid: snapshot.conversationUid || conversationUidHint,
    phone: snapshot.phone || estimate.customerPhone,
    email: snapshot.email || estimate.customerEmail,
    latestEstimateNumber: estimate.estimateNumber,
    estimateStatus: estimate.status,
    estimateLink: estimateUrl,
    approvedEstimatePrice: approvedEstimatePriceValue(estimate),
  });

  const syncedAt = nowIso();
  let next = persistSyncFields(estimate, {
    podiumContactUid: resolvedContactUid,
    podiumConversationUid: snapshot?.conversationUid || conversationUidHint || '',
    podiumContactMismatchConfirmedUid: mismatch.bothMatch ? '' : contactUid,
    podiumEstimateSyncedAt: syncedAt,
    podiumSyncStatus: 'synced',
    podiumSyncError: '',
  });

  if (!shouldPostNote(options.event, next)) {
    return next;
  }

  const conversationUid = await resolvePodiumConversationUid({
    conversationUid: snapshot?.conversationUid || '',
    contactUid: resolvedContactUid,
  });
  if (!conversationUid) {
    return persistSyncFields(next, {
      podiumSyncStatus: 'partial',
      podiumSyncError: 'Podium profile updated. No conversation exists yet for an internal note.',
    });
  }

  const noteBody =
    options.event === 'accepted' || (options.event === 'resync' && next.status === 'Accepted')
      ? formatEstimateAcceptedNote(next, estimateUrl)
      : options.event === 'unsold'
        ? formatEstimateUnsoldNote(next, estimateUrl)
        : formatEstimateSentNote(next, options.event === 'sent_email' ? 'email' : 'podium', estimateUrl);
  await createPodiumConversationNote(
    conversationUid,
    noteBody,
    options.senderName || estimate.salesRep || 'Monomoy Mechanical'
  );
  return persistSyncFields(next, {
    podiumConversationUid: conversationUid,
    podiumNotePostedAt: nowIso(),
    podiumSyncStatus: 'synced',
    podiumSyncError: '',
  });
}
