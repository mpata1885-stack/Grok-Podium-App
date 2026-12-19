import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  BadgeDollarSign,
  Check,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Search,
} from 'lucide-react';
import {
  InstallJob,
  JASON_EQUIPMENT_OPTIONS,
  JasonEquipmentType,
  VALIDATION_LIMITS,
} from '../types/hvac';
import { formatShortDate } from '../utils/scheduling';
import { normalizeHttpsUrl } from '../utils/leadParser';
import { CopyNameButton } from './CopyNameButton';

interface JasonsSalesViewProps {
  installJobs: InstallJob[];
  onUpdateJob: (
    jobId: string,
    updates: Partial<Omit<InstallJob, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onEditInstall: (job: InstallJob) => void;
}

type JasonFilter =
  | 'all'
  | 'pending'
  | 'not_paid'
  | 'paid_in_full'
  | 'commission_paid'
  | 'needs_review';

type JasonSort = 'date_desc' | 'date_asc' | 'name_asc' | 'amount_desc';

export function isJasonsCompletedSale(job: InstallJob): boolean {
  if (job.status !== 'completed') return false;
  const rep = (job.soldBy || '').trim();
  return /^jason(\b|\s|$)/i.test(rep);
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  const hasCents = Math.round(amount * 100) % 100 !== 0;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

function getJobDate(job: InstallJob): string {
  return (job.startDate || job.soldDate || '').trim();
}

interface JasonSaleCardProps {
  job: InstallJob;
  onUpdateJob: (
    jobId: string,
    updates: Partial<Omit<InstallJob, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onEditInstall: (job: InstallJob) => void;
}

const JasonSaleCard: React.FC<JasonSaleCardProps> = ({
  job,
  onUpdateJob,
  onEditInstall,
}) => {
  const [notesDraft, setNotesDraft] = useState(job.jasonSalesNotes || '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [savedNotesBadge, setSavedNotesBadge] = useState(false);

  useEffect(() => {
    setNotesDraft(job.jasonSalesNotes || '');
  }, [job.id, job.jasonSalesNotes]);

  const equipmentType: JasonEquipmentType = job.jasonEquipmentType || '';
  const isPaidInFull = Boolean(job.jasonPaidInFull);
  const isCommissionPaid = Boolean(job.jasonCommissionPaid);
  const isNeedsReview = Boolean(job.jasonNeedsReview);
  const isLowerMargin = Boolean(job.jasonLowerMargin);

  const notesDirty = notesDraft !== (job.jasonSalesNotes || '');

  const saveNotes = async () => {
    if (!notesDirty || savingNotes) return;
    setSavingNotes(true);
    try {
      await onUpdateJob(job.id, {
        jasonSalesNotes: notesDraft.slice(0, VALIDATION_LIMITS.notesMax),
      });
      setSavedNotesBadge(true);
      window.setTimeout(() => setSavedNotesBadge(false), 1800);
    } finally {
      setSavingNotes(false);
    }
  };

  // Card surface color rules:
  // - Commission Paid -> Dark Green card
  // - Paid in Full -> Light Green card
  // - Default -> White card
  const cardSurfaceClass = isCommissionPaid
    ? 'bg-emerald-800 border-emerald-950 text-white shadow-sm'
    : isPaidInFull
      ? 'bg-emerald-100 border-emerald-300 text-slate-900'
      : 'bg-white border-slate-200 text-slate-900';

  const cardRingClass = isNeedsReview
    ? isCommissionPaid
      ? 'ring-2 ring-orange-400'
      : 'ring-2 ring-orange-400 border-orange-400'
    : '';

  const getPrimaryToggleClass = (
    checked: boolean,
    variant: 'paid' | 'commission' | 'review'
  ) => {
    if (variant === 'review' && checked) {
      return 'bg-orange-500 border-orange-600 text-white shadow-sm hover:bg-orange-600';
    }
    if (isCommissionPaid) {
      return checked
        ? 'bg-white text-emerald-950 border-white shadow-sm hover:bg-emerald-50'
        : 'bg-emerald-900/75 border-emerald-500/80 text-white hover:bg-emerald-900';
    }
    if (isPaidInFull) {
      return checked
        ? 'bg-emerald-700 border-emerald-800 text-white shadow-sm hover:bg-emerald-800'
        : 'bg-white border-emerald-300 text-slate-900 hover:bg-emerald-50';
    }
    if (checked) {
      return 'bg-blue-700 border-blue-800 text-white shadow-sm hover:bg-blue-800';
    }
    return 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-slate-100';
  };

  const getSecondaryToggleClass = (checked: boolean) => {
    if (isCommissionPaid) {
      return checked
        ? 'bg-emerald-950/80 border-emerald-400 text-white'
        : 'bg-emerald-900/45 border-emerald-600/70 text-emerald-100 hover:bg-emerald-900/75';
    }
    if (isPaidInFull) {
      return checked
        ? 'bg-amber-600 border-amber-700 text-white'
        : 'bg-white/80 border-emerald-300 text-slate-700 hover:bg-white';
    }
    return checked
      ? 'bg-amber-600 border-amber-700 text-white'
      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50';
  };

  const displayDate = getJobDate(job);
  const safeStUrl = normalizeHttpsUrl(job.serviceTitanUrl);

  return (
    <article
      className={`rounded-lg border px-3 py-2.5 transition-colors flex flex-wrap lg:flex-nowrap items-center gap-x-2.5 gap-y-2 ${cardSurfaceClass} ${cardRingClass}`}
    >
      {/* Left: Customer Name, Amount, Date/Est#, Address */}
      <div className="min-w-[190px] flex-1 lg:flex-none lg:w-[225px] xl:w-[260px] shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => onEditInstall(job)}
            title={job.customerName}
            className={`text-xs sm:text-[13px] font-bold text-left hover:underline truncate cursor-pointer ${
              isCommissionPaid ? 'text-white' : 'text-slate-900'
            }`}
          >
            {job.customerName}
          </button>
          <CopyNameButton
            name={job.customerName}
            tone={isCommissionPaid ? 'inverse' : 'default'}
            size="xs"
          />
          {job.saleAmount !== undefined && job.saleAmount > 0 && (
            <span
              className={`text-xs font-mono tabular-nums font-bold shrink-0 ${
                isCommissionPaid ? 'text-emerald-100' : 'text-emerald-800'
              }`}
            >
              {formatUsd(job.saleAmount)}
            </span>
          )}
        </div>

        {(job.address.trim() || displayDate || job.estimateNumber) && (
          <div
            className={`flex items-center gap-1 text-[11px] min-w-0 mt-0.5 ${
              isCommissionPaid ? 'text-emerald-100/90' : 'text-slate-600'
            }`}
          >
            {job.address.trim() && (
              <>
                <MapPin
                  className={`w-3 h-3 shrink-0 ${
                    isCommissionPaid ? 'text-emerald-300' : 'text-slate-400'
                  }`}
                />
                <span className="truncate" title={job.address}>
                  {job.address}
                </span>
              </>
            )}
            {displayDate && (
              <span
                className={`font-mono tabular-nums shrink-0 ${
                  isCommissionPaid ? 'text-emerald-200' : 'text-slate-500'
                }`}
              >
                {job.address.trim() ? '· ' : ''}
                {formatShortDate(displayDate)}
              </span>
            )}
            {job.estimateNumber && (
              <span
                className={`font-mono shrink-0 ${
                  isCommissionPaid ? 'text-emerald-200' : 'text-slate-500'
                }`}
              >
                · #{job.estimateNumber}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Center: Prominent Primary Buttons (Paid in Full, Commission Paid, Needs Review) */}
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0">
        <button
          type="button"
          aria-pressed={isPaidInFull}
          onClick={() =>
            void onUpdateJob(job.id, { jasonPaidInFull: !isPaidInFull })
          }
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${getPrimaryToggleClass(
            isPaidInFull,
            'paid'
          )}`}
        >
          <CheckCircle2
            className={`w-3.5 h-3.5 shrink-0 ${isPaidInFull ? 'opacity-100' : 'opacity-45'}`}
          />
          <span>Paid in Full</span>
        </button>

        <button
          type="button"
          aria-pressed={isCommissionPaid}
          onClick={() =>
            void onUpdateJob(job.id, { jasonCommissionPaid: !isCommissionPaid })
          }
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${getPrimaryToggleClass(
            isCommissionPaid,
            'commission'
          )}`}
        >
          <BadgeDollarSign
            className={`w-3.5 h-3.5 shrink-0 ${isCommissionPaid ? 'opacity-100' : 'opacity-50'}`}
          />
          <span>Commission Paid</span>
        </button>

        <button
          type="button"
          aria-pressed={isNeedsReview}
          onClick={() =>
            void onUpdateJob(job.id, { jasonNeedsReview: !isNeedsReview })
          }
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${getPrimaryToggleClass(
            isNeedsReview,
            'review'
          )}`}
        >
          <AlertCircle
            className={`w-3.5 h-3.5 shrink-0 ${isNeedsReview ? 'opacity-100' : 'opacity-50'}`}
          />
          <span>Needs Review</span>
        </button>
      </div>

      {/* Right of Primary Buttons: HWH / Generator Dropdown + Lower Margin */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex flex-col">
          <label
            htmlFor={`jason-equip-${job.id}`}
            className={`text-[9px] font-medium leading-none mb-0.5 whitespace-nowrap ${
              isCommissionPaid ? 'text-emerald-200' : 'text-slate-500'
            }`}
          >
            HWH / Gen
          </label>
          <select
            id={`jason-equip-${job.id}`}
            aria-label="Hot Water Heater or Generator"
            title="Hot Water Heater or Generator"
            value={equipmentType}
            onChange={(e) => {
              const nextType = e.target.value as JasonEquipmentType;
              void onUpdateJob(job.id, {
                jasonEquipmentType: nextType,
                jasonHotWaterOrGenerator: Boolean(nextType),
              });
            }}
            className={`w-[126px] px-2 py-1 text-[11px] font-medium rounded-md border focus:outline-none focus:ring-2 cursor-pointer ${
              isCommissionPaid
                ? 'bg-emerald-900/75 border-emerald-600 text-white focus:ring-white/30 focus:border-white'
                : isPaidInFull
                  ? 'bg-white border-emerald-300 text-slate-900 focus:ring-emerald-600/20 focus:border-emerald-600'
                  : 'bg-white border-slate-300 text-slate-800 focus:ring-blue-600/20 focus:border-blue-600'
            }`}
          >
            <option value="" className="text-slate-900 bg-white">
              {''}
            </option>
            {JASON_EQUIPMENT_OPTIONS.map((opt) => (
              <option key={opt} value={opt} className="text-slate-900 bg-white">
                {opt}
              </option>
            ))}
          </select>
        </div>

        <label
          className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer select-none whitespace-nowrap transition-colors ${getSecondaryToggleClass(
            isLowerMargin
          )}`}
        >
          <input
            type="checkbox"
            checked={isLowerMargin}
            onChange={(e) =>
              void onUpdateJob(job.id, { jasonLowerMargin: e.target.checked })
            }
            className="w-3.5 h-3.5 accent-amber-600 cursor-pointer"
          />
          <span>Lower Margin</span>
        </label>
      </div>

      {/* Inline Single-Row Notes Input */}
      <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
        <input
          id={`jason-notes-${job.id}`}
          type="text"
          aria-label={`Notes for ${job.customerName}`}
          maxLength={VALIDATION_LIMITS.notesMax}
          value={notesDraft}
          title={notesDraft || 'Add commission, payment, or review notes...'}
          onChange={(e) => setNotesDraft(e.target.value)}
          onBlur={() => void saveNotes()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
              void saveNotes();
            }
          }}
          placeholder="Notes..."
          className={`w-full px-2.5 py-1.5 text-xs rounded-md border focus:outline-none focus:ring-2 ${
            isCommissionPaid
              ? 'bg-emerald-900/70 border-emerald-600 text-white placeholder:text-emerald-300/75 focus:ring-white/30 focus:border-white'
              : isPaidInFull
                ? 'bg-white/95 border-emerald-300 text-slate-900 placeholder:text-slate-400 focus:ring-emerald-600/20 focus:border-emerald-600'
                : 'bg-slate-50/70 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:ring-blue-600/20 focus:border-blue-600'
          }`}
        />
        {notesDirty && (
          <button
            type="button"
            disabled={savingNotes}
            onClick={() => void saveNotes()}
            className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isCommissionPaid
                ? 'bg-white text-emerald-950 hover:bg-emerald-50'
                : 'bg-blue-700 text-white hover:bg-blue-800'
            }`}
          >
            {savingNotes ? '...' : 'Save'}
          </button>
        )}
        {savedNotesBadge && !notesDirty && (
          <Check
            aria-label="Notes saved"
            className={`w-3.5 h-3.5 shrink-0 ${
              isCommissionPaid ? 'text-emerald-200' : 'text-emerald-700'
            }`}
          />
        )}
      </div>

      {/* Far Right: Open ServiceTitan Button */}
      {safeStUrl ? (
        <a
          href={safeStUrl}
          target="_blank"
          rel="noopener noreferrer"
          title={`Open ${job.customerName} in ServiceTitan`}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
            isCommissionPaid
              ? 'bg-emerald-900/75 hover:bg-emerald-900 border-emerald-500 text-white'
              : 'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-700'
          }`}
        >
          <span>Open ST</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      ) : (
        <button
          type="button"
          disabled
          title="No ServiceTitan link saved — click the customer name to add one"
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded border whitespace-nowrap shrink-0 opacity-50 cursor-not-allowed ${
            isCommissionPaid
              ? 'bg-emerald-900/40 border-emerald-700 text-emerald-200'
              : 'bg-slate-50 border-slate-200 text-slate-400'
          }`}
        >
          <span>Open ST</span>
          <ExternalLink className="w-3 h-3" />
        </button>
      )}
    </article>
  );
};

export const JasonsSalesView: React.FC<JasonsSalesViewProps> = ({
  installJobs,
  onUpdateJob,
  onEditInstall,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<JasonFilter>('pending');
  const [sortBy, setSortBy] = useState<JasonSort>('date_desc');

  const jasonsCompletedJobs = useMemo(
    () => installJobs.filter(isJasonsCompletedSale),
    [installJobs]
  );

  const metrics = useMemo(() => {
    let totalSales = 0;
    let paidInFullCount = 0;
    let commissionPaidCount = 0;
    let needsReviewCount = 0;
    let lowerMarginCount = 0;

    for (const job of jasonsCompletedJobs) {
      if (job.saleAmount && job.saleAmount > 0) totalSales += job.saleAmount;
      if (job.jasonPaidInFull) paidInFullCount += 1;
      if (job.jasonCommissionPaid) commissionPaidCount += 1;
      if (job.jasonNeedsReview) needsReviewCount += 1;
      if (job.jasonLowerMargin) lowerMarginCount += 1;
    }

    return {
      totalSales: Math.round(totalSales * 100) / 100,
      paidInFullCount,
      commissionPaidCount,
      needsReviewCount,
      lowerMarginCount,
    };
  }, [jasonsCompletedJobs]);

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matched = jasonsCompletedJobs.filter((job) => {
      if (activeFilter === 'pending' && job.jasonCommissionPaid) return false;
      if (activeFilter === 'not_paid' && job.jasonPaidInFull) return false;
      if (activeFilter === 'paid_in_full' && !job.jasonPaidInFull) return false;
      if (activeFilter === 'commission_paid' && !job.jasonCommissionPaid) return false;
      if (activeFilter === 'needs_review' && !job.jasonNeedsReview) return false;

      if (!q) return true;
      const haystack = [
        job.customerName,
        job.address,
        job.jobType,
        job.acceptedEquipment,
        job.jasonEquipmentType,
        job.estimateNumber,
        job.notes,
        job.jasonSalesNotes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'name_asc') {
        return a.customerName.localeCompare(b.customerName);
      }
      if (sortBy === 'amount_desc') {
        return (b.saleAmount || 0) - (a.saleAmount || 0);
      }
      const dateA = getJobDate(a);
      const dateB = getJobDate(b);
      if (dateA && !dateB) return -1;
      if (!dateA && dateB) return 1;
      if (dateA !== dateB) {
        return sortBy === 'date_asc' ? dateA.localeCompare(dateB) : dateB.localeCompare(dateA);
      }
      return a.customerName.localeCompare(b.customerName);
    });
  }, [jasonsCompletedJobs, searchQuery, activeFilter, sortBy]);

  return (
    <div className="space-y-5">
      {/* Compact Summary Bar */}
      <div className="bg-white border border-blue-200/80 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
          <div className="flex items-center gap-2">
            <BadgeDollarSign className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-bold text-slate-900">
              Completed Jobs Sold by Jason ({jasonsCompletedJobs.length})
            </span>
          </div>
          <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
            |
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-200 border border-emerald-400 inline-block" />
            <span>
              Paid in Full: <strong className="font-mono tabular-nums">{metrics.paidInFullCount}</strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-800 border border-emerald-950 inline-block" />
            <span>
              Commission Paid:{' '}
              <strong className="font-mono tabular-nums">{metrics.commissionPaidCount}</strong>
            </span>
          </span>
          {metrics.needsReviewCount > 0 && (
            <span className="inline-flex items-center gap-1.5 text-orange-700 font-semibold">
              <AlertCircle className="w-3.5 h-3.5 text-orange-500" />
              <span>
                Needs Review: <strong className="font-mono tabular-nums">{metrics.needsReviewCount}</strong>
              </span>
            </span>
          )}
          {metrics.lowerMarginCount > 0 && (
            <span className="text-slate-700">
              Lower Margin: <strong className="font-mono tabular-nums">{metrics.lowerMarginCount}</strong>
            </span>
          )}
        </div>
        {metrics.totalSales > 0 && (
          <div className="flex items-baseline gap-2 shrink-0">
            <span className="text-xs text-slate-500 font-medium">Completed Volume:</span>
            <span className="text-sm font-mono tabular-nums font-bold text-emerald-700">
              {formatUsd(metrics.totalSales)}
            </span>
          </div>
        )}
      </div>

      {/* Search, Filter & Sort Toolbar */}
      <div className="bg-white border border-blue-200/80 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[210px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search customer, address, notes..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter Jason's completed sales"
            value={activeFilter}
            onChange={(e) => setActiveFilter(e.target.value as JasonFilter)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="pending">
              Commission Unpaid ({jasonsCompletedJobs.length - metrics.commissionPaidCount})
            </option>
            <option value="not_paid">
              Not Paid ({jasonsCompletedJobs.length - metrics.paidInFullCount})
            </option>
            <option value="all">All Completed ({jasonsCompletedJobs.length})</option>
            <option value="paid_in_full">Paid in Full ({metrics.paidInFullCount})</option>
            <option value="commission_paid">
              Commission Paid ({metrics.commissionPaidCount})
            </option>
            <option value="needs_review">Needs Review ({metrics.needsReviewCount})</option>
          </select>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              aria-label="Sort Jason's sales"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as JasonSort)}
              className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="date_desc">Date: Newest First</option>
              <option value="date_asc">Date: Oldest First</option>
              <option value="name_asc">Name: A to Z</option>
              <option value="amount_desc">Sale Amount: High to Low</option>
            </select>
          </div>
        </div>
      </div>

      {/* Cards Grid */}
      {jasonsCompletedJobs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center space-y-2">
          <BadgeDollarSign className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">
            No completed jobs sold by Jason yet.
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Any install job with <strong>Sold By: Jason</strong> automatically appears here once it is marked <strong>Completed</strong>.
          </p>
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700">
            No completed Jason sales match your current filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setActiveFilter('all');
            }}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Clear search and filter
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredJobs.map((job) => (
            <JasonSaleCard
              key={job.id}
              job={job}
              onUpdateJob={onUpdateJob}
              onEditInstall={onEditInstall}
            />
          ))}
        </div>
      )}
    </div>
  );
};
