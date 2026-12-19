import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Compass,
  ExternalLink,
  FileText,
  Leaf,
  MapPin,
  Phone,
  Search,
} from 'lucide-react';
import { InstallJob } from '../types/hvac';
import { formatShortDate, hasEstimateDeposit } from '../utils/scheduling';
import { normalizeHttpsUrl } from '../utils/leadParser';
import { jobHasMassSaveDiscount } from '../utils/massSave';
import { StreetViewTarget } from './StreetViewModal';
import { PhotoModalTarget } from './LeadPhotosModal';
import { CopyNameButton } from './CopyNameButton';

interface MassSaveViewProps {
  installJobs: InstallJob[];
  onEditInstall: (job: InstallJob) => void;
  onOpenStreetView: (target: StreetViewTarget) => void;
  onOpenPhotos: (target: PhotoModalTarget) => void;
}

type MassSaveFilter = 'all' | 'active_jobs' | 'completed' | 'closed';
type MassSaveSort = 'date_desc' | 'date_asc' | 'rebate_desc' | 'name_asc';

interface MassSaveSoldEstimateItem {
  key: string;
  id: string;
  customerName: string;
  customerPhone: string;
  address: string;
  lat?: number;
  lng?: number;
  statusLabel: string;
  statusToneClass: string;
  category: Exclude<MassSaveFilter, 'all'>;
  rebateAmount: number;
  totalAmount: number;
  dateStr: string;
  dateLabel: string;
  salesRep: string;
  summaryText: string;
  notes: string;
  serviceTitanUrl: string;
  photoCount: number;
  job: InstallJob;
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  const hasCents = Math.round(amount * 100) % 100 !== 0;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

function formatFullDate(dateStr: string): string {
  if (!dateStr) return '—';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateStr;
  return `${formatShortDate(dateStr)}, ${match[1]}`;
}

function getJobStatusPresentation(job: InstallJob): {
  statusLabel: string;
  toneClass: string;
  category: Exclude<MassSaveFilter, 'all'>;
} {
  if (job.status === 'completed') {
    return {
      statusLabel: 'Completed',
      toneClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      category: 'completed',
    };
  }
  if (job.status === 'cancelled') {
    return {
      statusLabel: 'Cancelled',
      toneClass: 'bg-slate-100 text-slate-600 border-slate-200',
      category: 'closed',
    };
  }
  if (job.status === 'in_progress') {
    return {
      statusLabel: 'In Progress',
      toneClass: 'bg-blue-50 text-blue-800 border-blue-200',
      category: 'active_jobs',
    };
  }
  if (job.startDate.trim()) {
    return {
      statusLabel: `Scheduled (${formatShortDate(job.startDate)})`,
      toneClass: 'bg-blue-50 text-blue-800 border-blue-200',
      category: 'active_jobs',
    };
  }
  if (hasEstimateDeposit(job)) {
    return {
      statusLabel: job.isFinanced ? 'Sold · Financed' : 'Sold · Deposited',
      toneClass: 'bg-sky-50 text-sky-800 border-sky-200',
      category: 'active_jobs',
    };
  }
  return {
    statusLabel: 'Sold · No Deposit',
    toneClass: 'bg-amber-50 text-amber-800 border-amber-200',
    category: 'active_jobs',
  };
}

export const MassSaveView: React.FC<MassSaveViewProps> = ({
  installJobs,
  onEditInstall,
  onOpenStreetView,
  onOpenPhotos,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<MassSaveFilter>('all');
  const [sortMode, setSortMode] = useState<MassSaveSort>('date_desc');

  const allMassSaveItems = useMemo<MassSaveSoldEstimateItem[]>(() => {
    const items: MassSaveSoldEstimateItem[] = [];

    for (const job of installJobs) {
      if (!jobHasMassSaveDiscount(job)) continue;
      const pres = getJobStatusPresentation(job);
      const dateStr = job.startDate || job.depositDate || job.soldDate || '';
      const dateLabel = job.startDate
        ? 'Install'
        : job.depositDate
          ? 'Deposit'
          : 'Sold';

      items.push({
        key: `job_${job.id}`,
        id: job.id,
        customerName: job.customerName,
        customerPhone: job.customerPhone || '',
        address: job.address || '',
        lat: job.lat,
        lng: job.lng,
        statusLabel: pres.statusLabel,
        statusToneClass: pres.toneClass,
        category: pres.category,
        rebateAmount: typeof job.massSaveRebateAmount === 'number' ? job.massSaveRebateAmount : 0,
        totalAmount: typeof job.saleAmount === 'number' ? job.saleAmount : 0,
        dateStr,
        dateLabel,
        salesRep: job.soldBy || '',
        summaryText: job.acceptedEquipment?.trim() || '',
        notes: job.notes || '',
        serviceTitanUrl: normalizeHttpsUrl(job.serviceTitanUrl),
        photoCount: job.photoCount || 0,
        job,
      });
    }

    return items;
  }, [installJobs]);

  const metrics = useMemo(() => {
    let totalRebates = 0;
    let activeJobsCount = 0;
    let completedCount = 0;
    let cancelledCount = 0;
    for (const item of allMassSaveItems) {
      totalRebates += item.rebateAmount;
      if (item.category === 'active_jobs') activeJobsCount += 1;
      else if (item.category === 'completed') completedCount += 1;
      else if (item.category === 'closed') cancelledCount += 1;
    }
    return {
      totalCount: allMassSaveItems.length,
      totalRebates: Math.round(totalRebates * 100) / 100,
      activeJobsCount,
      completedCount,
      cancelledCount,
    };
  }, [allMassSaveItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allMassSaveItems.filter((item) => {
      if (filter !== 'all' && item.category !== filter) return false;
      if (!q) return true;
      const hay = [
        item.customerName,
        item.customerPhone,
        item.address,
        item.statusLabel,
        item.salesRep,
        item.summaryText,
        item.notes,
        item.dateStr,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    list.sort((a, b) => {
      if (sortMode === 'rebate_desc') {
        if (b.rebateAmount !== a.rebateAmount) return b.rebateAmount - a.rebateAmount;
        return a.customerName.localeCompare(b.customerName);
      }
      if (sortMode === 'name_asc') {
        return a.customerName.localeCompare(b.customerName);
      }
      const dateA = a.dateStr || '';
      const dateB = b.dateStr || '';
      if (dateA && !dateB) return -1;
      if (!dateA && dateB) return 1;
      if (dateA !== dateB) {
        return sortMode === 'date_asc'
          ? dateA.localeCompare(dateB)
          : dateB.localeCompare(dateA);
      }
      return a.customerName.localeCompare(b.customerName);
    });

    return list;
  }, [allMassSaveItems, filter, searchQuery, sortMode]);

  return (
    <div className="space-y-4">
      {/* Toolbar: Search, Status Category Filter, and Sort */}
      <div className="bg-white border border-emerald-200/90 rounded-lg px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sold Mass Save estimates, addresses, equipment, rep..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
            />
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-emerald-50/90 border border-emerald-200/80 rounded-md overflow-x-auto">
            {(
              [
                { id: 'all', label: `All (${allMassSaveItems.length})` },
                { id: 'active_jobs', label: `Sold & Scheduled (${metrics.activeJobsCount})` },
                { id: 'completed', label: `Completed (${metrics.completedCount})` },
                { id: 'closed', label: `Cancelled (${metrics.cancelledCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  filter === tab.id
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-emerald-950/75 hover:text-emerald-950 hover:bg-white/75'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ArrowUpDown className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <select
            aria-label="Sort Mass Save records"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as MassSaveSort)}
            className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md text-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
          >
            <option value="date_desc">Date: Newest First</option>
            <option value="date_asc">Date: Oldest First</option>
            <option value="rebate_desc">Highest Mass Save Discount</option>
            <option value="name_asc">Customer Name (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Main Mass Save Directory */}
      <div className="bg-white border border-emerald-200/90 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-emerald-50/80 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Leaf className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-emerald-950">
              Mass Save Sold Estimates ({filteredItems.length})
            </h2>
            <span className="text-emerald-300" aria-hidden="true">·</span>
            <span className="text-xs font-mono tabular-nums font-semibold text-emerald-900">
              {metrics.totalRebates > 0
                ? `${formatUsd(metrics.totalRebates)} Total Tracked Discounts`
                : 'Showing sold estimates with a Mass Save discount'}
            </span>
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Leaf className="w-6 h-6 text-emerald-600/70 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">
              {allMassSaveItems.length === 0
                ? 'No sold estimates with a Mass Save discount yet.'
                : 'No Mass Save sold estimates match your current filter or search.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Turn on the Mass Save Rebate / Discount toggle on any sold estimate in Install Schedule — it will automatically appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredItems.map((item) => {
              const openItemDetails = () => onEditInstall(item.job);

              return (
                <div
                  key={item.key}
                  role="button"
                  tabIndex={0}
                  onClick={openItemDetails}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      openItemDetails();
                    }
                  }}
                  className="group px-4 py-2.5 hover:bg-emerald-50/40 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="inline-flex items-center gap-0.5 min-w-0">
                        <span className="text-sm font-bold text-slate-900 group-hover:text-blue-700 group-hover:underline">
                          {item.customerName}
                        </span>
                        <CopyNameButton name={item.customerName} />
                      </span>

                      <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono tabular-nums">
                        {item.rebateAmount > 0
                          ? `Mass Save ${formatUsd(item.rebateAmount)}`
                          : 'Mass Save Discount'}
                      </span>

                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${item.statusToneClass}`}
                      >
                        {item.statusLabel}
                      </span>

                      {item.totalAmount > 0 && (
                        <span className="text-xs font-mono tabular-nums font-semibold text-slate-700">
                          · {formatUsd(item.totalAmount)}
                        </span>
                      )}

                      {item.dateStr && (
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          · {item.dateLabel} {formatFullDate(item.dateStr)}
                        </span>
                      )}

                      {item.salesRep && (
                        <span className="text-[11px] text-slate-600">· {item.salesRep}</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                      {item.address && (
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate max-w-xs sm:max-w-md">{item.address}</span>
                        </span>
                      )}
                      {item.customerPhone && (
                        <a
                          href={`tel:${item.customerPhone.replace(/[^\d+]/g, '')}`}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-600 hover:text-blue-700"
                        >
                          <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>{item.customerPhone}</span>
                        </a>
                      )}
                      {item.summaryText && (
                        <span className="text-slate-600 truncate max-w-md">
                          {item.summaryText}
                        </span>
                      )}
                    </div>

                    {item.notes && (
                      <p className="text-[11px] text-slate-500 line-clamp-1">{item.notes}</p>
                    )}
                  </div>

                  {/* Right Action Controls */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {item.address && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenStreetView({
                            label: item.customerName,
                            address: item.address,
                            lat: item.lat,
                            lng: item.lng,
                          });
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        title="Open Google Street View"
                        className="p-1.5 text-blue-700 hover:bg-blue-50 border border-blue-200/70 rounded-md transition-colors cursor-pointer"
                      >
                        <Compass className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {item.serviceTitanUrl && (
                      <a
                        href={item.serviceTitanUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        title="Open in ServiceTitan"
                        className="p-1.5 text-blue-700 hover:bg-blue-50 border border-blue-200/70 rounded-md transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenPhotos({
                          entityType: 'job',
                          entityId: item.id,
                          customerName: item.customerName,
                          subtitle: item.address || 'Sold Estimate',
                          photoCount: item.photoCount,
                          mode: 'documents',
                        });
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      title="View or upload documents (pictures & PDFs)"
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
                        item.photoCount > 0
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>
                        {item.photoCount > 0 ? `Documents (${item.photoCount})` : 'Documents'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
