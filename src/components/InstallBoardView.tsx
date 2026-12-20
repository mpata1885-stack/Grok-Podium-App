import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  MapPin,
  Wrench,
} from 'lucide-react';
import {
  InstallJob,
  PlumbingLead,
  SalesLead,
  Technician,
  URGENCY_META,
  UrgencyLevel,
} from '../types/hvac';
import { buildCustomerDirectory } from '../utils/customerDirectory';
import { PageCustomerLookup } from './PageCustomerLookup';
import {
  addDays,
  extractTownFromAddress,
  formatDayHeader,
  formatDurationDays,
  formatShortDate,
  getDateRange,
  getInstallJobDayLoads,
  getMondayOfWeek,
  hasEstimateDeposit,
  sortInstallsByUrgency,
  toDateString,
} from '../utils/scheduling';
import { StreetViewTarget } from './StreetViewModal';
import { CopyNameButton } from './CopyNameButton';

interface InstallBoardViewProps {
  technicians: Technician[];
  installJobs: InstallJob[];
  salesLeads?: SalesLead[];
  plumbingLeads?: PlumbingLead[];
  onOpenNewInstall: (defaultDate?: string) => void;
  onOpenSoldEstimates?: () => void;
  onEditInstall: (job: InstallJob) => void;
  onQuickAssignInstall: (
    job: InstallJob,
    startDate: string,
    assignedTechIds: string[]
  ) => Promise<void>;
  onOpenStreetView: (target: StreetViewTarget) => void;
}

interface DaySlotEntry {
  job: InstallJob;
  load: number;
  isFirstDay: boolean;
  isLastDay: boolean;
}

interface PackedSlotItem {
  entry: DaySlotEntry;
  span: number;
}

interface PackedSlotRow {
  items: PackedSlotItem[];
  usedSpan: number;
}

// Static 20-step grid span lookup (each step = 0.05d = 5% width; 5 = .25d, 10 = .5d, 15 = .75d, 20 = 1d)
const COL_SPAN_CLASS: Record<number, string> = {
  1: 'col-span-1',
  2: 'col-span-2',
  3: 'col-span-3',
  4: 'col-span-4',
  5: 'col-span-5',
  6: 'col-span-6',
  7: 'col-span-7',
  8: 'col-span-8',
  9: 'col-span-9',
  10: 'col-span-10',
  11: 'col-span-11',
  12: 'col-span-12',
  13: 'col-span-13',
  14: 'col-span-14',
  15: 'col-span-15',
  16: 'col-span-16',
  17: 'col-span-17',
  18: 'col-span-18',
  19: 'col-span-19',
  20: 'col-span-20',
};

const URGENCY_SORT_ORDER: Record<UrgencyLevel, number> = {
  emergency: 0,
  urgent: 1,
  high: 2,
  standard: 3,
};

function loadToGridSpan(load: number): number {
  return Math.max(1, Math.min(20, Math.round(load * 20)));
}

function getStartTimeOrder(startTime?: string): number {
  if (startTime === '8AM') return 0;
  if (startTime === '1PM') return 2;
  return 1;
}

function packDayEntriesIntoRows(entries: DaySlotEntry[]): PackedSlotRow[] {
  const sorted = [...entries].sort((a, b) => {
    // Continuing multi-day jobs sit first on the left so they connect seamlessly to the previous day
    const aCont = a.isFirstDay ? 1 : 0;
    const bCont = b.isFirstDay ? 1 : 0;
    if (aCont !== bCont) return aCont - bCont;

    // Morning (8AM) jobs before afternoon (1PM) jobs
    const timeDiff =
      getStartTimeOrder(a.job.startTime) - getStartTimeOrder(b.job.startTime);
    if (timeDiff !== 0) return timeDiff;

    const urgDiff =
      URGENCY_SORT_ORDER[a.job.urgency] - URGENCY_SORT_ORDER[b.job.urgency];
    if (urgDiff !== 0) return urgDiff;

    return a.job.id.localeCompare(b.job.id);
  });

  const rows: PackedSlotRow[] = [];
  for (const entry of sorted) {
    const span = loadToGridSpan(entry.load);
    const targetRow = rows.find((row) => row.usedSpan + span <= 20);
    if (targetRow) {
      targetRow.items.push({ entry, span });
      targetRow.usedSpan += span;
    } else {
      rows.push({ items: [{ entry, span }], usedSpan: span });
    }
  }
  return rows;
}

function formatMoney(amount: number | undefined): string {
  if (!amount || amount <= 0) return '';
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export const InstallBoardView: React.FC<InstallBoardViewProps> = ({
  technicians,
  installJobs,
  salesLeads = [],
  plumbingLeads = [],
  onOpenNewInstall,
  onOpenSoldEstimates,
  onEditInstall,
  onOpenStreetView,
}) => {
  const today = toDateString(new Date());
  const currentWeekMonday = useMemo(() => getMondayOfWeek(today), [today]);
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(today));
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | UrgencyLevel>('all');
  const [customerQuery, setCustomerQuery] = useState('');
  const customerDirectory = useMemo(
    () => buildCustomerDirectory({ salesLeads, installJobs, plumbingLeads }),
    [salesLeads, installJobs, plumbingLeads]
  );

  // Order: lead installers first, then install helpers, then emergency install techs
  const installTechs = useMemo(() => {
    const leads = technicians.filter((t) => t.role === 'install');
    const helpers = technicians.filter((t) => t.role === 'helper');
    const emergency = technicians.filter((t) => t.role === 'emergency');
    return [...leads, ...helpers, ...emergency];
  }, [technicians]);

  const scheduledJobs = useMemo(
    () =>
      installJobs.filter(
        (j) =>
          j.status !== 'cancelled' &&
          Boolean(j.startDate.trim()) &&
          (urgencyFilter === 'all' || j.urgency === urgencyFilter)
      ),
    [installJobs, urgencyFilter]
  );

  // Build set of all dates with at least one scheduled job so Sat/Sun show only when booked
  const bookedDateSet = useMemo(() => {
    const set = new Set<string>();
    for (const job of scheduledJobs) {
      for (const dl of getInstallJobDayLoads(job)) {
        set.add(dl.date);
      }
    }
    return set;
  }, [scheduledJobs]);

  // Show Mon–Fri of the selected week; automatically include Saturday and/or Sunday only if booked
  const { visibleDays, weekEndFriday, showSaturday, showSunday } = useMemo(() => {
    const fullWeek = getDateRange(weekStart, 7); // [Mon, Tue, Wed, Thu, Fri, Sat, Sun]
    const weekdays = fullWeek.slice(0, 5);
    const sat = fullWeek[5];
    const sun = fullWeek[6];
    const hasSat = bookedDateSet.has(sat);
    const hasSun = bookedDateSet.has(sun);
    const days = [...weekdays];
    if (hasSat) days.push(sat);
    if (hasSun) days.push(sun);
    return {
      visibleDays: days,
      weekEndFriday: weekdays[4],
      showSaturday: hasSat,
      showSunday: hasSun,
    };
  }, [weekStart, bookedDateSet]);

  // Quick-jump options for switching weeks (2 weeks back through 8 weeks ahead)
  const weekJumpOptions = useMemo(() => {
    const options: Array<{ monday: string; label: string }> = [];
    const offsets = [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8];
    const selectedIncluded = offsets.some(
      (w) => addDays(currentWeekMonday, w * 7) === weekStart
    );
    const allMondays = offsets.map((w) => addDays(currentWeekMonday, w * 7));
    if (!selectedIncluded) {
      allMondays.push(weekStart);
      allMondays.sort();
    }

    for (const mon of allMondays) {
      const fri = addDays(mon, 4);
      const weekDates = new Set(getDateRange(mon, 7));
      const weekJobCount = scheduledJobs.filter((job) =>
        getInstallJobDayLoads(job).some((dl) => weekDates.has(dl.date))
      ).length;
      const tag =
        mon === currentWeekMonday
          ? 'This Week'
          : mon === addDays(currentWeekMonday, 7)
            ? 'Next Week'
            : mon === addDays(currentWeekMonday, -7)
              ? 'Last Week'
              : '';
      const rangeText = `${formatShortDate(mon)} – ${formatShortDate(fri)}`;
      const parts = [tag ? `${tag} (${rangeText})` : rangeText];
      if (weekJobCount > 0) {
        parts.push(`· ${weekJobCount} ${weekJobCount === 1 ? 'job' : 'jobs'}`);
      }
      options.push({ monday: mon, label: parts.join(' ') });
    }
    return options;
  }, [currentWeekMonday, weekStart, scheduledJobs]);

  const isCurrentWeek = weekStart === currentWeekMonday;

  const installTechIdSet = useMemo(
    () => new Set(installTechs.map((t) => t.id)),
    [installTechs]
  );

  // Build day -> list of unassigned scheduled job entries (dated jobs with nobody else assigned)
  const unassignedSlotsByDay = useMemo(() => {
    const map: Record<string, DaySlotEntry[]> = {};
    for (const job of scheduledJobs) {
      const hasValidTech = job.assignedTechIds.some((id) => installTechIdSet.has(id));
      if (hasValidTech) continue;
      const loads = getInstallJobDayLoads(job);
      loads.forEach((dl, idx) => {
        if (!map[dl.date]) map[dl.date] = [];
        map[dl.date].push({
          job,
          load: dl.load,
          isFirstDay: idx === 0,
          isLastDay: idx === loads.length - 1,
        });
      });
    }
    return map;
  }, [installTechIdSet, scheduledJobs]);

  const unassignedJobCount = useMemo(
    () =>
      scheduledJobs.filter(
        (j) =>
          j.status !== 'completed' &&
          !j.assignedTechIds.some((id) => installTechIdSet.has(id))
      ).length,
    [installTechIdSet, scheduledJobs]
  );

  // Queue below the dispatch board shows ONLY unscheduled (no install date) sold estimates that have a deposit or financing
  const unscheduledDepositedQueue = useMemo(() => {
    const filtered = installJobs.filter(
      (j) =>
        !j.startDate.trim() &&
        j.status !== 'completed' &&
        j.status !== 'cancelled' &&
        hasEstimateDeposit(j) &&
        (urgencyFilter === 'all' || j.urgency === urgencyFilter)
    );
    return sortInstallsByUrgency(filtered);
  }, [installJobs, urgencyFilter]);

  // Count unscheduled estimates without a deposit so dispatchers know where to find them
  const awaitingDepositCount = useMemo(
    () =>
      installJobs.filter(
        (j) =>
          !j.startDate.trim() &&
          j.status !== 'completed' &&
          j.status !== 'cancelled' &&
          !hasEstimateDeposit(j)
      ).length,
    [installJobs]
  );

  return (
    <div className="space-y-5">
      <PageCustomerLookup
        directory={customerDirectory}
        pageLabel="Dispatch"
        query={customerQuery}
        onQueryChange={setCustomerQuery}
        placeholder="Type a customer name to pull dispatch details and Open Podium..."
      />

      {/* Toolbar */}
      <div className="bg-white border border-blue-200/80 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center border border-blue-200 rounded-md overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setWeekStart((d) => addDays(d, -7))}
              aria-label="Previous week"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 border-r border-blue-200 cursor-pointer whitespace-nowrap"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Prev</span>
            </button>
            <button
              type="button"
              onClick={() => setWeekStart(currentWeekMonday)}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isCurrentWeek
                  ? 'bg-blue-600 text-white'
                  : 'text-blue-800 hover:bg-blue-50'
              }`}
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => setWeekStart((d) => addDays(d, 7))}
              aria-label="Next week"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 border-l border-blue-200 cursor-pointer whitespace-nowrap"
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <select
            aria-label="Jump to week"
            value={weekStart}
            onChange={(e) => setWeekStart(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-semibold text-blue-950 bg-blue-50/70 border border-blue-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 cursor-pointer"
          >
            {weekJumpOptions.map((opt) => (
              <option key={opt.monday} value={opt.monday}>
                {opt.label}
              </option>
            ))}
          </select>

          <span className="text-xs font-mono tabular-nums text-slate-600 hidden xl:inline">
            {showSaturday || showSunday
              ? `${formatShortDate(weekStart)} – ${formatShortDate(visibleDays[visibleDays.length - 1])} (${[
                  showSaturday ? 'Sat' : '',
                  showSunday ? 'Sun' : '',
                ]
                  .filter(Boolean)
                  .join(' & ')} booked)`
              : `Mon–Fri · ${formatShortDate(weekStart)} – ${formatShortDate(weekEndFriday)}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-blue-50/90 border border-blue-200/70 rounded-md">
            {(['all', 'emergency', 'urgent', 'high', 'standard'] as const).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => setUrgencyFilter(level)}
                className={`px-2.5 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  urgencyFilter === level
                    ? level === 'emergency'
                      ? 'bg-red-600 text-white shadow-xs'
                      : level === 'urgent'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'bg-blue-600 text-white shadow-xs'
                    : 'text-blue-900/75 hover:text-blue-950 hover:bg-white/70'
                }`}
              >
                {level === 'all' ? 'All Urgencies' : URGENCY_META[level].label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Weekly Gantt Schedule Grid (Mon–Fri, plus Sat/Sun only when booked) */}
      <div className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-blue-50/80 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-blue-950">
              Weekly Install Crew Schedule · {formatShortDate(weekStart)} – {formatShortDate(visibleDays[visibleDays.length - 1])} ({installTechs.length} Techs)
            </h2>
          </div>
          <span className="text-xs text-blue-900/75">
            Partial-day jobs size proportionally with open space to the right · Click any job to edit
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse min-w-[820px]">
            <thead>
              <tr className="bg-blue-50/60 border-b border-blue-200">
                <th className="w-56 text-left px-4 py-2.5 text-xs font-semibold text-blue-950 border-r border-blue-200 sticky left-0 bg-blue-50 z-10">
                  Technician &amp; Skills
                </th>
                {visibleDays.map((day) => {
                  const { weekday, dayNum, isWeekend } = formatDayHeader(day);
                  const isToday = day === today;
                  return (
                    <th
                      key={day}
                      className={`px-1.5 py-2 text-center border-r border-blue-200/80 last:border-r-0 ${
                        isToday ? 'bg-blue-600 text-white' : isWeekend ? 'bg-slate-100/80' : ''
                      }`}
                    >
                      <div
                        className={`text-[11px] font-semibold ${
                          isToday ? 'text-blue-100' : 'text-slate-600'
                        }`}
                      >
                        {weekday}
                      </div>
                      <div
                        className={`text-xs font-mono font-bold tabular-nums mt-0.5 ${
                          isToday ? 'text-white' : 'text-blue-950'
                        }`}
                      >
                        {dayNum}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {/* Dedicated Virtual "Unassigned" Row for dated jobs with no tech assigned yet */}
              <tr className="group bg-amber-50/35">
                <td className="px-4 py-3 border-r border-slate-200 bg-amber-50/70 sticky left-0 z-10 align-top">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">Unassigned</span>
                    <span className="text-[10px] font-mono font-semibold text-amber-800">
                      {unassignedJobCount > 0 ? `${unassignedJobCount} Needs Crew` : 'Needs Crew'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-600 leading-snug">
                    Scheduled dates with no tech assigned yet
                  </div>
                </td>

                {visibleDays.map((day, colIdx) => {
                  const { isWeekend } = formatDayHeader(day);
                  const entries = unassignedSlotsByDay[day] || [];
                  const prevDay = colIdx > 0 ? visibleDays[colIdx - 1] : null;
                  const nextDay =
                    colIdx < visibleDays.length - 1 ? visibleDays[colIdx + 1] : null;

                  if (entries.length > 0) {
                    const packedRows = packDayEntriesIntoRows(entries);
                    const prevSlots = prevDay ? unassignedSlotsByDay[prevDay] || [] : [];
                    const nextSlots = nextDay ? unassignedSlotsByDay[nextDay] || [] : [];
                    const prevJobIds = new Set(prevSlots.map((s) => s.job.id));
                    const nextJobIds = new Set(nextSlots.map((s) => s.job.id));
                    const hasOpenSpaceOnAnyRow = packedRows.some((r) => r.usedSpan < 20);

                    return (
                      <td
                        key={day}
                        className={`p-1 border-r border-slate-200 last:border-r-0 align-top ${
                          day === today ? 'bg-blue-50/40' : 'bg-amber-50/25'
                        }`}
                      >
                        <div className="flex flex-col gap-1">
                          {packedRows.map((row, rowIdx) => {
                            const openSpan = Math.max(0, 20 - row.usedSpan);
                            const rowOpenLoad = Math.round((openSpan / 20) * 100) / 100;

                            return (
                              <div
                                key={`${day}-unassigned-row-${rowIdx}`}
                                className="grid grid-cols-[repeat(20,minmax(0,1fr))] items-stretch w-full"
                              >
                                {row.items.map(({ entry, span }, itemIdx) => {
                                  const { job, load } = entry;
                                  const meta = URGENCY_META[job.urgency];
                                  const isCompleted = job.status === 'completed';
                                  const isEmergency = job.urgency === 'emergency';
                                  const isNarrow = load <= 0.35;
                                  const isMedium = load > 0.35 && load < 0.7;

                                  const sameAsPrev =
                                    rowIdx === 0 &&
                                    itemIdx === 0 &&
                                    !entry.isFirstDay &&
                                    prevJobIds.has(job.id);
                                  const sameAsNext =
                                    itemIdx === row.items.length - 1 &&
                                    openSpan === 0 &&
                                    !entry.isLastDay &&
                                    nextJobIds.has(job.id);

                                  const totalDaysStr = formatDurationDays(job.durationDays);
                                  const slotLoadStr = formatDurationDays(load) || '1';

                                  const tooltip = [
                                    `UNASSIGNED — ${job.customerName}${job.jobType ? ` — ${job.jobType}` : ''} (${totalDaysStr ? `${totalDaysStr}d total, ` : ''}${slotLoadStr}d on ${day}${job.startTime ? `, Start ${job.startTime}` : ''}, ${meta.label})`,
                                    job.acceptedEquipment ? `Equipment: ${job.acceptedEquipment}` : '',
                                    job.saleAmount && job.saleAmount > 0
                                      ? `Amount: ${formatMoney(job.saleAmount)}`
                                      : '',
                                    job.hasMassSaveRebate
                                      ? `Mass Save Rebate: ${
                                          job.massSaveRebateAmount && job.massSaveRebateAmount > 0
                                            ? formatMoney(job.massSaveRebateAmount)
                                            : 'Yes'
                                        }`
                                      : '',
                                    job.neededByDate
                                      ? `Done By: ${formatShortDate(job.neededByDate)}`
                                      : '',
                                    job.preferredTimingNotes
                                      ? `Customer Timing: ${job.preferredTimingNotes}`
                                      : '',
                                    'Click to assign crew',
                                  ]
                                    .filter(Boolean)
                                    .join(' | ');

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
                                      title={tooltip}
                                      className={`${COL_SPAN_CLASS[span]} min-w-0 min-h-[40px] flex flex-col justify-center overflow-hidden text-left ${
                                        isNarrow ? 'px-1 py-1' : 'px-1.5 py-1'
                                      } text-[11px] border transition-colors cursor-pointer ${
                                        itemIdx > 0 ? 'ml-1' : ''
                                      } ${
                                        isCompleted
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                          : isEmergency
                                            ? 'bg-red-100 border-red-400 text-red-950 hover:bg-red-200/80'
                                            : 'bg-amber-100/80 border-amber-300 text-slate-900 hover:bg-amber-100'
                                      } ${
                                        sameAsPrev
                                          ? 'rounded-l-none border-l-0 -ml-1 pl-2'
                                          : 'rounded-l'
                                      } ${
                                        sameAsNext
                                          ? 'rounded-r-none border-r-0 -mr-1 pr-2'
                                          : 'rounded-r'
                                      }`}
                                    >
                                      {!sameAsPrev ? (
                                        <>
                                          <div className="flex items-center gap-0.5 min-w-0">
                                            <span
                                              className={`font-semibold truncate leading-tight ${
                                                isNarrow ? 'text-[10px]' : ''
                                              }`}
                                            >
                                              {job.customerName}
                                            </span>
                                            <CopyNameButton
                                              name={job.customerName}
                                              size="xs"
                                            />
                                          </div>
                                          <div
                                            className={`${
                                              isNarrow ? 'text-[9px]' : 'text-[10px]'
                                            } truncate leading-tight mt-0.5 font-mono ${
                                              isEmergency
                                                ? 'text-red-800 font-bold'
                                                : 'text-amber-900'
                                            }`}
                                          >
                                            {isNarrow ? (
                                              `${slotLoadStr}d`
                                            ) : isMedium ? (
                                              <>
                                                {job.startTime ? `${job.startTime} · ` : ''}
                                                {slotLoadStr}d
                                              </>
                                            ) : (
                                              <>
                                                {job.startTime ? `${job.startTime} · ` : ''}
                                                {load < 0.999 ? `${slotLoadStr}d` : `${totalDaysStr}d`} ·{' '}
                                                {meta.label}
                                              </>
                                            )}
                                          </div>
                                        </>
                                      ) : (
                                        <div className="flex items-center justify-between gap-1 text-[10px] text-amber-900 truncate">
                                          <span className="truncate">
                                            {isNarrow
                                              ? `↳ ${slotLoadStr}d`
                                              : `↳ ${job.jobType.split(' ')[0]}`}
                                          </span>
                                          {!isNarrow && load < 0.999 && (
                                            <span className="font-mono font-semibold shrink-0">
                                              {slotLoadStr}d
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}

                                {openSpan > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenNewInstall(day)}
                                    title={`${formatDurationDays(rowOpenLoad)}d open on ${day} — click to schedule another install`}
                                    className={`${COL_SPAN_CLASS[openSpan]} ml-1 min-w-0 min-h-[40px] flex items-center justify-center px-1 text-[10px] font-mono text-amber-800/70 hover:text-blue-700 bg-white/80 hover:bg-blue-50/70 border border-dashed border-amber-300 hover:border-blue-300 rounded transition-colors cursor-pointer overflow-hidden`}
                                  >
                                    <span className="truncate">
                                      {openSpan >= 8
                                        ? `+ ${formatDurationDays(rowOpenLoad)}d open`
                                        : openSpan >= 5
                                          ? `+ ${formatDurationDays(rowOpenLoad)}d`
                                          : '+'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            );
                          })}

                          {!hasOpenSpaceOnAnyRow && (
                            <button
                              type="button"
                              onClick={() => onOpenNewInstall(day)}
                              title={`Add another unassigned install starting ${day}`}
                              className="w-full py-0.5 text-[10px] font-mono text-slate-500 hover:text-blue-700 hover:bg-blue-50/70 border border-dashed border-amber-300 hover:border-blue-300 rounded transition-colors cursor-pointer"
                            >
                              + Add
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  }

                  return (
                    <td
                      key={day}
                      className={`p-1 border-r border-slate-200 last:border-r-0 text-center align-middle ${
                        day === today
                          ? 'bg-blue-50/30'
                          : isWeekend
                            ? 'bg-slate-50/80'
                            : 'bg-amber-50/20'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenNewInstall(day)}
                        aria-label={`Schedule unassigned install on ${day}`}
                        className="w-full h-9 rounded hover:bg-amber-100/70 text-transparent hover:text-amber-900 text-xs font-medium transition-colors cursor-pointer"
                      >
                        +
                      </button>
                    </td>
                  );
                })}
              </tr>

              {installTechs.map((tech) => {
                // Build day -> list of job day-loads (allowing multiple fractional jobs per day slot)
                const slotsByDay: Record<string, DaySlotEntry[]> = {};
                for (const job of scheduledJobs) {
                  if (!job.assignedTechIds.includes(tech.id)) continue;
                  const loads = getInstallJobDayLoads(job);
                  loads.forEach((dl, idx) => {
                    if (!slotsByDay[dl.date]) slotsByDay[dl.date] = [];
                    slotsByDay[dl.date].push({
                      job,
                      load: dl.load,
                      isFirstDay: idx === 0,
                      isLastDay: idx === loads.length - 1,
                    });
                  });
                }

                return (
                  <tr key={tech.id} className="group">
                    <td className="px-4 py-3 border-r border-slate-200 bg-white sticky left-0 z-10 align-top">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{tech.name}</span>
                        <span
                          className={`text-[10px] font-mono ${
                            tech.role === 'emergency'
                              ? 'text-red-700 font-semibold'
                              : tech.role === 'helper'
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-400'
                          }`}
                        >
                          {tech.role === 'emergency'
                            ? 'Emergency'
                            : tech.role === 'helper'
                              ? 'Helper'
                              : tech.vanLabel.replace('Install Truck ', '')}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 leading-snug">
                        {tech.skills.slice(0, 3).join(' · ')}
                        {tech.skills.length > 3 ? ` · +${tech.skills.length - 3}` : ''}
                      </div>
                    </td>

                    {visibleDays.map((day, colIdx) => {
                      const { isWeekend } = formatDayHeader(day);
                      const isOff = tech.status === 'off_duty' || tech.daysOff.includes(day);
                      const entries = slotsByDay[day] || [];
                      const prevDay = colIdx > 0 ? visibleDays[colIdx - 1] : null;
                      const nextDay =
                        colIdx < visibleDays.length - 1 ? visibleDays[colIdx + 1] : null;

                      if (entries.length > 0) {
                        const totalLoad = entries.reduce((sum, e) => sum + e.load, 0);
                        const remainingDayLoad = Math.round((1 - totalLoad) * 100) / 100;
                        const packedRows = packDayEntriesIntoRows(entries);
                        const prevSlots = prevDay ? slotsByDay[prevDay] || [] : [];
                        const nextSlots = nextDay ? slotsByDay[nextDay] || [] : [];
                        const prevJobIds = new Set(prevSlots.map((s) => s.job.id));
                        const nextJobIds = new Set(nextSlots.map((s) => s.job.id));

                        return (
                          <td
                            key={day}
                            className={`p-1 border-r border-slate-200 last:border-r-0 align-top ${
                              day === today ? 'bg-blue-50/30' : ''
                            }`}
                          >
                            <div className="flex flex-col gap-1">
                              {packedRows.map((row, rowIdx) => {
                                const openSpan = Math.max(0, 20 - row.usedSpan);
                                const showOpenSlotButton =
                                  openSpan > 0 &&
                                  !isOff &&
                                  remainingDayLoad >= 0.05 &&
                                  rowIdx === packedRows.length - 1;

                                return (
                                  <div
                                    key={`${day}-${tech.id}-row-${rowIdx}`}
                                    className="grid grid-cols-[repeat(20,minmax(0,1fr))] items-stretch w-full"
                                  >
                                    {row.items.map(({ entry, span }, itemIdx) => {
                                      const { job, load } = entry;
                                      const meta = URGENCY_META[job.urgency];
                                      const isCompleted = job.status === 'completed';
                                      const isEmergency = job.urgency === 'emergency';
                                      const isNarrow = load <= 0.35;
                                      const isMedium = load > 0.35 && load < 0.7;

                                      const sameAsPrev =
                                        rowIdx === 0 &&
                                        itemIdx === 0 &&
                                        !entry.isFirstDay &&
                                        prevJobIds.has(job.id);
                                      const sameAsNext =
                                        itemIdx === row.items.length - 1 &&
                                        openSpan === 0 &&
                                        !entry.isLastDay &&
                                        nextJobIds.has(job.id);

                                      const totalDaysStr = formatDurationDays(job.durationDays);
                                      const slotLoadStr = formatDurationDays(load) || '1';

                                      const tooltip = [
                                        `${job.customerName}${job.jobType ? ` — ${job.jobType}` : ''} (${totalDaysStr ? `${totalDaysStr}d total, ` : ''}${slotLoadStr}d on ${day}${job.startTime ? `, Start ${job.startTime}` : ''}, ${meta.label})`,
                                        job.acceptedEquipment ? `Equipment: ${job.acceptedEquipment}` : '',
                                        job.saleAmount && job.saleAmount > 0
                                          ? `Amount: ${formatMoney(job.saleAmount)}`
                                          : '',
                                        job.isFinanced
                                          ? 'Financed'
                                          : job.depositAmount || job.depositDate
                                            ? `Deposit: ${job.depositAmount ? formatMoney(job.depositAmount) : 'Yes'}${job.depositDate ? ` (${job.depositDate})` : ''}`
                                            : '',
                                        job.hasMassSaveRebate
                                          ? `Mass Save Rebate: ${
                                              job.massSaveRebateAmount && job.massSaveRebateAmount > 0
                                                ? formatMoney(job.massSaveRebateAmount)
                                                : 'Yes'
                                            }`
                                          : '',
                                        job.electrical ? `Electrical: ${job.electrical}` : '',
                                        job.gotUtilities ? `Got Utilities: ${job.gotUtilities}` : '',
                                        job.neededByDate ? `Done By: ${formatShortDate(job.neededByDate)}` : '',
                                        job.preferredTimingNotes ? `Customer Timing: ${job.preferredTimingNotes}` : '',
                                        job.soldBy ? `Sold By: ${job.soldBy}` : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' | ');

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
                                          title={tooltip}
                                          className={`${COL_SPAN_CLASS[span]} min-w-0 min-h-[40px] flex flex-col justify-center overflow-hidden text-left ${
                                            isNarrow ? 'px-1 py-1' : 'px-1.5 py-1'
                                          } text-[11px] border transition-colors cursor-pointer ${
                                            itemIdx > 0 ? 'ml-1' : ''
                                          } ${
                                            isCompleted
                                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                              : isEmergency
                                                ? 'bg-red-100 border-red-400 text-red-950 hover:bg-red-200/80'
                                                : `${meta.barBg} ${meta.borderClass} text-slate-900 hover:brightness-95`
                                          } ${
                                            sameAsPrev
                                              ? 'rounded-l-none border-l-0 -ml-1 pl-2'
                                              : 'rounded-l'
                                          } ${
                                            sameAsNext
                                              ? 'rounded-r-none border-r-0 -mr-1 pr-2'
                                              : 'rounded-r'
                                          }`}
                                        >
                                          {!sameAsPrev ? (
                                            <>
                                              <div className="flex items-center gap-0.5 min-w-0">
                                                <span
                                                  className={`font-semibold truncate leading-tight ${
                                                    isNarrow ? 'text-[10px]' : ''
                                                  }`}
                                                >
                                                  {job.customerName}
                                                </span>
                                                <CopyNameButton
                                                  name={job.customerName}
                                                  size="xs"
                                                />
                                              </div>
                                              <div
                                                className={`${
                                                  isNarrow ? 'text-[9px]' : 'text-[10px]'
                                                } truncate leading-tight mt-0.5 font-mono ${
                                                  isEmergency
                                                    ? 'text-red-800 font-bold'
                                                    : 'text-slate-600'
                                                }`}
                                              >
                                                {isNarrow ? (
                                                  `${slotLoadStr}d`
                                                ) : isMedium ? (
                                                  <>
                                                    {job.startTime ? `${job.startTime} · ` : ''}
                                                    {slotLoadStr}d
                                                  </>
                                                ) : (
                                                  <>
                                                    {job.startTime ? `${job.startTime} · ` : ''}
                                                    {load < 0.999
                                                      ? `${slotLoadStr}d`
                                                      : `${totalDaysStr}d`}{' '}
                                                    · {meta.label}
                                                  </>
                                                )}
                                              </div>
                                            </>
                                          ) : (
                                            <div className="flex items-center justify-between gap-1 text-[10px] text-slate-600 truncate">
                                              <span className="truncate">
                                                {isNarrow
                                                  ? `↳ ${slotLoadStr}d`
                                                  : `↳ ${job.jobType.split(' ')[0]}`}
                                              </span>
                                              {!isNarrow && load < 0.999 && (
                                                <span className="font-mono font-semibold shrink-0">
                                                  {slotLoadStr}d
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}

                                    {/* Proportional empty room to the right showing remaining open capacity */}
                                    {showOpenSlotButton ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenNewInstall(day)}
                                        title={`${formatDurationDays(remainingDayLoad)}d still open on ${day} — click to schedule another job`}
                                        className={`${COL_SPAN_CLASS[openSpan]} ml-1 min-w-0 min-h-[40px] flex items-center justify-center px-1 text-[10px] font-mono text-slate-400 hover:text-blue-700 bg-slate-50/50 hover:bg-blue-50/70 border border-dashed border-slate-200 hover:border-blue-300 rounded transition-colors cursor-pointer overflow-hidden`}
                                      >
                                        <span className="truncate">
                                          {openSpan >= 8
                                            ? `+ ${formatDurationDays(remainingDayLoad)}d open`
                                            : openSpan >= 5
                                              ? `+ ${formatDurationDays(remainingDayLoad)}d`
                                              : '+'}
                                        </span>
                                      </button>
                                    ) : openSpan > 0 ? (
                                      <div
                                        className={COL_SPAN_CLASS[openSpan]}
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        );
                      }

                      return (
                        <td
                          key={day}
                          className={`p-1 border-r border-slate-200 last:border-r-0 text-center align-middle ${
                            day === today
                              ? 'bg-blue-50/30'
                              : isOff
                                ? 'bg-slate-100'
                                : isWeekend
                                  ? 'bg-slate-50/80'
                                  : ''
                          }`}
                        >
                          {isOff ? (
                            <span className="text-[10px] text-slate-400 font-medium">Off</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenNewInstall(day)}
                              aria-label={`Book install on ${day}`}
                              className="w-full h-9 rounded hover:bg-blue-50/80 text-transparent hover:text-blue-700 text-xs font-medium transition-colors cursor-pointer"
                            >
                              +
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Ready to Schedule Queue Below Dispatch Board (Strictly Deposited / Financed Unscheduled Estimates) */}
      {(() => {
        const readyTotalSales = unscheduledDepositedQueue.reduce(
          (sum, j) => sum + (j.saleAmount && j.saleAmount > 0 ? j.saleAmount : 0),
          0
        );
        const readyTotalDeposits = unscheduledDepositedQueue.reduce(
          (sum, j) => sum + (j.depositAmount && j.depositAmount > 0 ? j.depositAmount : 0),
          0
        );
        const readyTotalDays = unscheduledDepositedQueue.reduce(
          (sum, j) => sum + (j.durationDays && j.durationDays > 0 ? j.durationDays : 0),
          0
        );
        const readyFinancedCount = unscheduledDepositedQueue.filter((j) => j.isFinanced).length;
        const formatUsd = (amount: number) => {
          if (!Number.isFinite(amount) || amount <= 0) return '$0';
          const hasCents = Math.round(amount * 100) % 100 !== 0;
          return `$${amount.toLocaleString('en-US', {
            minimumFractionDigits: hasCents ? 2 : 0,
            maximumFractionDigits: hasCents ? 2 : 0,
          })}`;
        };
        const readyDaysFormatted = formatDurationDays(Math.round(readyTotalDays * 100) / 100);

        return (
          <div className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-blue-50/80 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-blue-950">
                  Ready to Schedule — With Deposits ({unscheduledDepositedQueue.length})
                </h3>
                <span className="text-blue-300" aria-hidden="true">·</span>
                <span className="text-xs font-mono tabular-nums font-bold text-blue-700">
                  Sales Volume: {formatUsd(readyTotalSales)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="text-slate-500">
                  Synced with Install Schedule · Deposit or Financed required
                </span>
                {onOpenSoldEstimates && (
                  <button
                    type="button"
                    onClick={onOpenSoldEstimates}
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-800 hover:underline cursor-pointer"
                  >
                    <span>
                      {awaitingDepositCount > 0
                        ? `${awaitingDepositCount} awaiting deposit · View Install Schedule`
                        : 'View Install Schedule'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {unscheduledDepositedQueue.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">
              No deposited sold estimates waiting to be scheduled.
            </p>
            <p className="text-xs text-slate-500">
              {awaitingDepositCount > 0
                ? `${awaitingDepositCount} sold estimate${awaitingDepositCount === 1 ? ' is' : 's are'} currently in Install Schedule awaiting a deposit or financing check.`
                : 'Record a deposit date, deposit amount, or check Financed on any sold estimate to move it here.'}
            </p>
            {onOpenSoldEstimates && awaitingDepositCount > 0 && (
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onOpenSoldEstimates}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <span>Open Install Schedule</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {unscheduledDepositedQueue.map((job) => {
              const isEmergency = job.urgency === 'emergency';
              const hasDeposit = hasEstimateDeposit(job);
              const town = extractTownFromAddress(job.address);
              const daysFormatted = formatDurationDays(job.durationDays);
              const daysText = daysFormatted
                ? `${daysFormatted} ${Number(daysFormatted) === 1 ? 'day' : 'days'}`
                : '';
              const equipmentAndNotes = [job.acceptedEquipment?.trim(), job.notes?.trim()]
                .filter(Boolean)
                .join(' · ');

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
                    isEmergency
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
                          className={`font-bold text-sm ${
                            isEmergency ? 'text-red-950' : 'text-slate-900'
                          }`}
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
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-600">
                        Deposit:{' '}
                        <strong className={hasDeposit ? 'text-emerald-700' : 'text-amber-800'}>
                          {hasDeposit ? 'Yes' : 'No'}
                        </strong>
                      </span>
                      {daysText && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-slate-800">
                            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{daysText}</span>
                          </span>
                        </>
                      )}
                    </div>

                    {/* Equipment / Install Notes (single-line truncated to whatever fits) */}
                    {equipmentAndNotes && (
                      <div
                        className={`text-xs truncate ${
                          isEmergency ? 'text-red-950' : 'text-slate-600'
                        }`}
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
                  </div>

                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onEditInstall(job)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                        isEmergency
                          ? 'text-red-900 bg-white border-red-300 hover:bg-red-50'
                          : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Open Details
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
            )}

            {unscheduledDepositedQueue.length > 0 && (
              <footer className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
                  <span className="font-medium text-slate-700">
                    {unscheduledDepositedQueue.length}{' '}
                    {unscheduledDepositedQueue.length === 1 ? 'estimate' : 'estimates'} ready
                  </span>
                  {readyTotalDays > 0 && readyDaysFormatted && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {readyDaysFormatted}{' '}
                        {Number(readyDaysFormatted) === 1 ? 'install day' : 'install days'}
                      </span>
                    </>
                  )}
                  {readyTotalDeposits > 0 && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-emerald-700">
                        Deposits Collected: {formatUsd(readyTotalDeposits)}
                      </span>
                    </>
                  )}
                  {readyFinancedCount > 0 && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span>{readyFinancedCount} Financed</span>
                    </>
                  )}
                </div>
                <div className="flex items-baseline gap-2 shrink-0">
                  <span className="text-slate-600 font-medium">
                    Total Unscheduled Deposits Volume:
                  </span>
                  <span className="text-sm font-mono tabular-nums font-bold text-blue-700">
                    {formatUsd(readyTotalSales)}
                  </span>
                </div>
              </footer>
            )}
          </div>
        );
      })()}
    </div>
  );
};
