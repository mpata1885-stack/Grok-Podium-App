import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import {
  checkEstimatePodiumContact,
  fetchPricebook,
  hydrateEstimateCustomer,
  hydratePodiumContact,
  searchEstimateCustomers,
  searchPodiumContacts,
  PodiumEstimateSendError,
  requestWorkspaceRefresh,
  sendEstimateViaPodium,
  syncEstimatePodiumProfile,
  syncPodiumNow,
  unsellEstimate,
  updateEstimate,
  type PodiumContactCheckResult,
} from '../dataClient';
import type {
  CustomerSearchHit,
  EstimateLineItem,
  EstimateTier,
  EstimateTierKey,
  HvacEstimate,
  PricebookItem,
} from '../types/estimates';
import { ESTIMATE_STATUSES } from '../types/estimates';
import { newDiscountLineDefaults } from '../utils/estimateDiscounts';
import { formatMoney, makeLineId, tierDiscountTotal, tierSubtotal, tierTotal } from '../utils/estimateMath';
import {
  addEstimateOption,
  canAddEstimateOption,
  canDeleteEstimateOption,
  estimateOptionsLabel,
  removeEstimateOption,
} from '../utils/estimateTiers';
import {
  defaultEstimateTierCollapseState,
  estimateTierGridTemplateColumns,
  pruneEstimateTierCollapseState,
  toggleEstimateTierCollapsed,
} from '../utils/estimateTierLayout';
import {
  isValidEmailAddress,
  normalizePhoneForPodium,
  resolvePodiumSendChannel,
  sanitizePhoneDisplay,
  type PodiumSendChannel,
} from '../utils/phone';
import { publicEstimateUrl } from '../utils/estimateUrls';
import { podiumContactUrl } from '../utils/podium';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { EmailEstimateModal, emailedBadgeLabel } from './EmailEstimateModal';
import { SortableEstimateLineItems } from './SortableEstimateLineItems';

interface EstimateBuilderProps {
  estimate: HvacEstimate;
  onBack: () => void;
  onSaved: (estimate: HvacEstimate) => void;
  onToast: (message: string) => void;
  onOpenIntegrations?: () => void;
}

function podiumSyncLabel(estimate: HvacEstimate): string {
  if (estimate.podiumSyncStatus === 'synced' && estimate.podiumNotePostedAt) {
    return 'Synced to Podium profile and conversation';
  }
  if (estimate.podiumSyncStatus === 'synced' && estimate.podiumEstimateSyncedAt) {
    return 'Synced to Podium profile';
  }
  if (estimate.podiumSyncStatus === 'partial') {
    return 'Synced to Podium profile';
  }
  if (estimate.podiumSyncStatus === 'error') {
    return 'Podium profile sync failed';
  }
  if (estimate.podiumSyncStatus === 'skipped' && estimate.podiumContactUid) {
    return 'Podium profile not updated';
  }
  return '';
}

export const EstimateBuilder: React.FC<EstimateBuilderProps> = ({
  estimate,
  onBack,
  onSaved,
  onToast,
  onOpenIntegrations,
}) => {
  const [draft, setDraft] = useState<HvacEstimate>(estimate);
  const [saving, setSaving] = useState(false);
  const [unselling, setUnselling] = useState(false);
  const [syncingPodiumProfile, setSyncingPodiumProfile] = useState(false);
  const [customerQuery, setCustomerQuery] = useState(estimate.customerName);
  const [customerHits, setCustomerHits] = useState<CustomerSearchHit[]>([]);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [searchingPodium, setSearchingPodium] = useState(false);
  const [syncingContacts, setSyncingContacts] = useState(false);
  const [pickerTier, setPickerTier] = useState<EstimateTierKey | null>(null);
  const [pricebookQuery, setPricebookQuery] = useState('');
  const [pricebookItems, setPricebookItems] = useState<PricebookItem[]>([]);
  const [pricebookTotal, setPricebookTotal] = useState(0);
  const [pricebookOffset, setPricebookOffset] = useState(0);
  const pricebookPageSize = 50;
  const [sendOpen, setSendOpen] = useState(false);
  const [sendMessage, setSendMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sendChannel, setSendChannel] = useState<PodiumSendChannel>('phone');
  const [sendError, setSendError] = useState('');
  const [sendOptedOut, setSendOptedOut] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [contactCheck, setContactCheck] = useState<PodiumContactCheckResult | null>(null);
  const [mismatchOpen, setMismatchOpen] = useState(false);
  const [pendingSave, setPendingSave] = useState<HvacEstimate | null>(null);
  const [propertyChoices, setPropertyChoices] = useState<Array<{ uid: string; name: string; address: string }>>([]);
  const [collapsedTiers, setCollapsedTiers] = useState(() => defaultEstimateTierCollapseState(estimate.tiers));

  const normalizedPhone = normalizePhoneForPodium(draft.customerPhone);
  const emailReady = isValidEmailAddress(draft.customerEmail);
  const smsReady = Boolean(normalizedPhone);

  useEffect(() => {
    setDraft(estimate);
    setCustomerQuery(estimate.customerName);
  }, [estimate]);

  useEffect(() => {
    setCollapsedTiers(defaultEstimateTierCollapseState(estimate.tiers));
  }, [estimate.id]);

  useEffect(() => {
    setCollapsedTiers((prev) => pruneEstimateTierCollapseState(prev, draft.tiers));
  }, [draft.tiers]);

  useEffect(() => {
    if (!draft.podiumContactUid.trim()) {
      setContactCheck(null);
      return;
    }
    let cancelled = false;
    const handle = window.setTimeout(() => {
      void checkEstimatePodiumContact({
        customerName: draft.customerName,
        customerPhone: draft.customerPhone,
        podiumContactUid: draft.podiumContactUid,
      })
        .then((result) => {
          if (!cancelled) setContactCheck(result);
        })
        .catch(() => {
          if (!cancelled) setContactCheck(null);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [draft.customerName, draft.customerPhone, draft.podiumContactUid]);

  useEffect(() => {
    if (!customerOpen) return;
    let cancelled = false;
    void searchEstimateCustomers(customerQuery)
      .then((hits) => {
        if (!cancelled) setCustomerHits(hits);
      })
      .catch(() => {
        if (!cancelled) setCustomerHits([]);
      });
    const identifierQuery = /@/.test(customerQuery) || customerQuery.replace(/\D+/g, '').length >= 7;
    if (!identifierQuery) {
      setSearchingPodium(false);
      return () => {
        cancelled = true;
      };
    }
    setSearchingPodium(true);
    const handle = window.setTimeout(() => {
      void searchPodiumContacts(customerQuery)
        .then((result) => {
          if (cancelled) return;
          setCustomerHits((prev) => {
            const merged = [...prev];
            for (const hit of result.customers) {
              const exists = merged.some(
                (item) =>
                  item.id === hit.id ||
                  (item.podiumContactUid && item.podiumContactUid === hit.podiumContactUid) ||
                  (item.customerPhone && item.customerPhone === hit.customerPhone)
              );
              if (!exists) merged.push(hit);
            }
            return merged.slice(0, 50);
          });
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setSearchingPodium(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [customerOpen, customerQuery]);

  useEffect(() => {
    if (!pickerTier) return;
    const handle = window.setTimeout(() => {
      void fetchPricebook(pricebookQuery, false, { limit: pricebookPageSize, offset: pricebookOffset })
        .then((result) => {
          setPricebookItems(result.items);
          setPricebookTotal(result.total ?? result.count ?? result.items.length);
        })
        .catch(() => {
          setPricebookItems([]);
          setPricebookTotal(0);
        });
    }, 180);
    return () => window.clearTimeout(handle);
  }, [pickerTier, pricebookQuery, pricebookOffset]);

  const publicLink = useMemo(
    () => publicEstimateUrl(window.location.origin, draft.shareToken),
    [draft.shareToken]
  );

  const patchTier = (key: EstimateTierKey, updates: Partial<EstimateTier>) => {
    setDraft((prev) => ({
      ...prev,
      tiers: prev.tiers.map((tier) => (tier.key === key ? { ...tier, ...updates } : tier)),
    }));
  };

  const patchLine = (tierKey: EstimateTierKey, lineId: string, updates: Partial<EstimateLineItem>) => {
    setDraft((prev) => ({
      ...prev,
      tiers: prev.tiers.map((tier) =>
        tier.key === tierKey
          ? {
              ...tier,
              lineItems: tier.lineItems.map((item) => (item.id === lineId ? { ...item, ...updates } : item)),
            }
          : tier
      ),
    }));
  };

  const addLine = (tierKey: EstimateTierKey, item?: Partial<EstimateLineItem>) => {
    const line: EstimateLineItem = {
      id: makeLineId(),
      pricebookItemId: item?.pricebookItemId || '',
      name: item?.name || '',
      description: item?.description || '',
      quantity: item?.quantity ?? 1,
      unitPrice: item?.unitPrice ?? 0,
      optional: item?.optional ?? false,
      selected: item?.selected ?? true,
      kind: item?.kind || 'item',
    };
    setDraft((prev) => ({
      ...prev,
      tiers: prev.tiers.map((tier) =>
        tier.key === tierKey ? { ...tier, lineItems: [...tier.lineItems, line] } : tier
      ),
    }));
  };

  const persistEstimate = async (next: HvacEstimate, confirmPodiumContactMismatch = false) => {
    setSaving(true);
    try {
      const saved = await updateEstimate(next.id, next, { confirmPodiumContactMismatch });
      setDraft(saved);
      onSaved(saved);
      onToast(`Saved ${saved.estimateNumber}.`);
      return saved;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save estimate.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const save = async (next = draft) => {
    if (next.podiumContactUid.trim()) {
      try {
        const check = await checkEstimatePodiumContact({
          customerName: next.customerName,
          customerPhone: next.customerPhone,
          podiumContactUid: next.podiumContactUid,
        });
        setContactCheck(check);
        const alreadyConfirmed = next.podiumContactMismatchConfirmedUid === next.podiumContactUid;
        if (check.selected && !check.bothMatch && !alreadyConfirmed) {
          setPendingSave(next);
          setMismatchOpen(true);
          return null;
        }
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not check the selected Podium contact.');
        return null;
      }
    }
    return persistEstimate(next);
  };

  const canUnsell = draft.status === 'Accepted' || Boolean(draft.acceptedTier || draft.acceptedAt || draft.acceptedNote);

  const syncPodiumProfile = async () => {
    if (!draft.podiumContactUid) {
      onToast('Link a Podium contact before syncing this estimate.');
      return;
    }
    setSyncingPodiumProfile(true);
    try {
      const saved = await syncEstimatePodiumProfile(draft.id);
      setDraft(saved);
      onSaved(saved);
      if (saved.podiumSyncStatus === 'error' || saved.podiumSyncStatus === 'skipped') {
        onToast(saved.podiumSyncError || 'Podium profile sync failed.');
        return;
      }
      onToast(`Synced ${saved.estimateNumber} to the linked Podium contact.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not sync this estimate to Podium.');
    } finally {
      setSyncingPodiumProfile(false);
    }
  };

  const unsell = async () => {
    if (!canUnsell) return;
    if (
      !window.confirm(
        `Unsell ${draft.estimateNumber}? This clears the customer signature and accepted option so they can sign again.`
      )
    ) {
      return;
    }
    setUnselling(true);
    try {
      if (draft.status === 'Accepted') {
        const savedDraft = await save();
        if (!savedDraft) return;
      }
      const saved = await unsellEstimate(draft.id);
      setDraft(saved);
      onSaved(saved);
      onToast(`Unsold ${saved.estimateNumber}. The customer can sign again from the same link.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not unsell estimate.');
    } finally {
      setUnselling(false);
    }
  };

  const applyCustomerProperties = (
    properties: Array<{ uid: string; name: string; address: string }> | undefined,
    fallbackAddress: string
  ) => {
    const choices = (properties || []).filter((property) => property.address.trim());
    setPropertyChoices(choices);
    if (choices.length === 1) return choices[0]?.address || fallbackAddress;
    if (choices.length > 1) {
      const current = fallbackAddress.trim();
      return choices.some((property) => property.address === current) ? current : '';
    }
    return fallbackAddress;
  };

  useEffect(() => {
    const contactUid = estimate.podiumContactUid.trim();
    if (!contactUid) return;
    let cancelled = false;
    void hydratePodiumContact(contactUid)
      .then((hydrated) => {
        if (cancelled) return;
        const hydratedAddress = applyCustomerProperties(
          hydrated.properties,
          hydrated.customerAddress || estimate.customerAddress || ''
        );
        setDraft((prev) => {
          if (prev.id !== estimate.id) return prev;
          const nextAddress = prev.customerAddress.trim()
            ? prev.customerAddress
            : hydratedAddress || prev.customerAddress;
          return {
            ...prev,
            customerAddress: nextAddress,
            customerPhone: prev.customerPhone || hydrated.customerPhone,
            customerEmail: prev.customerEmail || hydrated.customerEmail,
          };
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [estimate.id, estimate.podiumContactUid, estimate.customerAddress]);

  const applyCustomer = (hit: CustomerSearchHit) => {
    const nextAddress = applyCustomerProperties(hit.properties, hit.customerAddress || '');
    setDraft((prev) => ({
      ...prev,
      customerName: hit.customerName || prev.customerName,
      customerPhone: hit.customerPhone || '',
      customerEmail: hit.customerEmail || '',
      customerAddress: nextAddress,
      podiumContactUid: hit.podiumContactUid || '',
      podiumUrl: hit.podiumUrl || podiumContactUrl(hit.podiumContactUid),
    }));
    setCustomerQuery(hit.customerName);
    setCustomerOpen(false);
    const applyHydrated = (hydrated: CustomerSearchHit) => {
      const hydratedAddress = applyCustomerProperties(
        hydrated.properties,
        hydrated.customerAddress || hit.customerAddress || ''
      );
      setDraft((prev) => ({
        ...prev,
        customerName: hydrated.customerName || prev.customerName,
        customerPhone: hydrated.customerPhone || prev.customerPhone,
        customerEmail: hydrated.customerEmail || prev.customerEmail,
        customerAddress:
          (hydrated.properties || []).length > 1
            ? hydratedAddress
            : hydratedAddress || prev.customerAddress,
        podiumContactUid: hydrated.podiumContactUid || prev.podiumContactUid,
        podiumUrl: hydrated.podiumUrl || prev.podiumUrl || podiumContactUrl(hydrated.podiumContactUid),
      }));
      setCustomerQuery(hydrated.customerName || hit.customerName);
    };
    if (hit.podiumContactUid) {
      void hydratePodiumContact(hit.podiumContactUid)
        .then(applyHydrated)
        .catch(() => {
          if (hit.id) void hydrateEstimateCustomer(hit.id).then(applyHydrated).catch(() => undefined);
        });
    } else if (hit.id && (!hit.customerEmail || !hit.customerAddress || !hit.customerPhone || !hit.podiumContactUid)) {
      void hydrateEstimateCustomer(hit.id).then(applyHydrated).catch(() => undefined);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-md cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Estimates
          </button>
          <div className="min-w-0">
            <div className="text-sm font-bold text-blue-950 truncate">{draft.estimateNumber}</div>
            <div className="text-[11px] text-slate-500">{estimateOptionsLabel(draft.tiers)} builder</div>
            {emailedBadgeLabel(draft) ? (
              <div className="mt-1 inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                {emailedBadgeLabel(draft)}
              </div>
            ) : null}
            {podiumSyncLabel(draft) ? (
              <div
                className={`mt-1 text-[10px] ${
                  draft.podiumSyncStatus === 'error' ? 'text-amber-800' : 'text-slate-500'
                }`}
                title={draft.podiumSyncError || undefined}
              >
                {podiumSyncLabel(draft)}
              </div>
            ) : null}
            {contactCheck?.selected && !contactCheck.bothMatch ? (
              <div className="mt-1 text-[10px] font-semibold text-amber-800">
                Podium contact name or phone does not match this estimate.
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(publicLink).then(
                () => onToast('Share link copied.'),
                () => onToast(publicLink)
              );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-md cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Link
          </button>
          <a
            href={publicLink}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-md"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </a>
          <button
            type="button"
            onClick={() => setEmailOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
          >
            <Mail className="w-3.5 h-3.5" />
            Email Estimate
          </button>
          <button
            type="button"
            onClick={() => {
              const first = draft.customerName.split(' ')[0] || 'there';
              setSendMessage(
                `Hi ${first}, here is your Monomoy Mechanical Good / Better / Best HVAC estimate ${draft.estimateNumber}: ${publicLink}`
              );
              setSendChannel(resolvePodiumSendChannel('', draft.customerPhone, draft.customerEmail));
              setSendError('');
              setSendOptedOut(false);
              setSendOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-brand-orange-600 hover:bg-brand-orange-700 rounded-md cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Send via Podium
          </button>
          {canUnsell ? (
            <button
              type="button"
              disabled={saving || unselling || syncingPodiumProfile}
              onClick={() => void unsell()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-900 bg-white border border-blue-300 rounded-md disabled:opacity-60 cursor-pointer"
            >
              {unselling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              Unsell
            </button>
          ) : null}
          {draft.podiumContactUid ? (
            <button
              type="button"
              disabled={saving || unselling || syncingPodiumProfile}
              onClick={() => void syncPodiumProfile()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-900 bg-white border border-blue-300 rounded-md disabled:opacity-60 cursor-pointer"
            >
              {syncingPodiumProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Sync to Podium
            </button>
          ) : null}
          <button
            type="button"
            disabled={saving || unselling || syncingPodiumProfile}
            onClick={() => void save()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            Save
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-logo-sky/40 bg-white p-4 space-y-3 shadow-xs">
        <div className="flex flex-col md:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={customerQuery}
              onChange={(e) => {
                setCustomerQuery(e.target.value);
                setDraft((prev) => ({ ...prev, customerName: e.target.value }));
                setCustomerOpen(true);
              }}
              onFocus={() => setCustomerOpen(true)}
              onBlur={() => {
                window.setTimeout(() => setCustomerOpen(false), 120);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setCustomerOpen(false);
                if (e.key === 'Enter' && customerHits[0]) {
                  e.preventDefault();
                  applyCustomer(customerHits[0]);
                }
              }}
              placeholder="Type a customer name, phone, or email"
              className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            {customerOpen && customerHits.length === 0 && !searchingPodium ? (
              <div className="absolute z-20 mt-1 w-full rounded-md border border-slate-200 bg-white shadow-lg px-3 py-2 text-[11px] text-slate-500">
                {customerQuery.trim()
                  ? 'No matching customers found. Phone or email lookup can still find a Podium contact.'
                  : 'No recent customers yet. Sync Podium contacts to populate this list.'}
              </div>
            ) : null}
            {customerOpen && (customerHits.length > 0 || searchingPodium) ? (
              <div className="absolute z-20 mt-1 w-full rounded-md border border-slate-200 bg-white shadow-lg max-h-72 overflow-y-auto">
                {searchingPodium ? (
                  <div className="px-3 py-2 text-[11px] text-slate-500 border-b border-slate-100">Searching Podium…</div>
                ) : null}
                {customerHits.map((hit) => (
                  <button
                    key={`${hit.id}-${hit.podiumContactUid}-${hit.customerPhone}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyCustomer(hit)}
                    className="w-full text-left px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-slate-100 last:border-b-0"
                  >
                    <div className="text-xs font-semibold text-slate-900">{hit.customerName}</div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {hit.customerPhone || 'No phone on file'}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {hit.customerEmail || 'No email on file'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {(hit.properties || []).length > 1
                        ? `${hit.properties?.length} property addresses`
                        : hit.customerAddress || hit.properties?.[0]?.address || 'No street address on file'}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            disabled={syncingContacts}
            onClick={() => {
              setSyncingContacts(true);
              void syncPodiumNow()
                .then((result) => {
                  onToast(`${result.message}: ${result.leadsCreated} new, ${result.leadsUpdated} updated.`);
                  requestWorkspaceRefresh();
                  return searchEstimateCustomers(customerQuery).then(setCustomerHits);
                })
                .catch((err) => onToast(err instanceof Error ? err.message : 'Contact sync failed.'))
                .finally(() => setSyncingContacts(false));
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md disabled:opacity-60 cursor-pointer"
            title="Sync the 50 most recent Podium contacts"
          >
            {syncingContacts ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Refresh 50 recent
          </button>
        </div>

        <div className="grid gap-2 grid-cols-1 md:grid-cols-2 xl:grid-cols-3 items-start">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Customer name</span>
            <input
              value={draft.customerName}
              onChange={(e) => setDraft((prev) => ({ ...prev, customerName: e.target.value }))}
              placeholder="Customer name"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Phone</span>
            <input
              value={draft.customerPhone}
              onChange={(e) => setDraft((prev) => ({ ...prev, customerPhone: sanitizePhoneDisplay(e.target.value) }))}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (!pasted) return;
                e.preventDefault();
                setDraft((prev) => ({ ...prev, customerPhone: sanitizePhoneDisplay(pasted) }));
              }}
              placeholder="Phone"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Email</span>
            <input
              value={draft.customerEmail}
              onChange={(e) => setDraft((prev) => ({ ...prev, customerEmail: e.target.value }))}
              placeholder="Email"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Street address</span>
            {propertyChoices.length > 1 ? (
              <select
                value={
                  propertyChoices.some((property) => property.address === draft.customerAddress)
                    ? draft.customerAddress
                    : ''
                }
                onChange={(e) => setDraft((prev) => ({ ...prev, customerAddress: e.target.value }))}
                className="mb-2 w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white"
              >
                <option value="">Choose a Podium property address</option>
                {propertyChoices.map((property) => (
                  <option key={property.uid || property.address} value={property.address}>
                    {property.name ? `${property.name}: ${property.address}` : property.address}
                  </option>
                ))}
              </select>
            ) : null}
            <input
              value={draft.customerAddress}
              onChange={(e) => setDraft((prev) => ({ ...prev, customerAddress: e.target.value }))}
              placeholder="Address"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>
          <input
            value={draft.podiumContactUid}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                podiumContactUid: e.target.value,
                podiumUrl: prev.podiumUrl || podiumContactUrl(e.target.value),
              }))
            }
            placeholder="Podium contact UID"
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
          <input
            value={draft.salesRep}
            onChange={(e) => setDraft((prev) => ({ ...prev, salesRep: e.target.value }))}
            placeholder="Sales rep"
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
          <input
            type="date"
            value={draft.expirationDate}
            onChange={(e) => setDraft((prev) => ({ ...prev, expirationDate: e.target.value }))}
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
          <select
            value={draft.status}
            onChange={(e) => setDraft((prev) => ({ ...prev, status: e.target.value as HvacEstimate['status'] }))}
            className="text-xs border border-slate-300 rounded-md px-3 py-2 bg-white"
          >
            {ESTIMATE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
        {canUnsell ? (
          <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              Accepted
              {draft.acceptedTier ? ` ${draft.acceptedTier}` : ''}
              {draft.acceptedNote ? ` · ${draft.acceptedNote}` : ''}
              . Unsell to clear the signature and let the customer sign again.
            </div>
            <button
              type="button"
              disabled={saving || unselling}
              onClick={() => void unsell()}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-blue-900 bg-white border border-blue-300 rounded-md disabled:opacity-60 cursor-pointer shrink-0"
            >
              {unselling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              Unsell
            </button>
          </div>
        ) : null}
        {draft.podiumUrl ? (
          <a
            href={draft.podiumUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-800"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Podium
          </a>
        ) : null}
        {contactCheck?.selected && !contactCheck.bothMatch ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
            <div className="font-semibold">Podium contact mismatch</div>
            <div className="mt-1">
              Selected contact: {contactCheck.contact?.name || 'Unknown'} ({contactCheck.contact?.uid || draft.podiumContactUid})
            </div>
            {contactCheck.details.map((line) => (
              <div key={line} className="mt-1">
                {line}
              </div>
            ))}
          </div>
        ) : null}
        <AutoGrowTextarea
          value={draft.notes}
          onValueChange={(notes) => setDraft((prev) => ({ ...prev, notes }))}
          placeholder="General estimate notes, Mass Save rebate notes, or install details"
          minHeight={72}
          className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
        />
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-blue-950">Estimate options</h3>
          <p className="text-[11px] text-slate-500">
            Edit each option title, collapse columns for more room, or add and remove options.
          </p>
        </div>
        <button
          type="button"
          disabled={!canAddEstimateOption(draft.tiers)}
          onClick={() =>
            setDraft((prev) => ({
              ...prev,
              tiers: addEstimateOption(prev.tiers),
            }))
          }
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Option
        </button>
      </div>

      <div
        className="estimate-option-grid"
        style={{ ['--estimate-option-cols' as string]: estimateTierGridTemplateColumns(draft.tiers, collapsedTiers) }}
      >
        {draft.tiers.map((tier) => {
          const key = tier.key;
          const recommended = draft.recommendedTier === key;
          const collapsed = Boolean(collapsedTiers[key]);
          const optionTitle = tier.title.trim() || 'Option';
          if (collapsed) {
            return (
              <section
                key={key}
                className={`rounded-xl border bg-white ${
                  recommended ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setCollapsedTiers((prev) => toggleEstimateTierCollapsed(prev, key))}
                  className="xl:hidden w-full flex items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer"
                  aria-label={`Expand ${optionTitle}`}
                >
                  <span className="text-sm font-bold text-blue-950 truncate">{optionTitle}</span>
                  <span className="flex items-center gap-2 text-[11px] text-slate-600">
                    {recommended ? (
                      <span className="rounded-full bg-blue-700 text-white px-2 py-0.5 text-[10px] font-semibold">
                        Recommended
                      </span>
                    ) : null}
                    <span className="font-mono tabular-nums">{formatMoney(tierTotal(tier))}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsedTiers((prev) => toggleEstimateTierCollapsed(prev, key))}
                  className="hidden xl:flex w-full min-h-[28rem] flex-col items-center gap-3 px-1.5 py-3 cursor-pointer"
                  aria-label={`Expand ${optionTitle}`}
                  title={`Expand ${optionTitle}`}
                >
                  <ChevronRight className="w-4 h-4 text-blue-800" />
                  {recommended ? <span className="h-2 w-2 rounded-full bg-blue-700" title="Recommended" /> : null}
                  <span className="estimate-option-rail-label text-xs font-bold text-blue-950 tracking-wide">
                    {optionTitle}
                  </span>
                  <span className="estimate-option-rail-label text-[10px] font-mono text-slate-600">
                    {formatMoney(tierTotal(tier))}
                  </span>
                </button>
              </section>
            );
          }
          return (
            <section
              key={key}
              className={`rounded-xl border bg-white p-4 space-y-3 ${
                recommended ? 'border-logo-sky ring-2 ring-logo-sky/30' : 'border-blue-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Option title
                  </span>
                  <input
                    value={tier.title}
                    onChange={(e) => patchTier(key, { title: e.target.value })}
                    placeholder="Good, Better, Best, or a custom title"
                    aria-label={`${optionTitle} title`}
                    className="w-full text-sm font-bold text-blue-950 border border-slate-300 rounded-md px-2.5 py-1.5"
                  />
                </label>
                <div className="flex items-center gap-1 shrink-0 pt-5">
                  <button
                    type="button"
                    onClick={() => setCollapsedTiers((prev) => toggleEstimateTierCollapsed(prev, key))}
                    className="p-1.5 text-slate-500 hover:text-blue-800 border border-slate-200 rounded-md cursor-pointer"
                    aria-label={`Collapse ${optionTitle}`}
                    title={`Collapse ${optionTitle}`}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canDeleteEstimateOption(draft.tiers)}
                    onClick={() => {
                      if (!canDeleteEstimateOption(draft.tiers)) return;
                      if (
                        tier.lineItems.length > 0 &&
                        !window.confirm(`Delete the ${optionTitle} option and its line items?`)
                      ) {
                        return;
                      }
                      setDraft((prev) => {
                        const next = removeEstimateOption(prev.tiers, key, prev.recommendedTier);
                        return { ...prev, tiers: next.tiers, recommendedTier: next.recommendedTier };
                      });
                    }}
                    className="p-1.5 text-slate-400 hover:text-red-700 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer"
                    aria-label={`Delete ${optionTitle}`}
                    title={
                      canDeleteEstimateOption(draft.tiers)
                        ? `Delete ${optionTitle}`
                        : 'An estimate needs at least one option'
                    }
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    recommendedTier: key,
                    tiers: prev.tiers.map((item) => ({ ...item, recommended: item.key === key })),
                  }))
                }
                className={`px-2 py-1 text-[10px] font-semibold rounded-full border cursor-pointer ${
                  recommended
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                {recommended ? 'Recommended' : 'Mark recommended'}
              </button>
              <AutoGrowTextarea
                value={tier.subtitle}
                onValueChange={(subtitle) => patchTier(key, { subtitle })}
                placeholder="Subtitle, model, SEER/AFUE"
                minHeight={36}
                aria-label={`${optionTitle} subtitle`}
                className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-1.5"
              />
              <AutoGrowTextarea
                value={tier.summary}
                onValueChange={(summary) => patchTier(key, { summary })}
                placeholder="Warranty, rebate, and scope summary"
                minHeight={56}
                aria-label={`${optionTitle} summary`}
                className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-1.5"
              />

              {tier.lineItems.length > 1 ? (
                <p className="text-[10px] text-blue-800">Drag a card or its handle up or down to change the order.</p>
              ) : null}
              <SortableEstimateLineItems
                items={tier.lineItems}
                onChange={(lineItems) => patchTier(key, { lineItems })}
                onPatch={(lineId, updates) => patchLine(key, lineId, updates)}
              />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPickerTier(key);
                    setPricebookQuery('');
                    setPricebookOffset(0);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                >
                  <Search className="w-3 h-3" />
                  Pricebook
                </button>
                <button
                  type="button"
                  onClick={() => addLine(key)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Custom item
                </button>
                <button
                  type="button"
                  onClick={() => addLine(key, newDiscountLineDefaults())}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                >
                  Discount
                </button>
              </div>

              <div className="border-t border-slate-200 pt-2 text-xs space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatMoney(tierSubtotal(tier))}</span>
                </div>
                {tier.lineItems
                  .filter((item) => item.kind === 'discount')
                  .map((item) => (
                    <div key={item.id} className="flex justify-between text-emerald-800">
                      <span className="truncate pr-2">{item.name.trim() || 'Discount / rebate'}</span>
                      <span className="font-mono tabular-nums">
                        -{formatMoney(Math.abs(item.quantity * item.unitPrice))}
                      </span>
                    </div>
                  ))}
                <div className="flex justify-between text-slate-600">
                  <span>Discounts / rebates</span>
                  <span className="font-mono tabular-nums">-{formatMoney(tierDiscountTotal(tier))}</span>
                </div>
                <div className="flex justify-between font-bold text-blue-950">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">{formatMoney(tierTotal(tier))}</span>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {pickerTier ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 sm:p-8">
          <div className="w-full max-w-xl rounded-xl border border-blue-200 bg-white shadow-xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-blue-950">Add from Pricebook</h3>
              <button type="button" onClick={() => setPickerTier(null)} className="text-xs font-semibold text-slate-600 cursor-pointer">
                Close
              </button>
            </div>
            <div className="p-4 space-y-3">
              <input
                value={pricebookQuery}
                onChange={(e) => {
                  setPricebookQuery(e.target.value);
                  setPricebookOffset(0);
                }}
                placeholder="Search Pricebook"
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
              />
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-md">
                {pricebookItems.length === 0 ? (
                  <div className="px-3 py-6 text-xs text-slate-500 text-center">No matching Pricebook items.</div>
                ) : (
                  pricebookItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        addLine(pickerTier, {
                          pricebookItemId: item.id,
                          name: item.name,
                          description: item.description,
                          unitPrice: item.price,
                        });
                        setPickerTier(null);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-blue-50 cursor-pointer"
                    >
                      <div className="flex justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{item.name}</span>
                        <span className="text-xs font-mono tabular-nums">{formatMoney(item.price)}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">{item.description || item.category}</div>
                    </button>
                  ))
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  {pricebookTotal === 0
                    ? '0 items'
                    : `${pricebookOffset + 1}–${Math.min(pricebookOffset + pricebookItems.length, pricebookTotal)} of ${pricebookTotal}`}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={pricebookOffset <= 0}
                    onClick={() => setPricebookOffset((prev) => Math.max(0, prev - pricebookPageSize))}
                    className="px-2 py-1 font-semibold text-blue-800 bg-white border border-blue-200 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={pricebookOffset + pricebookPageSize >= pricebookTotal}
                    onClick={() => setPricebookOffset((prev) => prev + pricebookPageSize)}
                    className="px-2 py-1 font-semibold text-blue-800 bg-white border border-blue-200 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {mismatchOpen && contactCheck ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 sm:p-8">
          <div className="w-full max-w-lg rounded-xl border border-amber-200 bg-white shadow-xl">
            <div className="px-4 py-3 border-b border-amber-200 bg-amber-50">
              <h3 className="text-sm font-bold text-amber-950">Podium contact mismatch</h3>
              <p className="text-[11px] text-amber-900 mt-1">
                This estimate will not sync to Podium until you confirm the selected contact.
              </p>
            </div>
            <div className="p-4 space-y-3 text-xs text-slate-700">
              <div>
                <div className="font-semibold text-slate-900">Podium contact found</div>
                <div className="mt-1">{contactCheck.contact?.name || 'Unknown contact'}</div>
                <div>Phone: {contactCheck.contact?.phone || 'No phone on file'}</div>
                <div>Email: {contactCheck.contact?.email || 'No email on file'}</div>
                <div className="text-[11px] text-slate-500">UID: {contactCheck.contact?.uid || draft.podiumContactUid}</div>
              </div>
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950 space-y-1">
                {contactCheck.details.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
              <p>
                Continue with the contact selected on this estimate, or stop and pick the right contact. The estimate
                will not be reassigned automatically.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMismatchOpen(false);
                    setPendingSave(null);
                    onToast('Stopped. Pick the matching Podium contact before saving.');
                  }}
                  className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                >
                  Stop and pick the right contact
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const next = pendingSave || draft;
                    setMismatchOpen(false);
                    setPendingSave(null);
                    void persistEstimate(next, true);
                  }}
                  className="px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
                >
                  Continue with selected contact
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {emailOpen ? (
        <EmailEstimateModal
          estimate={draft}
          onClose={() => setEmailOpen(false)}
          onSent={(sent) => {
            setDraft(sent);
            onSaved(sent);
          }}
          onToast={onToast}
          onOpenIntegrations={onOpenIntegrations}
        />
      ) : null}

      {sendOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 sm:p-8">
          <div className="w-full max-w-lg rounded-xl border border-blue-200 bg-white shadow-xl">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-blue-950">Send via Podium</h3>
              <p className="text-[11px] text-slate-500 mt-1">
                Text messages go through Podium. Email sends the formatted Good / Better / Best estimate through Microsoft 365.
              </p>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <div className="font-semibold text-slate-700">Recipient</div>
                <div>{draft.customerName || 'Customer'}</div>
              </div>
              <div>
                <div className="mb-1 font-semibold text-slate-700">Send via</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!smsReady}
                    onClick={() => {
                      setSendChannel('phone');
                      setSendError('');
                      setSendOptedOut(false);
                    }}
                    className={`rounded-md border px-3 py-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                      sendChannel === 'phone'
                        ? 'border-blue-700 bg-blue-50 text-blue-950'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    <div className="font-semibold">Text (SMS)</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {normalizedPhone || sanitizePhoneDisplay(draft.customerPhone) || 'No phone on file'}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={!emailReady}
                    onClick={() => {
                      setSendChannel('email');
                      setSendError('');
                      setSendOptedOut(false);
                    }}
                    className={`rounded-md border px-3 py-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                      sendChannel === 'email'
                        ? 'border-blue-700 bg-blue-50 text-blue-950'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    <div className="font-semibold">Email</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {draft.customerEmail.trim() || 'No email on file'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">Formatted estimate via Microsoft 365</div>
                  </button>
                </div>
              </div>
              {sendChannel === 'email' ? (
                <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-950">
                  Podium email can only deliver a plain-text message. This send uses Microsoft 365 so the customer receives the formatted Good / Better / Best estimate.
                </div>
              ) : (
                <textarea
                  value={sendMessage}
                  onChange={(e) => setSendMessage(e.target.value)}
                  rows={5}
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              )}
              {sendError ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                  <div>{sendError}</div>
                  {sendOptedOut && sendChannel === 'phone' && emailReady ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSendChannel('email');
                        setSendError('');
                        setSendOptedOut(false);
                      }}
                      className="mt-2 inline-flex items-center px-2.5 py-1.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                    >
                      Switch to Email
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSendOpen(false)}
                  className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={sending || (sendChannel === 'phone' ? !smsReady : !emailReady)}
                  onClick={() => {
                    setSending(true);
                    setSendError('');
                    setSendOptedOut(false);
                    void save()
                      .then((saved) => {
                        if (!saved) {
                          setSending(false);
                          return null;
                        }
                        return sendEstimateViaPodium(saved.id, {
                          message: sendMessage,
                          phone: saved.customerPhone,
                          email: saved.customerEmail,
                          channel: sendChannel,
                        });
                      })
                      .then((sent) => {
                        if (!sent) return;
                        setDraft(sent);
                        onSaved(sent);
                        setSendOpen(false);
                        onToast(
                          sendChannel === 'email'
                            ? `Sent formatted ${sent.estimateNumber} estimate through Microsoft 365.`
                            : `Sent ${sent.estimateNumber} through Podium SMS.`
                        );
                      })
                      .catch((err) => {
                        const message = err instanceof Error ? err.message : 'Could not send through Podium.';
                        const optedOut =
                          err instanceof PodiumEstimateSendError
                            ? err.optedOut
                            : /opted out|opt out|opt-out/i.test(message);
                        setSendError(message);
                        setSendOptedOut(optedOut);
                        onToast(message);
                      })
                      .finally(() => setSending(false));
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
                >
                  {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Send {sendChannel === 'email' ? 'email' : 'text'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
