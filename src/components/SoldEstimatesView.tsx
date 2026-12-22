import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  Inbox,
  MapPin,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  InstallJob,
  PlumbingLead,
  SalesLead,
  SOLD_BY_OPTIONS,
  Technician,
} from '../types/hvac';
import { resolvePodiumUrl } from '../utils/podium';
import {
  buildCustomerDirectory,
  CustomerDirectoryEntry,
  findCustomerByName,
} from '../utils/customerDirectory';
import { CustomerNameLookup } from './CustomerNameLookup';
import { CustomerLookupPanel, CustomerLookupSavePayload } from './CustomerLookupPanel';
import {
  extractTownFromAddress,
  formatDurationDays,
  formatShortDate,
  hasEstimateDeposit,
  sortInstallsByUrgency,
} from '../utils/scheduling';
import { StreetViewTarget } from './StreetViewModal';
import { CopyNameButton } from './CopyNameButton';

interface SoldEstimatesViewProps {
  technicians: Technician[];
  installJobs: InstallJob[];
  salesLeads?: SalesLead[];
  plumbingLeads?: PlumbingLead[];
  onUpdateLead?: (
    leadId: string,
    updates: Partial<Omit<SalesLead, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onUpdatePlumbingLead?: (
    leadId: string,
    updates: Partial<Omit<PlumbingLead, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onEditInstall: (job: InstallJob) => void;
  onImportEstimateForJob?: (job: InstallJob) => void;
  onQuickAssignInstall: (
    job: InstallJob,
    startDate: string,
    assignedTechIds: string[]
  ) => Promise<void>;
  onMarkCompleted: (job: InstallJob) => Promise<void>;
  onRestoreJob?: (job: InstallJob) => Promise<void>;
  onUpdateJob: (
    jobId: string,
    updates: Partial<Omit<InstallJob, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onOpenStreetView: (target: StreetViewTarget) => void;
}

type SectionKey =
  | 'pending_import'
  | 'no_deposit'
  | 'deposited_unscheduled'
  | 'scheduled'
  | 'completed'
  | 'cancelled';

type SectionSortMode = 'default' | 'date_desc' | 'date_asc' | 'sold_desc' | 'sold_asc';

function compareOptionalDates(
  dateA: string | undefined,
  dateB: string | undefined,
  dir: 'asc' | 'desc',
  fallbackNameA: string,
  fallbackNameB: string
): number {
  const a = (dateA || '').trim();
  const b = (dateB || '').trim();
  if (a && !b) return -1;
  if (!a && b) return 1;
  if (a && b && a !== b) {
    return dir === 'asc' ? a.localeCompare(b) : b.localeCompare(a);
  }
  return fallbackNameA.localeCompare(fallbackNameB);
}

function isPendingEstimateImport(job: InstallJob): boolean {
  return (
    job.status !== 'cancelled' &&
    job.status !== 'completed' &&
    !job.startDate.trim() &&
    job.jobType === 'Pending Estimate Import'
  );
}

function isSafeHttpsUrl(url: string | undefined): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

function formatCurrency(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  const hasCents = Math.round(amount * 100) % 100 !== 0;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

function getSectionMetrics(jobs: InstallJob[]) {
  let totalSales = 0;
  let totalDeposits = 0;
  let totalDays = 0;
  let financedCount = 0;

  for (const job of jobs) {
    if (job.saleAmount && job.saleAmount > 0) totalSales += job.saleAmount;
    if (job.depositAmount && job.depositAmount > 0) totalDeposits += job.depositAmount;
    if (job.durationDays && job.durationDays > 0) totalDays += job.durationDays;
    if (job.isFinanced) financedCount += 1;
  }

  return {
    totalSales: Math.round(totalSales * 100) / 100,
    totalDeposits: Math.round(totalDeposits * 100) / 100,
    totalDays: Math.round(totalDays * 100) / 100,
    financedCount,
  };
}

function formatSubtotal(jobs: InstallJob[]): string {
  return formatCurrency(getSectionMetrics(jobs).totalSales);
}

export const SoldEstimatesView: React.FC<SoldEstimatesViewProps> = ({
  technicians,
  installJobs,
  salesLeads = [],
  plumbingLeads = [],
  onUpdateLead,
  onUpdatePlumbingLead,
  onEditInstall,
  onImportEstimateForJob,
  onMarkCompleted,
  onRestoreJob,
  onUpdateJob,
  onOpenStreetView,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDirectoryEntry | null>(null);
  const [soldByFilter, setSoldByFilter] = useState<string>('all');
  const [emergencyOnly, setEmergencyOnly] = useState(false);
  const [completingJobId, setCompletingJobId] = useState<string | null>(null);
  const [restoringJobId, setRestoringJobId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<SectionKey, boolean>>({
    pending_import: true,
    no_deposit: true,
    deposited_unscheduled: true,
    scheduled: true,
    completed: false,
    cancelled: false,
  });
  const [sectionSort, setSectionSort] = useState<Record<SectionKey, SectionSortMode>>({
    pending_import: 'sold_desc',
    deposited_unscheduled: 'default',
    scheduled: 'default',
    no_deposit: 'default',
    completed: 'date_desc',
    cancelled: 'date_desc',
  });

  const techNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of technicians) {
      map[t.id] = t.name;
    }
    return map;
  }, [technicians]);

  // Include any legacy salesperson names present on older saved jobs in the filter dropdown
  const availableSalesReps = useMemo(() => {
    const set = new Set<string>(SOLD_BY_OPTIONS);
    for (const job of installJobs) {
      if (job.soldBy && job.soldBy.trim()) {
        set.add(job.soldBy.trim());
      }
    }
    return Array.from(set);
  }, [installJobs]);

  const customerDirectory = useMemo(
    () => buildCustomerDirectory({ salesLeads, installJobs, plumbingLeads }),
    [salesLeads, installJobs, plumbingLeads]
  );

  const handleSaveCustomerLookup = async (payload: CustomerLookupSavePayload) => {
    const entry = selectedCustomer;
    if (!entry) return;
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
    if (onUpdateLead) {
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

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return installJobs.filter((j) => {
      if (emergencyOnly && j.urgency !== 'emergency') return false;
      if (soldByFilter !== 'all' && (j.soldBy || '').trim() !== soldByFilter) return false;
      if (!q) return true;
      const hay = [
        j.customerName,
        j.customerPhone || '',
        j.address,
        j.acceptedEquipment || '',
        j.jobType,
        j.estimateNumber || '',
        j.soldBy || '',
        j.status,
        j.startDate || '',
        j.depositDate || '',
        j.neededByDate || '',
        j.preferredTimingNotes || '',
        j.hasMassSaveRebate ? 'mass save rebate' : '',
        j.notes,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [installJobs, searchQuery, soldByFilter, emergencyOnly]);

  const sections = useMemo(() => {
    const pendingImport: InstallJob[] = [];
    const noDeposit: InstallJob[] = [];
    const depositedUnscheduled: InstallJob[] = [];
    const scheduled: InstallJob[] = [];
    const completed: InstallJob[] = [];
    const cancelled: InstallJob[] = [];

    for (const job of filteredJobs) {
      if (job.status === 'cancelled') {
        cancelled.push(job);
      } else if (job.status === 'completed') {
        completed.push(job);
      } else if (isPendingEstimateImport(job)) {
        pendingImport.push(job);
      } else if (!job.startDate.trim()) {
        if (hasEstimateDeposit(job)) {
          depositedUnscheduled.push(job);
        } else {
          noDeposit.push(job);
        }
      } else {
        scheduled.push(job);
      }
    }

    const sortSection = (
      list: InstallJob[],
      key: SectionKey,
      defaultSorter: (items: InstallJob[]) => InstallJob[]
    ): InstallJob[] => {
      const mode = sectionSort[key];
      if (mode === 'default') return defaultSorter(list);

      return [...list].sort((a, b) => {
        if (mode === 'sold_desc' || mode === 'sold_asc') {
          return compareOptionalDates(
            a.soldDate,
            b.soldDate,
            mode === 'sold_asc' ? 'asc' : 'desc',
            a.customerName,
            b.customerName
          );
        }

        const primaryDateA =
          key === 'deposited_unscheduled'
            ? a.depositDate || a.soldDate
            : key === 'scheduled' || key === 'completed' || key === 'cancelled'
              ? a.startDate || a.soldDate
              : a.soldDate;
        const primaryDateB =
          key === 'deposited_unscheduled'
            ? b.depositDate || b.soldDate
            : key === 'scheduled' || key === 'completed' || key === 'cancelled'
              ? b.startDate || b.soldDate
              : b.soldDate;

        return compareOptionalDates(
          primaryDateA,
          primaryDateB,
          mode === 'date_asc' ? 'asc' : 'desc',
          a.customerName,
          b.customerName
        );
      });
    };

    return {
      pending_import: sortSection(pendingImport, 'pending_import', (items) =>
        [...items].sort((a, b) =>
          compareOptionalDates(a.soldDate, b.soldDate, 'desc', a.customerName, b.customerName)
        )
      ),
      no_deposit: sortSection(noDeposit, 'no_deposit', sortInstallsByUrgency),
      deposited_unscheduled: sortSection(
        depositedUnscheduled,
        'deposited_unscheduled',
        sortInstallsByUrgency
      ),
      scheduled: sortSection(scheduled, 'scheduled', (items) =>
        [...items].sort((a, b) => {
          if (a.urgency === 'emergency' && b.urgency !== 'emergency') return -1;
          if (b.urgency === 'emergency' && a.urgency !== 'emergency') return 1;
          return compareOptionalDates(
            a.startDate,
            b.startDate,
            'asc',
            a.customerName,
            b.customerName
          );
        })
      ),
      completed: sortSection(completed, 'completed', (items) =>
        [...items].sort((a, b) =>
          compareOptionalDates(
            a.startDate || a.soldDate,
            b.startDate || b.soldDate,
            'desc',
            a.customerName,
            b.customerName
          )
        )
      ),
      cancelled: sortSection(cancelled, 'cancelled', (items) =>
        [...items].sort((a, b) =>
          compareOptionalDates(
            a.startDate || a.soldDate,
            b.startDate || b.soldDate,
            'desc',
            a.customerName,
            b.customerName
          )
        )
      ),
    };
  }, [filteredJobs, sectionSort]);

  const sortOptionsBySection: Record<
    SectionKey,
    Array<{ value: SectionSortMode; label: string }>
  > = {
    pending_import: [
      { value: 'sold_desc', label: 'Sold Date: Newest' },
      { value: 'sold_asc', label: 'Sold Date: Oldest' },
    ],
    deposited_unscheduled: [
      { value: 'default', label: 'Sort: Urgency' },
      { value: 'date_desc', label: 'Deposit Date: Newest' },
      { value: 'date_asc', label: 'Deposit Date: Oldest' },
      { value: 'sold_desc', label: 'Sold Date: Newest' },
      { value: 'sold_asc', label: 'Sold Date: Oldest' },
    ],
    scheduled: [
      { value: 'default', label: 'Sort: Urgency & Start' },
      { value: 'date_asc', label: 'Start Date: Soonest' },
      { value: 'date_desc', label: 'Start Date: Latest' },
      { value: 'sold_desc', label: 'Sold Date: Newest' },
      { value: 'sold_asc', label: 'Sold Date: Oldest' },
    ],
    no_deposit: [
      { value: 'default', label: 'Sort: Urgency' },
      { value: 'sold_desc', label: 'Sold Date: Newest' },
      { value: 'sold_asc', label: 'Sold Date: Oldest' },
    ],
    completed: [
      { value: 'date_desc', label: 'Install Date: Newest' },
      { value: 'date_asc', label: 'Install Date: Oldest' },
      { value: 'sold_desc', label: 'Sold Date: Newest' },
      { value: 'sold_asc', label: 'Sold Date: Oldest' },
    ],
    cancelled: [
      { value: 'date_desc', label: 'Date: Newest' },
      { value: 'date_asc', label: 'Date: Oldest' },
      { value: 'sold_desc', label: 'Sold Date: Newest' },
      { value: 'sold_asc', label: 'Sold Date: Oldest' },
    ],
  };

  const toggleSection = (key: SectionKey) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isSearching = Boolean(searchQuery.trim() || soldByFilter !== 'all' || emergencyOnly);

  const sectionDefs: Array<{
    key: SectionKey;
    title: string;
    subtitle: string;
    volumeLabel: string;
    volumeToneClass: string;
    headerBgClass: string;
    borderClass: string;
    emptyText: string;
    jobs: InstallJob[];
    hideVolume?: boolean;
    showImportEstimateButton?: boolean;
    showAutoAssign?: boolean;
    showScheduleInfo?: boolean;
    showCompleteButton?: boolean;
    showRestoreButton?: boolean;
  }> = [
    ...(sections.pending_import.length > 0
      ? [
          {
            key: 'pending_import' as SectionKey,
            title: 'Pending Estimate Import',
            subtitle: 'Marked Sold in Sales CRM · Click Import Estimate to copy & paste the approved Podium data',
            volumeLabel: 'Awaiting Import',
            volumeToneClass: 'text-orange-800',
            headerBgClass: 'bg-orange-50/80 hover:bg-orange-50 border-orange-200',
            borderClass: 'border-orange-200',
            emptyText: 'No sold leads waiting on estimate import. When you mark a lead Sold in Sales CRM, it appears here.',
            jobs: sections.pending_import,
            hideVolume: true,
            showImportEstimateButton: true,
          },
        ]
      : []),
    {
      key: 'deposited_unscheduled',
      title: 'With Deposits — Unscheduled',
      subtitle: 'Deposit received or financed · Synced live below the Weekly Dispatch Board',
      volumeLabel: 'Total Unscheduled Deposits Volume',
      volumeToneClass: 'text-blue-700',
      headerBgClass: 'bg-blue-50/85 hover:bg-blue-50 border-blue-200',
      borderClass: 'border-blue-200',
      emptyText: 'No deposited estimates waiting to be scheduled.',
      jobs: sections.deposited_unscheduled,
    },
    {
      key: 'scheduled',
      title: 'Scheduled Installs',
      subtitle: 'Booked on the Weekly Install Crew Schedule or currently in progress',
      volumeLabel: 'Total Scheduled Sales Volume',
      volumeToneClass: 'text-teal-800',
      headerBgClass: 'bg-teal-50/80 hover:bg-teal-50 border-teal-200',
      borderClass: 'border-teal-200',
      emptyText: 'No scheduled installs match your current filter.',
      jobs: sections.scheduled,
      showScheduleInfo: true,
      showCompleteButton: true,
    },
    {
      key: 'no_deposit',
      title: 'Sold Estimates — No Deposit',
      subtitle: 'Waiting on deposit payment or financing approval · Hidden from Dispatch Board queue',
      volumeLabel: 'Total No-Deposit Sales Volume',
      volumeToneClass: 'text-amber-800',
      headerBgClass: 'bg-amber-50/75 hover:bg-amber-50 border-amber-200/80',
      borderClass: 'border-amber-200/90',
      emptyText: 'No sold estimates waiting on a deposit.',
      jobs: sections.no_deposit,
    },
    {
      key: 'completed',
      title: 'Completed Installs',
      subtitle: 'Finished installations and archived sold estimates',
      volumeLabel: 'Total Completed Sales Volume',
      volumeToneClass: 'text-emerald-700',
      headerBgClass: 'bg-emerald-50/75 hover:bg-emerald-50 border-emerald-200',
      borderClass: 'border-emerald-200',
      emptyText: 'No completed installs recorded yet.',
      jobs: sections.completed,
      showScheduleInfo: true,
    },
    ...(sections.cancelled.length > 0
      ? [
          {
            key: 'cancelled' as SectionKey,
            title: 'Cancelled Installs',
            subtitle: 'Cancelled estimates preserved in your database · Click Restore Job to return to active pipeline',
            volumeLabel: 'Total Cancelled Volume',
            volumeToneClass: 'text-slate-500',
            headerBgClass: 'bg-slate-50 hover:bg-slate-100/70 border-slate-200',
            borderClass: 'border-slate-200',
            emptyText: 'No cancelled installs.',
            jobs: sections.cancelled,
            showScheduleInfo: true,
            showRestoreButton: true,
          },
        ]
      : []),
  ];

  const renderEstimateRow = (
    job: InstallJob,
    opts: {
      showImportEstimateButton?: boolean;
      showAutoAssign?: boolean;
      showScheduleInfo?: boolean;
      showCompleteButton?: boolean;
      showRestoreButton?: boolean;
    }
  ) => {
    const isEmergency = job.urgency === 'emergency';
    const isScheduledJob =
      job.status !== 'completed' &&
      job.status !== 'cancelled' &&
      Boolean(job.startDate.trim());
    const gaveSchedule = Boolean(job.gaveSchedule);
    const electricChecked = Boolean(job.electricChecked);
    const hideElectricButton = /^(no|n\/?a)$/i.test((job.electrical || '').trim());
    const needsGaveScheduleOrange = isScheduledJob && !gaveSchedule;
    const hasDeposit = hasEstimateDeposit(job);
    const needsDepositWarning = isScheduledJob && !hasDeposit;
    const isCompleting = completingJobId === job.id;
    const isRestoring = restoringJobId === job.id;
    const town = extractTownFromAddress(job.address);
    const daysFormatted = formatDurationDays(job.durationDays);
    const daysText = daysFormatted
      ? `${daysFormatted} ${Number(daysFormatted) === 1 ? 'day' : 'days'}`
      : '';
    const equipmentAndNotes = [job.acceptedEquipment?.trim(), job.notes?.trim()]
      .filter(Boolean)
      .join(' · ');

    const assignedNames = job.assignedTechIds
      .map((id) => techNameById[id])
      .filter(Boolean)
      .join(', ');

    return (
      <div
        key={job.id}
        role="button"
        tabIndex={0}
        onClick={() => onEditInstall(job)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onEditInstall(job);
          }
        }}
        className={`px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors cursor-pointer ${
          needsGaveScheduleOrange
            ? 'bg-orange-100 hover:bg-orange-200/80 border-l-4 border-l-orange-500 border-b border-orange-200 last:border-b-0'
            : isEmergency
              ? 'bg-red-50 hover:bg-red-100/80 border-b border-red-200 last:border-b-0'
              : 'hover:bg-slate-50/70'
        }`}
      >
        <div className="space-y-1 min-w-0 flex-1">
          {/* Primary Row: Name · Town · Deposit Yes/No · Days */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            {isEmergency && (
              <span className="font-bold inline-flex items-center gap-1 text-red-700 uppercase tracking-wide">
                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                Emergency
              </span>
            )}
            <span className="inline-flex items-center gap-1 min-w-0">
              <span
                className={`font-bold text-sm ${isEmergency ? 'text-red-950' : 'text-slate-900'}`}
              >
                {job.customerName}
              </span>
              <CopyNameButton name={job.customerName} />
            </span>
            <span className="text-slate-300">·</span>
            <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>{town}</span>
            </span>
            {job.address.trim() && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenStreetView({
                    label: job.customerName,
                    address: job.address,
                    lat: job.lat,
                    lng: job.lng,
                  });
                }}
                title={`Open Google Street View for ${job.address}`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Compass className="w-3 h-3" />
                <span>Street View</span>
              </button>
            )}
            {opts.showImportEstimateButton ? (
              <>
                {job.estimateNumber && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono tabular-nums font-semibold text-blue-800">
                      #{job.estimateNumber}
                    </span>
                  </>
                )}
                {typeof job.saleAmount === 'number' && job.saleAmount > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {formatCurrency(job.saleAmount)}
                    </span>
                  </>
                )}
                {job.soldDate && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">
                      Sold:{' '}
                      <strong className="font-mono tabular-nums text-slate-800">
                        {formatShortDate(job.soldDate)}
                      </strong>
                    </span>
                  </>
                )}
                {job.soldBy && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">
                      Rep: <strong className="text-slate-800">{job.soldBy}</strong>
                    </span>
                  </>
                )}
              </>
            ) : (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-slate-600">
                  Deposit:{' '}
                  <strong className={hasDeposit ? 'text-emerald-700' : 'text-amber-800'}>
                    {hasDeposit
                      ? job.depositDate
                        ? `Yes (${formatShortDate(job.depositDate)})`
                        : 'Yes'
                      : 'No'}
                  </strong>
                </span>
                {job.soldDate && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">
                      Sold:{' '}
                      <strong className="font-mono tabular-nums text-slate-800">
                        {formatShortDate(job.soldDate)}
                      </strong>
                    </span>
                  </>
                )}
                {job.hasMassSaveRebate && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">
                      Mass Save:{' '}
                      <strong className="font-mono tabular-nums text-emerald-700">
                        {job.massSaveRebateAmount && job.massSaveRebateAmount > 0
                          ? formatCurrency(job.massSaveRebateAmount)
                          : 'Yes'}
                      </strong>
                    </span>
                  </>
                )}
                {daysText && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-slate-800">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{daysText}</span>
                    </span>
                  </>
                )}
                {needsDepositWarning && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="font-bold text-red-700 uppercase tracking-wide">
                      DEPOSIT NEEDED
                    </span>
                  </>
                )}
              </>
            )}
            {job.status === 'in_progress' && (
              <>
                <span className="text-slate-300">·</span>
                <span className="font-semibold text-blue-700">In Progress</span>
              </>
            )}
            {job.status === 'completed' && (
              <>
                <span className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Completed
                </span>
              </>
            )}
            {job.status === 'cancelled' && (
              <>
                <span className="text-slate-300">·</span>
                <span className="font-semibold text-slate-500">Cancelled</span>
              </>
            )}
          </div>

          {/* Equipment / Install Notes (single-line truncated to whatever fits) */}
          {equipmentAndNotes && (
            <div
              className={`text-xs truncate ${isEmergency ? 'text-red-950' : 'text-slate-600'}`}
              title={equipmentAndNotes}
            >
              {equipmentAndNotes}
            </div>
          )}

          {/* Customer Install Timing & Deadline (shown in red so scheduling sees it immediately) */}
          {(job.neededByDate?.trim() || job.preferredTimingNotes?.trim()) && (
            <div className="flex items-start gap-1.5 text-xs font-semibold text-red-700">
              <CalendarClock className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                {job.neededByDate?.trim() && (
                  <span className="font-mono tabular-nums font-bold text-red-700 whitespace-nowrap">
                    Done by {formatShortDate(job.neededByDate)}
                  </span>
                )}
                {job.neededByDate?.trim() && job.preferredTimingNotes?.trim() && (
                  <span className="text-red-400" aria-hidden="true">
                    ·
                  </span>
                )}
                {job.preferredTimingNotes?.trim() && (
                  <span className="text-red-700 break-words">
                    {job.preferredTimingNotes.trim()}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Scheduled Date & Assigned Crew (for Scheduled / Completed sections) */}
          {opts.showScheduleInfo && job.startDate && (
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                Start:{' '}
                <strong className="font-mono tabular-nums text-slate-800">
                  {formatShortDate(job.startDate)}
                  {job.startTime ? ` · ${job.startTime}` : ''}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Crew:{' '}
                <strong className={assignedNames ? 'text-slate-800' : 'text-amber-800'}>
                  {assignedNames || 'Unassigned'}
                </strong>
              </span>
            </div>
          )}
        </div>

        {/* Action Buttons & Manual Checkboxes */}
        <div
          className="flex flex-wrap items-center gap-2 shrink-0"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <label
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap select-none cursor-pointer ${
              gaveSchedule
                ? 'bg-emerald-50 border-emerald-400 text-emerald-900 hover:bg-emerald-100'
                : needsGaveScheduleOrange
                  ? 'bg-white border-orange-400 text-orange-950 hover:bg-orange-50'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <input
              type="checkbox"
              checked={gaveSchedule}
              onChange={(e) =>
                void onUpdateJob(job.id, { gaveSchedule: e.target.checked })
              }
              className="w-3.5 h-3.5 rounded border-slate-400 text-emerald-700 focus:ring-emerald-600/30 cursor-pointer"
            />
            <span>Gave Schedule</span>
          </label>

          {!hideElectricButton && (
            <label
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap select-none cursor-pointer ${
                electricChecked
                  ? 'bg-teal-50 border-teal-400 text-teal-900 hover:bg-teal-100'
                  : needsGaveScheduleOrange
                    ? 'bg-white border-orange-300 text-slate-800 hover:bg-orange-50'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <input
                type="checkbox"
                checked={electricChecked}
                onChange={(e) =>
                  void onUpdateJob(job.id, { electricChecked: e.target.checked })
                }
                className="w-3.5 h-3.5 rounded border-slate-400 text-teal-700 focus:ring-teal-600/30 cursor-pointer"
              />
              <span>Electric</span>
            </label>
          )}

          <a
            href={resolvePodiumUrl(job.podiumUrl, job.serviceTitanUrl)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            title={`Open ${job.customerName} estimate in Podium`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md whitespace-nowrap transition-colors"
          >
            <span>Open Podium</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          {opts.showImportEstimateButton && onImportEstimateForJob && (
            <button
              type="button"
              onClick={() => onImportEstimateForJob(job)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap transition-colors cursor-pointer"
            >
              <Inbox className="w-3.5 h-3.5" />
              <span>Import Estimate</span>
            </button>
          )}
          {opts.showCompleteButton && job.status !== 'completed' && (
            <button
              type="button"
              disabled={isCompleting}
              onClick={async () => {
                setCompletingJobId(job.id);
                try {
                  await onMarkCompleted(job);
                } finally {
                  setCompletingJobId(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{isCompleting ? 'Completing...' : 'Mark Completed'}</span>
            </button>
          )}
          {opts.showRestoreButton && onRestoreJob && (
            <button
              type="button"
              disabled={isRestoring}
              onClick={async () => {
                setRestoringJobId(job.id);
                try {
                  await onRestoreJob(job);
                } finally {
                  setRestoringJobId(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isRestoring ? 'Restoring...' : 'Restore Job'}</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Summary: With Deposits — Unscheduled Only */}
      <div className="bg-blue-50/85 border border-blue-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-xs font-bold text-blue-950">
            With Deposits — Unscheduled
          </span>
          <span className="text-blue-300" aria-hidden="true">·</span>
          <span className="text-lg font-bold font-mono tabular-nums text-blue-950 leading-none">
            {sections.deposited_unscheduled.length}
          </span>
          <span className="text-xs text-slate-600">
            {sections.deposited_unscheduled.length === 1 ? 'estimate' : 'estimates'} ready to schedule
          </span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-xs font-medium text-blue-900/80">Sales Volume:</span>
          <span className="text-sm font-mono tabular-nums font-bold text-blue-700">
            {formatSubtotal(sections.deposited_unscheduled)}
          </span>
        </div>
      </div>

      {selectedCustomer && (
        <CustomerLookupPanel
          entry={findCustomerByName(customerDirectory, selectedCustomer.customerName) || selectedCustomer}
          pageLabel="Install Schedule & Estimates"
          onSave={handleSaveCustomerLookup}
        />
      )}

      {/* Filter & Action Toolbar */}
      <div className="bg-white border border-blue-200/80 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <CustomerNameLookup
            directory={customerDirectory}
            value={searchQuery}
            onChange={(value) => {
              setSearchQuery(value);
              if (!value.trim()) setSelectedCustomer(null);
            }}
            onSelect={(entry) => {
              setSelectedCustomer(entry);
              setSearchQuery(entry.customerName);
            }}
            placeholder="Type a customer name to pull address, phone, email, Open Podium, and all estimates..."
            id="estimates-name-lookup"
          />

          <select
            aria-label="Filter by Sold By"
            value={soldByFilter}
            onChange={(e) => setSoldByFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="all">All Sales Reps</option>
            {availableSalesReps.map((rep) => (
              <option key={rep} value={rep}>
                Sold By: {rep}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setEmergencyOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              emergencyOnly
                ? 'bg-red-100 border-red-400 text-red-900'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
            <span>Emergency Only</span>
          </button>

          {isSearching && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSoldByFilter('all');
                setEmergencyOnly(false);
              }}
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap cursor-pointer"
            >
              Clear Filters
            </button>
          )}
        </div>

      </div>

      {isSearching && filteredJobs.length === 0 && installJobs.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <span>
            No matches across all <strong className="font-mono">{installJobs.length}</strong> saved{' '}
            {installJobs.length === 1 ? 'record' : 'records'} in your database (including Completed &amp; Cancelled).
          </span>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSoldByFilter('all');
              setEmergencyOnly(false);
            }}
            className="font-semibold text-amber-950 underline hover:text-blue-800 cursor-pointer"
          >
            Show all {installJobs.length} records
          </button>
        </div>
      )}

      {/* 4 Stacked Collapsible Sections */}
      <div className="space-y-4">
        {sectionDefs.map((sec) => {
          const isOpen = isSearching ? true : expanded[sec.key];
          const emergencyCount = sec.jobs.filter((j) => j.urgency === 'emergency').length;
          const metrics = getSectionMetrics(sec.jobs);
          const totalDaysFormatted = formatDurationDays(metrics.totalDays);

          return (
            <section
              key={sec.key}
              className={`bg-white border ${sec.borderClass} rounded-lg overflow-hidden`}
            >
              <div
                className={`w-full px-4 py-3 ${sec.headerBgClass} border-b flex flex-wrap items-center justify-between gap-3 transition-colors`}
              >
                <button
                  type="button"
                  onClick={() => toggleSection(sec.key)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900">
                        {sec.title} ({sec.jobs.length})
                      </h2>
                      {emergencyCount > 0 && (
                        <span className="text-xs font-bold text-red-700">
                          · {emergencyCount} Emergency
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">{sec.subtitle}</p>
                  </div>
                </button>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="inline-flex items-center gap-1.5">
                    <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                    <select
                      aria-label={`Sort ${sec.title} by date`}
                      value={sectionSort[sec.key]}
                      onChange={(e) =>
                        setSectionSort((prev) => ({
                          ...prev,
                          [sec.key]: e.target.value as SectionSortMode,
                        }))
                      }
                      className="px-2 py-1 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 cursor-pointer"
                    >
                      {sortOptionsBySection[sec.key].map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-right shrink-0">
                    {sec.hideVolume ? (
                      <>
                        <div className="text-[11px] font-medium text-slate-500">Status</div>
                        <div className={`text-sm font-mono tabular-nums font-bold ${sec.volumeToneClass}`}>
                          {sec.jobs.length} {sec.jobs.length === 1 ? 'lead' : 'leads'} waiting
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-[11px] font-medium text-slate-500">Sales Volume</div>
                        <div className={`text-sm font-mono tabular-nums font-bold ${sec.volumeToneClass}`}>
                          {formatCurrency(metrics.totalSales)}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {isOpen && (
                <div>
                  {sec.jobs.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-500">
                      {sec.emptyText}
                    </div>
                  ) : (
                    <>
                      <div className="divide-y divide-slate-200">
                        {sec.jobs.map((job) =>
                          renderEstimateRow(job, {
                            showImportEstimateButton: sec.showImportEstimateButton,
                            showAutoAssign: sec.showAutoAssign,
                            showScheduleInfo: sec.showScheduleInfo,
                            showCompleteButton: sec.showCompleteButton,
                            showRestoreButton: sec.showRestoreButton,
                          })
                        )}
                      </div>
                      {!sec.hideVolume && (
                        <footer className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
                            <span className="font-medium text-slate-700">
                              {sec.jobs.length} {sec.jobs.length === 1 ? 'estimate' : 'estimates'}
                            </span>
                            {metrics.totalDays > 0 && totalDaysFormatted && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {totalDaysFormatted} {Number(totalDaysFormatted) === 1 ? 'install day' : 'install days'}
                                </span>
                              </>
                            )}
                            {metrics.totalDeposits > 0 && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums text-emerald-700">
                                  Deposits Collected: {formatCurrency(metrics.totalDeposits)}
                                </span>
                              </>
                            )}
                            {metrics.financedCount > 0 && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span>{metrics.financedCount} Financed</span>
                              </>
                            )}
                          </div>
                          <div className="flex items-baseline gap-2 shrink-0">
                            <span className="text-slate-600 font-medium">{sec.volumeLabel}:</span>
                            <span className={`text-sm font-mono tabular-nums font-bold ${sec.volumeToneClass}`}>
                              {formatCurrency(metrics.totalSales)}
                            </span>
                          </div>
                        </footer>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
