import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  Check,
  ChevronDown,
  CheckCircle2,
  ExternalLink,
  Flame,
  Inbox,
  Leaf,
  Loader2,
  Mail,
  Phone,
  Plus,
  RotateCcw,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  InstallJob,
  PlumbingLead,
  SALES_LEAD_STATUS_META,
  SALES_LEAD_TAG_OPTIONS,
  SalesLead,
  SalesLeadEstimate,
  SalesLeadStatus,
  SalesLeadTag,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import { formatShortDate } from '../utils/scheduling';
import { leadHasMassSaveDiscount } from '../utils/massSave';
import { isJasonFutureLead, isSalesCrmLead } from '../utils/thirdPartyLeads';
import { resolvePodiumUrl } from '../utils/podium';
import {
  buildCustomerDirectory,
  CustomerDirectoryEntry,
  findCustomerByName,
} from '../utils/customerDirectory';
import { SalesLeadModal } from './SalesLeadModal';
import { ImportSalesLeadModal } from './ImportSalesLeadModal';
import { StreetViewTarget } from './StreetViewModal';
import { PhotoModalTarget } from './LeadPhotosModal';
import { CopyNameButton } from './CopyNameButton';
import { CustomerNameLookup } from './CustomerNameLookup';
import { CustomerLookupPanel, CustomerLookupSavePayload } from './CustomerLookupPanel';
import { fetchPodiumLeadIntake } from '../dataClient';

interface SalesCrmViewProps {
  workspace: Workspace | null;
  salesLeads: SalesLead[];
  installJobs?: InstallJob[];
  plumbingLeads?: PlumbingLead[];
  onUpdateJob?: (
    jobId: string,
    updates: Partial<Omit<InstallJob, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onUpdatePlumbingLead?: (
    leadId: string,
    updates: Partial<Omit<PlumbingLead, 'id' | 'ownerId'>>
  ) => Promise<void>;
  getIdToken: () => Promise<string>;
  onCreateLead: (data: Omit<SalesLead, 'id' | 'ownerId'>) => Promise<void>;
  onUpdateLead: (
    leadId: string,
    updates: Partial<Omit<SalesLead, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onDeleteLead: (leadId: string) => Promise<void>;
  onConvertLeadToSoldEstimate: (
    lead: SalesLead,
    estimate?: SalesLeadEstimate
  ) => Promise<void>;
  onUnsellLeadEstimate: (
    lead: SalesLead,
    estimate: SalesLeadEstimate
  ) => Promise<void>;
  onOpenStreetView: (target: StreetViewTarget) => void;
  onOpenPhotos: (target: PhotoModalTarget) => void;
}

type StatusFilter = 'active' | 'all' | SalesLeadStatus;

type OutreachKey = 'called' | 'texted' | 'voicemail' | 'emailed';

const OUTREACH_FIELDS: Array<{ key: OutreachKey; label: string }> = [
  { key: 'called', label: 'Called' },
  { key: 'texted', label: 'Texted' },
  { key: 'voicemail', label: 'Voicemail' },
  { key: 'emailed', label: 'Emailed' },
];

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  const hasCents = Math.round(amount * 100) % 100 !== 0;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

function formatLeadDate(dateStr: string): string {
  if (!dateStr) return '—';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateStr;
  return `${formatShortDate(dateStr)}, ${match[1]}`;
}

function isAngiLead(lead: SalesLead): boolean {
  return String(lead.source || '').toLowerCase() === 'angi' || Boolean(lead.angiJobNumber);
}

function isServiceTitanLead(lead: SalesLead): boolean {
  return (
    String(lead.source || '').toLowerCase() === 'servicetitan' ||
    Boolean(lead.serviceTitanCustomerId || lead.serviceTitanJobId || lead.serviceTitanEstimateId)
  );
}

function serviceTitanEstimateSummary(lead: SalesLead): string {
  const estimate = lead.estimates[0];
  const number = lead.serviceTitanEstimateNumber || estimate?.estimateNumber || '';
  const total =
    typeof lead.serviceTitanEstimateTotal === 'number'
      ? lead.serviceTitanEstimateTotal
      : estimate?.amount;
  const created = lead.serviceTitanEstimateCreatedDate || estimate?.createdDate || '';
  const status = lead.serviceTitanEstimateStatus || estimate?.status || '';
  const parts = [
    number ? `Est #${number}` : '',
    typeof total === 'number' && total > 0
      ? total.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
      : '',
    status,
    created,
  ].filter(Boolean);
  return parts.join(' · ');
}

function formatReceivedAt(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function formatPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D+/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (national.length === 10) {
    return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
  }
  return phone;
}

function angiTelHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : '';
}

function getLeadEstimateSummary(estimates: SalesLeadEstimate[]): {
  count: number;
  maxAmount: number;
  minAmount: number;
} {
  const count = estimates.length;
  const amounts = estimates
    .map((e) => e.amount)
    .filter((n) => Number.isFinite(n) && n > 0);
  if (amounts.length === 0) {
    return { count, maxAmount: 0, minAmount: 0 };
  }
  return {
    count,
    maxAmount: Math.max(...amounts),
    minAmount: Math.min(...amounts),
  };
}

function countOutreachChecked(lead: SalesLead): number {
  return [lead.called, lead.texted, lead.voicemail, lead.emailed].filter(Boolean).length;
}

interface InlineNotesCellProps {
  leadId: string;
  initialNotes: string;
  mutedCard?: boolean;
  onSaveNotes: (leadId: string, nextNotes: string) => Promise<void>;
}

const InlineNotesCell: React.FC<InlineNotesCellProps> = ({
  leadId,
  initialNotes,
  mutedCard = false,
  onSaveNotes,
}) => {
  const [draft, setDraft] = useState(initialNotes);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const draftRef = useRef(initialNotes);
  const savedRef = useRef(initialNotes);

  useEffect(() => {
    setDraft(initialNotes);
    draftRef.current = initialNotes;
    savedRef.current = initialNotes;
  }, [initialNotes]);

  const commitIfChanged = async () => {
    const trimmedNext = draftRef.current.trim();
    const trimmedPrev = savedRef.current.trim();
    if (trimmedNext === trimmedPrev) return;
    setSaving(true);
    try {
      await onSaveNotes(leadId, trimmedNext);
      savedRef.current = trimmedNext;
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1600);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void commitIfChanged();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    return () => {
      void commitIfChanged();
    };
  }, []);

  return (
    <div
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <textarea
        rows={3}
        aria-label="Lead notes"
        maxLength={VALIDATION_LIMITS.leadNotesMax}
        value={draft}
        onChange={(e) => {
          draftRef.current = e.target.value;
          setDraft(e.target.value);
        }}
        onBlur={() => void commitIfChanged()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
        placeholder="Notes..."
        className={`w-full min-h-[72px] px-2.5 py-1.5 pr-14 text-xs leading-relaxed text-slate-800 border rounded-md resize-y focus:outline-none focus:ring-2 focus:ring-blue-600/15 focus:border-blue-500 transition-colors ${
          mutedCard
            ? 'bg-white/90 hover:bg-white focus:bg-white border-slate-300/90'
            : 'bg-white hover:bg-white focus:bg-white border-slate-200 hover:border-slate-300'
        }`}
      />
      {(saving || savedFlash) && (
        <span className="pointer-events-none absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 text-[10px] font-medium">
          {saving ? (
            <Loader2 className="w-3 h-3 animate-spin text-blue-600" />
          ) : (
            <span className="inline-flex items-center gap-0.5 text-blue-700">
              <Check className="w-3 h-3" />
              Saved
            </span>
          )}
        </span>
      )}
    </div>
  );
};

export const SalesCrmView: React.FC<SalesCrmViewProps> = ({
  workspace,
  salesLeads,
  installJobs = [],
  plumbingLeads = [],
  getIdToken,
  onCreateLead,
  onUpdateLead,
  onDeleteLead,
  onConvertLeadToSoldEstimate,
  onUnsellLeadEstimate,
  onOpenStreetView,
  onUpdateJob,
  onUpdatePlumbingLead,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDirectoryEntry | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [futureOpen, setFutureOpen] = useState(true);

  const [podiumLeadIntakePaused, setPodiumLeadIntakePaused] = useState(true);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [creatingNewLead, setCreatingNewLead] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [markingSoldId, setMarkingSoldId] = useState<string | null>(null);
  const [sellingEstimateKey, setSellingEstimateKey] = useState<string | null>(null);
  const [pickEstimateLead, setPickEstimateLead] = useState<SalesLead | null>(null);
  const [pendingFollowUpFocusId, setPendingFollowUpFocusId] = useState<string | null>(null);
  const followUpInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    if (!pendingFollowUpFocusId) return;
    const input = followUpInputRefs.current[pendingFollowUpFocusId];
    if (input) {
      input.focus();
      try {
        if (typeof input.showPicker === 'function') {
          input.showPicker();
        }
      } catch {
        // Ignore if browser blocks programmatic showPicker outside user gesture
      }
      setPendingFollowUpFocusId(null);
    }
  }, [pendingFollowUpFocusId, salesLeads]);

  useEffect(() => {
    let cancelled = false;
    void fetchPodiumLeadIntake()
      .then((status) => {
        if (!cancelled) setPodiumLeadIntakePaused(status.podiumLeadIntakePaused);
      })
      .catch(() => {
        if (!cancelled) setPodiumLeadIntakePaused(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleMarkLeadSold = async (lead: SalesLead) => {
    if (markingSoldId === lead.id) return;
    setMarkingSoldId(lead.id);
    try {
      await onConvertLeadToSoldEstimate(lead);
    } finally {
      setMarkingSoldId(null);
    }
  };

  const handleSellEstimate = async (lead: SalesLead, estimate: SalesLeadEstimate) => {
    const key = `${lead.id}:${estimate.id}`;
    if (sellingEstimateKey === key || markingSoldId === lead.id) return;
    setSellingEstimateKey(key);
    setMarkingSoldId(lead.id);
    try {
      await onConvertLeadToSoldEstimate(lead, estimate);
      const nextSoldIds = new Set([
        ...(Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : []),
        estimate.id,
      ]);
      const hasMoreUnsold = lead.estimates.some((e) => !nextSoldIds.has(e.id));
      if (!hasMoreUnsold) {
        setPickEstimateLead((prev) => (prev?.id === lead.id ? null : prev));
      }
    } finally {
      setSellingEstimateKey(null);
      setMarkingSoldId(null);
    }
  };

  const handleUnsellEstimate = async (lead: SalesLead, estimate: SalesLeadEstimate) => {
    const key = `unsell:${lead.id}:${estimate.id}`;
    if (sellingEstimateKey === key || markingSoldId === lead.id) return;
    setSellingEstimateKey(key);
    setMarkingSoldId(lead.id);
    try {
      await onUnsellLeadEstimate(lead, estimate);
    } finally {
      setSellingEstimateKey(null);
      setMarkingSoldId(null);
    }
  };

  const selectedLead = useMemo(
    () => (selectedLeadId ? salesLeads.find((l) => l.id === selectedLeadId) || null : null),
    [salesLeads, selectedLeadId]
  );

  // Active (unsold) metrics for the header strip
  const pipelineMetrics = useMemo(() => {
    const activeLeads = salesLeads.filter(
      (l) => isSalesCrmLead(l) && !isJasonFutureLead(l) && (l.status === 'open' || l.status === 'follow_up')
    );
    const totalEstimates = activeLeads.reduce((sum, l) => sum + l.estimates.length, 0);
    const pipelineValue = activeLeads.reduce((sum, l) => {
      const { maxAmount } = getLeadEstimateSummary(l.estimates);
      return sum + maxAmount;
    }, 0);
    return {
      activeCount: activeLeads.length,
      totalEstimates,
      pipelineValue,
    };
  }, [salesLeads]);

  const customerDirectory = useMemo(
    () => buildCustomerDirectory({ salesLeads, installJobs, plumbingLeads }),
    [salesLeads, installJobs, plumbingLeads]
  );

  const handleSelectCustomer = (entry: CustomerDirectoryEntry) => {
    setSelectedCustomer(entry);
    setSearchQuery(entry.customerName);
  };

  const handleSaveCustomerLookup = async (payload: CustomerLookupSavePayload) => {
    const entry = selectedCustomer;
    if (!entry) return;
    for (const leadId of entry.leadIds) {
      const lead = salesLeads.find((l) => l.id === leadId);
      if (!lead) continue;
      const nextEstimates = lead.estimates.map((est) => {
        const match = payload.estimateUrls.find((item) => item.id === est.id);
        const nextUrl = match?.podiumUrl || est.podiumUrl || est.serviceTitanUrl;
        return { ...est, serviceTitanUrl: nextUrl, podiumUrl: nextUrl };
      });
      await onUpdateLead(leadId, {
        address: payload.address,
        customerPhone: payload.customerPhone,
        customerEmail: payload.customerEmail,
        estimatePageUrl: payload.podiumUrl,
        podiumPageUrl: payload.podiumUrl,
        estimates: nextEstimates,
      });
    }
    if (onUpdateJob) {
      for (const jobId of entry.jobIds) {
        const match = payload.estimateUrls.find((item) => item.jobId === jobId);
        await onUpdateJob(jobId, {
          address: payload.address,
          customerPhone: payload.customerPhone,
          customerEmail: payload.customerEmail,
          serviceTitanUrl: match?.podiumUrl || payload.podiumUrl,
          podiumUrl: match?.podiumUrl || payload.podiumUrl,
        });
      }
    }
    if (onUpdatePlumbingLead) {
      for (const plumbingId of entry.plumbingIds) {
        await onUpdatePlumbingLead(plumbingId, {
          address: payload.address,
          customerPhone: payload.customerPhone,
          customerEmail: payload.customerEmail,
          serviceTitanUrl: payload.podiumUrl,
          podiumUrl: payload.podiumUrl,
        });
      }
    }
  };

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = salesLeads.filter((lead) => {
      if (!isSalesCrmLead(lead) || isJasonFutureLead(lead)) return false;
      if (statusFilter === 'active') {
        if (lead.status !== 'open' && lead.status !== 'follow_up') return false;
      } else if (statusFilter !== 'all' && lead.status !== statusFilter) {
        return false;
      }

      if (!q) return true;
      const tagLabel =
        SALES_LEAD_TAG_OPTIONS.find((opt) => opt.value === lead.leadTag)?.label || '';
      const inName = lead.customerName.toLowerCase().includes(q);
      const inNotes = lead.notes.toLowerCase().includes(q);
      const inAddress = lead.address.toLowerCase().includes(q);
      const inPhone = lead.customerPhone.toLowerCase().includes(q);
      const inEmail = (lead.customerEmail || '').toLowerCase().includes(q);
      const inSource = (lead.source || '').toLowerCase().includes(q);
      const inJob = (lead.angiJobNumber || '').toLowerCase().includes(q);
      const inService = (lead.serviceDescription || lead.jobType || '').toLowerCase().includes(q);
      const inRep = (lead.salesRep || '').toLowerCase().includes(q);
      const inTag = tagLabel.toLowerCase().includes(q);
      const inHot = lead.isHot && 'hot'.includes(q);
      const inMassSave = leadHasMassSaveDiscount(lead) && 'mass save'.includes(q);
      const inFollowUp = (lead.followUpDate || '').toLowerCase().includes(q);
      const inEstimates = lead.estimates.some((e) => e.title.toLowerCase().includes(q));
      return (
        inName ||
        inNotes ||
        inAddress ||
        inPhone ||
        inEmail ||
        inSource ||
        inJob ||
        inService ||
        inRep ||
        inTag ||
        inHot ||
        inMassSave ||
        inFollowUp ||
        inEstimates
      );
    });

    list.sort((a, b) => {
      const cmp = (a.createdDate || '').localeCompare(b.createdDate || '');
      if (cmp !== 0) return sortDir === 'desc' ? -cmp : cmp;
      return a.customerName.localeCompare(b.customerName);
    });

    return list;
  }, [salesLeads, searchQuery, statusFilter, sortDir]);

  const futureLeads = useMemo(() => {
    return salesLeads
      .filter((lead) => isSalesCrmLead(lead) && isJasonFutureLead(lead))
      .sort((a, b) => {
        const dateCmp = (a.jasonJobStart || a.jasonJobDate || '').localeCompare(b.jasonJobStart || b.jasonJobDate || '');
        if (dateCmp !== 0) return dateCmp;
        return a.customerName.localeCompare(b.customerName);
      });
  }, [salesLeads]);

  return (
    <div className="space-y-3">
      {podiumLeadIntakePaused ? (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950"
        >
          Podium lead import is paused
        </div>
      ) : null}
      {/* Compact Top Toolbar: Search, Filter Tabs, and Primary CRM Actions */}
      <div className="bg-white border border-blue-200/80 rounded-lg px-3 py-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <CustomerNameLookup
            directory={customerDirectory}
            value={searchQuery}
            onChange={(value) => {
              setSearchQuery(value);
              if (!value.trim()) setSelectedCustomer(null);
            }}
            onSelect={handleSelectCustomer}
            placeholder="Type a customer name to pull lead details, estimates, and Open Podium..."
            id="sales-crm-name-lookup"
          />

          <div className="flex items-center gap-0.5 p-0.5 bg-blue-50/90 border border-blue-200/70 rounded-md overflow-x-auto">
            {(
              [
                { id: 'active', label: 'Active Unsold' },
                { id: 'open', label: 'Open' },
                { id: 'follow_up', label: 'Follow-Up' },
                { id: 'won', label: 'Sold' },
                { id: 'lost', label: 'Lost' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2 py-0.5 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-blue-900/75 hover:text-blue-950 hover:bg-white/70'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={podiumLeadIntakePaused}
            title={podiumLeadIntakePaused ? 'Podium lead import is paused' : undefined}
            onClick={() => {
              if (podiumLeadIntakePaused) return;
              setImportModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:bg-slate-400 disabled:hover:bg-slate-400 disabled:cursor-not-allowed"
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Import Lead</span>
          </button>
          {podiumLeadIntakePaused ? (
            <span className="text-[11px] font-semibold text-amber-900 whitespace-nowrap">
              Podium lead import is paused
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setSelectedLeadId(null);
              setCreatingNewLead(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Lead</span>
          </button>
        </div>
      </div>

      {selectedCustomer && (
        <CustomerLookupPanel
          entry={findCustomerByName(customerDirectory, selectedCustomer.customerName) || selectedCustomer}
          pageLabel="Sales CRM"
          onSave={handleSaveCustomerLookup}
        />
      )}

      <div className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setFutureOpen((open) => !open)}
          aria-expanded={futureOpen}
          className="w-full px-3.5 py-2 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between gap-2 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-blue-700" />
            <span className="text-xs font-bold text-blue-950">Future ({futureLeads.length})</span>
          </span>
          <ChevronDown className={`w-3.5 h-3.5 text-blue-700 transition-transform ${futureOpen ? '' : '-rotate-90'}`} />
        </button>
        {futureOpen ? (
          futureLeads.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">No upcoming Jason jobs from Podium.</div>
          ) : (
            <div className="p-2.5 space-y-1.5 bg-slate-50/50">
              {futureLeads.map((lead) => {
                const podiumUrl = resolvePodiumUrl(lead.podiumPageUrl, lead.estimatePageUrl);
                const when = lead.jasonJobStart
                  ? new Date(lead.jasonJobStart).toLocaleString('en-US', {
                      timeZone: 'America/New_York',
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : lead.jasonJobDate || '';
                return (
                  <article
                    key={lead.id}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-[13px] font-bold text-slate-900">{lead.customerName}</span>
                      {lead.customerPhone ? (
                        <span className="text-[11px] font-mono text-slate-600">{lead.customerPhone}</span>
                      ) : null}
                      {when ? <span className="text-[11px] text-slate-600">{when}</span> : null}
                    </div>
                    {lead.address ? <div className="text-[11px] text-slate-600">{lead.address}</div> : null}
                    {lead.jobType || lead.serviceDescription ? (
                      <div className="text-[11px] text-slate-700">{lead.jobType || lead.serviceDescription}</div>
                    ) : null}
                    {lead.notes ? <div className="text-[11px] text-slate-500 whitespace-pre-wrap">{lead.notes}</div> : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-semibold text-blue-800">Podium (Jason job)</span>
                      {podiumUrl ? (
                        <a
                          href={podiumUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900"
                        >
                          Open in Podium
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : null}
      </div>

      {/* Condensed Master Leads Container */}
      <div className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 bg-blue-50/80 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="w-3.5 h-3.5 text-blue-700" />
            <h2 className="text-xs font-bold text-blue-950">
              Sales Leads &amp; Unsold Estimates ({filteredLeads.length})
            </h2>
            <span className="text-blue-300" aria-hidden="true">·</span>
            <span className="text-[11px] font-mono tabular-nums text-blue-900">
              {pipelineMetrics.activeCount} Active · {pipelineMetrics.totalEstimates} Open{' '}
              {pipelineMetrics.totalEstimates === 1 ? 'Estimate' : 'Estimates'}
              {pipelineMetrics.pipelineValue > 0
                ? ` · ${formatUsd(pipelineMetrics.pipelineValue)} Top-Option Pipeline`
                : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-900 bg-white hover:bg-blue-50 border border-blue-200 rounded whitespace-nowrap transition-colors cursor-pointer"
          >
            <ArrowUpDown className="w-3 h-3 text-blue-700" />
            <span>Created: {sortDir === 'desc' ? 'Newest' : 'Oldest'}</span>
          </button>
        </div>

        {filteredLeads.length === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <p className="text-sm font-semibold text-slate-800">
              {salesLeads.length === 0
                ? 'No sales leads or unsold estimates tracked yet.'
                : 'No leads match your current filter or search.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {salesLeads.length === 0
                ? 'Use Import Lead to paste directly from Podium (text, screenshot, or PDF) or add a lead manually to track unsold estimates and follow-up notes.'
                : 'Try switching to All leads or clearing your search query.'}
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={podiumLeadIntakePaused}
                title={podiumLeadIntakePaused ? 'Podium lead import is paused' : undefined}
                onClick={() => {
                  if (podiumLeadIntakePaused) return;
                  setImportModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:bg-slate-400 disabled:hover:bg-slate-400 disabled:cursor-not-allowed"
              >
                <Inbox className="w-3.5 h-3.5" />
                <span>Import Lead from Podium</span>
              </button>
              {podiumLeadIntakePaused ? (
                <p className="w-full text-[11px] font-semibold text-amber-900">Podium lead import is paused</p>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setSelectedLeadId(null);
                  setCreatingNewLead(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Lead Manually</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-2.5 space-y-1.5 bg-slate-50/50">
            {filteredLeads.map((lead) => {
              const summary = getLeadEstimateSummary(lead.estimates);
              const safePageUrl = resolvePodiumUrl(
                lead.podiumPageUrl,
                lead.estimatePageUrl,
                lead.estimates.find((e) => Boolean(e.podiumUrl || e.serviceTitanUrl))?.podiumUrl,
                lead.estimates.find((e) => Boolean(e.serviceTitanUrl))?.serviceTitanUrl
              );
              const statusMeta =
                SALES_LEAD_STATUS_META[lead.status] || SALES_LEAD_STATUS_META.open;
              const outreachCount = countOutreachChecked(lead);
              const isHot = Boolean(lead.isHot);
              const hasMassSave = leadHasMassSaveDiscount(lead);
              const followUpDate = (lead.followUpDate || '').trim();
              const isTintedCard =
                lead.leadTag === 'has_questions' ||
                lead.leadTag === 'needs_time' ||
                lead.leadTag === 'no_reply';
              const cardSurfaceClass =
                lead.leadTag === 'has_questions'
                  ? 'bg-red-50 border-red-200 hover:bg-red-50/90'
                  : lead.leadTag === 'needs_time'
                    ? 'bg-blue-50 border-blue-200 hover:bg-blue-50/90'
                    : lead.leadTag === 'no_reply'
                      ? 'bg-slate-100 border-slate-300 hover:bg-slate-100/90'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/40';

              const openLeadCard = () => {
                setCreatingNewLead(false);
                setSelectedLeadId(lead.id);
              };

              return (
                <article
                  key={lead.id}
                  role="button"
                  tabIndex={0}
                  onClick={openLeadCard}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      openLeadCard();
                    }
                  }}
                  className={`group rounded-xl border px-3.5 py-2.5 transition-colors space-y-2 cursor-pointer shadow-xs ${cardSurfaceClass}`}
                >
                  {/* Compact Row 1: Identity + Metadata on Left, Controls on Right */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-1.5">
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="inline-flex items-center gap-0.5 min-w-0">
                        <span className="text-[13px] font-bold text-slate-900 group-hover:text-blue-700 group-hover:underline">
                          {lead.customerName}
                        </span>
                        <CopyNameButton name={lead.customerName} />
                      </span>

                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-600">
                        {formatLeadDate(lead.createdDate)}
                      </span>

                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-600">
                        {summary.count} est
                        {summary.maxAmount > 0 && (
                          <strong className="ml-1 text-slate-800">
                            {summary.minAmount > 0 && summary.minAmount !== summary.maxAmount
                              ? `${formatUsd(summary.minAmount)}–${formatUsd(summary.maxAmount)}`
                              : formatUsd(summary.maxAmount)}
                          </strong>
                        )}
                      </span>

                      {hasMassSave && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-100 text-blue-900 border border-blue-300 font-mono tabular-nums">
                          <Leaf className="w-2.5 h-2.5 text-blue-700" />
                          <span>
                            {lead.massSaveRebateAmount && lead.massSaveRebateAmount > 0
                              ? `Mass Save ${formatUsd(lead.massSaveRebateAmount)}`
                              : 'Mass Save'}
                          </span>
                        </span>
                      )}

                      {lead.salesRep && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="text-[11px] text-slate-600">{lead.salesRep}</span>
                        </>
                      )}

                      {isServiceTitanLead(lead) && (
                        <>
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-900 border border-emerald-200">
                            ServiceTitan
                          </span>
                          {serviceTitanEstimateSummary(lead) ? (
                            <span className="text-[11px] font-mono tabular-nums text-slate-600">
                              {serviceTitanEstimateSummary(lead)}
                            </span>
                          ) : null}
                        </>
                      )}

                      {isAngiLead(lead) && (
                        <>
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded bg-orange-50 text-orange-900 border border-orange-200">
                            Angi
                          </span>
                          {lead.angiJobNumber ? (
                            <span className="text-[11px] font-mono tabular-nums text-slate-600">
                              Job #{lead.angiJobNumber}
                            </span>
                          ) : null}
                          {lead.angiLeadType ? (
                            <span className="text-[11px] text-slate-600">{lead.angiLeadType}</span>
                          ) : null}
                        </>
                      )}
                    </div>

                    {/* Right Compact Action Controls */}
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      {isAngiLead(lead) && lead.angiUrl ? (
                        <a
                          href={lead.angiUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          title={`Open ${lead.customerName} in Angi`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-orange-800 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded whitespace-nowrap transition-colors"
                        >
                          <span>Open in Angi</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <a
                          href={safePageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          title={`Open ${lead.customerName} in Podium`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded whitespace-nowrap transition-colors"
                        >
                          <span>Open Podium</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onUpdateLead(lead.id, { isHot: !isHot });
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        aria-pressed={isHot}
                        title={isHot ? 'Remove Hot flag' : 'Mark lead as Hot'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border whitespace-nowrap transition-colors cursor-pointer ${
                          isHot
                            ? 'bg-red-600 hover:bg-red-700 text-white border-red-700 shadow-xs'
                            : 'bg-white hover:bg-red-50 text-slate-700 hover:text-red-700 border-slate-300'
                        }`}
                      >
                        <Flame className="w-3 h-3" />
                        <span>Hot</span>
                      </button>

                      <select
                        aria-label={`Lead reason for ${lead.customerName}`}
                        value={lead.leadTag || ''}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          void onUpdateLead(lead.id, {
                            leadTag: e.target.value as SalesLeadTag,
                          })
                        }
                        className="px-1.5 py-0.5 text-[11px] font-medium bg-white border border-slate-300 rounded text-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      >
                        <option value="">Stage / Reason...</option>
                        {SALES_LEAD_TAG_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`Status for ${lead.customerName}`}
                        disabled={markingSoldId === lead.id}
                        value={lead.status}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const nextStatus = e.target.value as SalesLeadStatus;
                          if (nextStatus === 'won' && lead.status !== 'won') {
                            if (lead.estimates.length === 1) {
                              void handleSellEstimate(lead, lead.estimates[0]);
                            } else if (lead.estimates.length > 1) {
                              setPickEstimateLead(lead);
                            } else {
                              void handleMarkLeadSold(lead);
                            }
                          } else {
                            void onUpdateLead(lead.id, { status: nextStatus });
                            if (nextStatus === 'follow_up') {
                              setPendingFollowUpFocusId(lead.id);
                            }
                          }
                        }}
                        className={`px-1.5 py-0.5 text-[11px] font-semibold rounded border cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:opacity-50 ${statusMeta.bgClass} ${statusMeta.borderClass} ${statusMeta.textClass}`}
                      >
                        {(Object.keys(SALES_LEAD_STATUS_META) as SalesLeadStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {SALES_LEAD_STATUS_META[s].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {isAngiLead(lead) && (
                    <div
                      className="grid gap-1.5 text-[11px] text-slate-700 sm:grid-cols-2"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      {(lead.serviceDescription || lead.jobType) && (
                        <div>
                          <span className="font-semibold text-slate-500">Service: </span>
                          {lead.serviceDescription || lead.jobType}
                        </div>
                      )}
                      {lead.receivedAt && (
                        <div>
                          <span className="font-semibold text-slate-500">Received: </span>
                          {formatReceivedAt(lead.receivedAt)}
                        </div>
                      )}
                      {lead.customerPhone && (
                        <div className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3 text-blue-700" />
                          <a
                            href={angiTelHref(lead.customerPhone)}
                            className="font-mono tabular-nums text-blue-700 hover:underline"
                          >
                            {formatPhoneDisplay(lead.customerPhone)}
                          </a>
                        </div>
                      )}
                      {lead.customerEmail && (
                        <div className="inline-flex items-center gap-1 min-w-0">
                          <Mail className="w-3 h-3 text-blue-700 shrink-0" />
                          <a
                            href={`mailto:${lead.customerEmail}`}
                            className="truncate text-blue-700 hover:underline"
                          >
                            {lead.customerEmail}
                          </a>
                        </div>
                      )}
                      {lead.address && (
                        <div className="sm:col-span-2">
                          <span className="font-semibold text-slate-500">Address: </span>
                          {lead.address}
                        </div>
                      )}
                      {(lead.comments || lead.notes) && (
                        <div className="sm:col-span-2">
                          <span className="font-semibold text-slate-500">Comments: </span>
                          {lead.comments || lead.notes}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Compact Row 2: Outreach Checkboxes + Follow-Up Date (when Follow-Up) + Wide Inline Notes */}
                  <div className="flex flex-col lg:flex-row lg:items-start gap-2.5 pt-1.5 border-t border-slate-200/70">
                    <div className="shrink-0 flex flex-wrap lg:flex-col items-start gap-x-3 gap-y-1.5 pt-0.5">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        {OUTREACH_FIELDS.map(({ key, label }) => {
                          const checked = Boolean(lead[key]);
                          return (
                            <label
                              key={key}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-800 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  void onUpdateLead(lead.id, { [key]: e.target.checked })
                                }
                                className="w-3 h-3 rounded border-slate-400 text-blue-700 focus:ring-blue-600/30 cursor-pointer"
                              />
                              <span>{label}</span>
                            </label>
                          );
                        })}
                        <span className="text-[10px] font-mono tabular-nums text-slate-500">
                          {outreachCount}/4
                        </span>
                      </div>

                      {lead.status === 'follow_up' && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-50 border border-amber-300 text-[11px] text-amber-950"
                        >
                          <Calendar className="w-3 h-3 text-amber-700 shrink-0" />
                          <span className="font-semibold">
                            {followUpDate ? formatLeadDate(followUpDate) : 'Follow-Up:'}
                          </span>
                          <input
                            ref={(el) => {
                              followUpInputRefs.current[lead.id] = el;
                            }}
                            type="date"
                            aria-label={`Follow-up date for ${lead.customerName}`}
                            value={followUpDate}
                            onChange={(e) =>
                              void onUpdateLead(lead.id, { followUpDate: e.target.value })
                            }
                            className="px-1 py-0 text-[11px] font-mono tabular-nums bg-white border border-amber-300 rounded text-slate-800 focus:outline-none focus:border-amber-500 cursor-pointer"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <InlineNotesCell
                        leadId={lead.id}
                        initialNotes={lead.notes}
                        mutedCard={isTintedCard}
                        onSaveNotes={async (id, nextNotes) => {
                          await onUpdateLead(id, { notes: nextNotes });
                        }}
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Lead Details Pop-Up Modal */}
      <SalesLeadModal
        lead={creatingNewLead ? null : selectedLead}
        open={creatingNewLead || Boolean(selectedLead)}
        workspace={workspace}
        onClose={() => {
          setCreatingNewLead(false);
          setSelectedLeadId(null);
        }}
        onSave={async (data, existingId) => {
          if (existingId) {
            await onUpdateLead(existingId, data);
          } else {
            await onCreateLead(data);
          }
        }}
        onDelete={onDeleteLead}
        onConvertToSoldEstimate={onConvertLeadToSoldEstimate}
        onUnsellEstimate={onUnsellLeadEstimate}
        onOpenStreetView={onOpenStreetView}
      />

      {/* Import Sales Lead Modal */}
      <ImportSalesLeadModal
        open={importModalOpen && !podiumLeadIntakePaused}
        workspace={workspace}
        getIdToken={getIdToken}
        onClose={() => setImportModalOpen(false)}
        onSaveLead={onCreateLead}
      />

      {/* Quick Estimate Picker when switching a multi-estimate lead to Sold */}
      {pickEstimateLead && (() => {
        const liveLead =
          salesLeads.find((l) => l.id === pickEstimateLead.id) || pickEstimateLead;
        const soldIds = Array.isArray(liveLead.soldEstimateIds)
          ? liveLead.soldEstimateIds
          : [];
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pick-estimate-title"
            onClick={() => setPickEstimateLead(null)}
          >
            <div
              className="bg-white border border-blue-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3
                    id="pick-estimate-title"
                    className="text-sm font-bold text-blue-950 truncate"
                  >
                    Which estimate sold for {liveLead.customerName}?
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Each sold estimate is added separately to Pending Estimate Import on Install Schedule so you can copy &amp; paste its Podium details.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPickEstimateLead(null)}
                  aria-label="Close picker"
                  className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-blue-100/70 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-2 max-h-[60vh] overflow-y-auto">
                {liveLead.estimates.map((est, idx) => {
                  const estKey = `${liveLead.id}:${est.id}`;
                  const isSellingThis = sellingEstimateKey === estKey;
                  const isAlreadySold = soldIds.includes(est.id);
                  return (
                    <div
                      key={est.id || idx}
                      className="p-2.5 rounded-md border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {est.title || `Estimate ${idx + 1}`}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                          {est.amount > 0 && (
                            <span className="font-bold text-slate-900">
                              {formatUsd(est.amount)}
                            </span>
                          )}
                          {est.estimateNumber && <span>#{est.estimateNumber}</span>}
                        </div>
                      </div>
                      {isAlreadySold ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold text-blue-800 bg-blue-100 border border-blue-300 whitespace-nowrap">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Sold</span>
                          </span>
                          <button
                            type="button"
                            disabled={markingSoldId === liveLead.id}
                            onClick={() => void handleUnsellEstimate(liveLead, est)}
                            title="Unsell this estimate"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {sellingEstimateKey === `unsell:${liveLead.id}:${est.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            <span>Unsell</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={markingSoldId === liveLead.id}
                          onClick={() => void handleSellEstimate(liveLead, est)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isSellingThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Sell Estimate</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={markingSoldId === liveLead.id}
                  onClick={async () => {
                    const target = liveLead;
                    setPickEstimateLead(null);
                    await handleMarkLeadSold(target);
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer disabled:opacity-50"
                >
                  Mark Sold without specific estimate
                </button>
                <button
                  type="button"
                  onClick={() => setPickEstimateLead(null)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  {soldIds.length > 0 ? 'Done' : 'Cancel'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
