export const ESTIMATE_STATUSES = ['Draft', 'Sent', 'Accepted', 'Declined'] as const;
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];

export const ESTIMATE_TIER_KEYS = ['good', 'better', 'best'] as const;
export type DefaultEstimateTierKey = (typeof ESTIMATE_TIER_KEYS)[number];
export type EstimateTierKey = string;
export const MAX_ESTIMATE_OPTIONS = 8;

export type EstimateLineKind = 'item' | 'addon' | 'discount';

export interface EstimateLineItem {
  id: string;
  pricebookItemId: string;
  name: string;
  description: string;
  quantity: number;
  unitPrice: number;
  optional: boolean;
  selected: boolean;
  kind: EstimateLineKind;
}

export interface EstimateTier {
  key: EstimateTierKey;
  title: string;
  subtitle: string;
  summary: string;
  recommended: boolean;
  lineItems: EstimateLineItem[];
}

export interface HvacEstimate {
  id: string;
  shareToken: string;
  estimateNumber: string;
  status: EstimateStatus;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerAddress: string;
  podiumContactUid: string;
  podiumUrl: string;
  podiumConversationUid: string;
  podiumEstimateSyncedAt: string;
  podiumNotePostedAt: string;
  podiumSyncStatus: string;
  podiumSyncError: string;
  podiumContactMismatchConfirmedUid: string;
  salesRep: string;
  notes: string;
  systemSummary?: string;
  expirationDate: string;
  recommendedTier: EstimateTierKey;
  tiers: EstimateTier[];
  acceptedTier: EstimateTierKey | '';
  acceptedAt: string;
  acceptedNote: string;
  sentAt: string;
  emailedAt: string;
  emailedTo: string;
  emailSendCount: number;
  emailHistory: Array<{
    at: string;
    to: string;
    cc: string;
    subject: string;
    from: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface PricebookItem {
  id: string;
  uid: string;
  xid: string;
  name: string;
  description: string;
  price: number;
  images: string[];
  category: string;
  source: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerPropertyHit {
  uid: string;
  name: string;
  address: string;
}

export interface CustomerSearchHit {
  id: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerAddress: string;
  podiumContactUid: string;
  podiumUrl: string;
  source: string;
  properties?: CustomerPropertyHit[];
}

export const DEFAULT_TIER_COPY: Record<
  DefaultEstimateTierKey,
  { title: string; subtitle: string; summary: string }
> = {
  good: {
    title: 'Good',
    subtitle: '',
    summary: '',
  },
  better: {
    title: 'Better',
    subtitle: '',
    summary: '',
  },
  best: {
    title: 'Best',
    subtitle: '',
    summary: '',
  },
};
