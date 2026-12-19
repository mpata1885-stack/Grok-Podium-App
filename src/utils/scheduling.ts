import {
  InstallJob,
  Technician,
  URGENCY_META,
  UrgencyLevel,
} from '../types/hvac';

export function toDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateString(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(dateStr: string, offset: number): string {
  const d = parseDateString(dateStr);
  d.setDate(d.getDate() + offset);
  return toDateString(d);
}

export function getDateRange(startDate: string, days: number): string[] {
  const result: string[] = [];
  for (let i = 0; i < days; i++) {
    result.push(addDays(startDate, i));
  }
  return result;
}

export function getMondayOfWeek(dateStr: string): string {
  const d = parseDateString(dateStr);
  const dow = d.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDays(dateStr, offset);
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return 'Unscheduled';
  const d = parseDateString(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDayHeader(dateStr: string): { weekday: string; dayNum: string; isWeekend: boolean } {
  const d = parseDateString(dateStr);
  const dow = d.getDay();
  return {
    weekday: d.toLocaleDateString('en-US', { weekday: 'short' }),
    dayNum: String(d.getDate()),
    isWeekend: dow === 0 || dow === 6,
  };
}

export function formatDistanceMiles(meters: number): string {
  if (!meters || meters <= 0) return '0.0 mi';
  const miles = meters / 1609.344;
  return `${miles.toFixed(1)} mi`;
}

export function formatDriveMinutes(seconds: number): string {
  if (!seconds || seconds <= 0) return '0 min';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function hasEstimateDeposit(
  job: Pick<InstallJob, 'depositDate' | 'depositAmount' | 'isFinanced'>
): boolean {
  if (job.isFinanced) return true;
  if (job.depositDate && job.depositDate.trim().length > 0) return true;
  if (typeof job.depositAmount === 'number' && Number.isFinite(job.depositAmount) && job.depositAmount > 0) {
    return true;
  }
  return false;
}

export function formatDurationDays(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return '';
  const rounded = Math.round(days * 100) / 100;
  return String(rounded);
}

/**
 * Extracts the town/city name from a formatted Massachusetts/US street address
 * (e.g., "123 Main St, Hyannis, MA 02601, USA" -> "Hyannis").
 */
export function extractTownFromAddress(address: string): string {
  const trimmed = (address || '').trim();
  if (!trimmed) return '—';

  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return '—';

  // Drop trailing country segment like "USA" or "United States"
  const filtered =
    parts.length > 1 && /^(usa|us|united states)$/i.test(parts[parts.length - 1])
      ? parts.slice(0, -1)
      : parts;

  // Find a state/zip segment (e.g., "MA 02601", "MA", "Massachusetts 02601")
  const stateIdx = filtered.findIndex((seg) =>
    /^(MA|Massachusetts|[A-Z]{2})(\s+\d{5}(-\d{4})?)?$/i.test(seg)
  );
  if (stateIdx > 0) {
    return filtered[stateIdx - 1];
  }

  // Fallback: if street + town exist without explicit state segment
  if (filtered.length >= 2) {
    return filtered[1];
  }

  return filtered[0];
}

export interface InstallDayLoad {
  date: string;
  load: number; // fraction of a day in (0, 1], rounded to 2 decimals
}

/**
 * Distributes a decimal install duration (e.g., 0.5, 1.5, 2.25) across consecutive calendar dates
 * with up to 1.00 day per slot so two 0.5d jobs fit cleanly in the same technician's day cell.
 */
export function getInstallJobDayLoads(
  job: Pick<InstallJob, 'startDate' | 'durationDays'>
): InstallDayLoad[] {
  if (!job.startDate) return [];
  let remaining = Math.max(0.05, Math.min(14, Math.round((job.durationDays || 1) * 100) / 100));
  const result: InstallDayLoad[] = [];
  let offset = 0;
  while (remaining > 0.001 && offset < 15) {
    const load = Math.round(Math.min(1, remaining) * 100) / 100;
    result.push({
      date: addDays(job.startDate, offset),
      load,
    });
    remaining = Math.round((remaining - load) * 100) / 100;
    offset += 1;
  }
  return result;
}

export function getInstallJobDates(job: Pick<InstallJob, 'startDate' | 'durationDays'>): string[] {
  return getInstallJobDayLoads(job).map((entry) => entry.date);
}

export interface TechInstallEligibility {
  tech: Technician;
  isHelper: boolean;
  qualified: boolean;
  missingSkills: string[];
  availableOnDates: boolean;
  conflictReason: string | null;
  scheduledDaysCount: number;
}

export interface InstallCrewRecommendation {
  startDate: string;
  techIds: string[];
  techNames: string[];
  isRequestedDate: boolean;
  reason: string;
}

export function evaluateInstallTechsForWindow(
  eligiblePool: Technician[],
  existingJobs: InstallJob[],
  requiredSkills: string[],
  startDate: string,
  durationDays: number,
  excludeJobId?: string
): TechInstallEligibility[] {
  const targetLoads = startDate ? getInstallJobDayLoads({ startDate, durationDays }) : [];

  const activeJobs = existingJobs.filter(
    (j) =>
      j.id !== excludeJobId &&
      j.status !== 'completed' &&
      j.status !== 'cancelled' &&
      Boolean(j.startDate)
  );

  return eligiblePool.map((tech) => {
    const isHelper = tech.role === 'helper';
    const missingSkills = requiredSkills.filter((skill) => !tech.skills.includes(skill));
    const qualified = missingSkills.length === 0;

    let scheduledDaysCount = 0;
    let conflictReason: string | null = null;

    if (tech.status === 'off_duty') {
      conflictReason = 'Marked off duty';
    }

    for (const entry of targetLoads) {
      if (tech.daysOff.includes(entry.date)) {
        conflictReason = `Off on ${formatShortDate(entry.date)}`;
        break;
      }
    }

    // Track fractional daily capacity load per date (1.00 day max per tech per day)
    const dailyLoadMap: Record<string, { total: number; jobNames: string[] }> = {};
    for (const job of activeJobs) {
      if (!job.assignedTechIds.includes(tech.id)) continue;
      const loads = getInstallJobDayLoads(job);
      for (const entry of loads) {
        scheduledDaysCount = Math.round((scheduledDaysCount + entry.load) * 100) / 100;
        if (!dailyLoadMap[entry.date]) {
          dailyLoadMap[entry.date] = { total: 0, jobNames: [] };
        }
        dailyLoadMap[entry.date].total =
          Math.round((dailyLoadMap[entry.date].total + entry.load) * 100) / 100;
        dailyLoadMap[entry.date].jobNames.push(job.customerName);
      }
    }

    if (!conflictReason) {
      for (const target of targetLoads) {
        const booked = dailyLoadMap[target.date];
        if (booked && booked.total + target.load > 1.001) {
          conflictReason = `Booked on ${booked.jobNames[0]} (${formatShortDate(target.date)}, ${formatDurationDays(booked.total)}d used)`;
          break;
        }
      }
    }

    return {
      tech,
      isHelper,
      qualified,
      missingSkills,
      availableOnDates: conflictReason === null,
      conflictReason,
      scheduledDaysCount,
    };
  });
}

export function findBestInstallRecommendation(
  eligiblePool: Technician[],
  existingJobs: InstallJob[],
  requiredSkills: string[],
  crewSize: number,
  durationDays: number,
  preferredStartDate: string,
  excludeJobId?: string,
  urgency: UrgencyLevel = 'standard'
): InstallCrewRecommendation | null {
  const baseDate = preferredStartDate || toDateString(new Date());

  // At least one certified lead installer or emergency install tech is required;
  // install helpers always partner with a lead/emergency tech rather than working solo.
  const qualifiedLeadsTotal = eligiblePool.filter(
    (t) =>
      t.role !== 'helper' && requiredSkills.every((skill) => t.skills.includes(skill))
  ).length;
  const helpersTotal = eligiblePool.filter((t) => t.role === 'helper').length;

  if (qualifiedLeadsTotal < 1 || (crewSize === 1 && qualifiedLeadsTotal < 1)) {
    return null;
  }
  if (qualifiedLeadsTotal + helpersTotal < crewSize) {
    return null;
  }

  for (let offset = 0; offset <= 21; offset++) {
    const candidateDate = addDays(baseDate, offset);
    const evals = evaluateInstallTechsForWindow(
      eligiblePool,
      existingJobs,
      requiredSkills,
      candidateDate,
      durationDays,
      excludeJobId
    );

    const availableLeads = evals
      .filter((e) => !e.isHelper && e.qualified && e.availableOnDates)
      .sort((a, b) => {
        if (a.tech.role !== b.tech.role) {
          if (urgency === 'emergency') {
            return a.tech.role === 'emergency' ? -1 : 1;
          }
          return a.tech.role === 'install' ? -1 : 1;
        }
        if (a.scheduledDaysCount !== b.scheduledDaysCount) {
          return a.scheduledDaysCount - b.scheduledDaysCount;
        }
        return a.tech.skills.length - b.tech.skills.length;
      });

    if (availableLeads.length < 1) {
      continue;
    }

    const availableHelpers = evals
      .filter((e) => e.isHelper && e.availableOnDates)
      .sort((a, b) => {
        const aMatches = requiredSkills.filter((s) => a.tech.skills.includes(s)).length;
        const bMatches = requiredSkills.filter((s) => b.tech.skills.includes(s)).length;
        if (aMatches !== bMatches) {
          return bMatches - aMatches;
        }
        return a.scheduledDaysCount - b.scheduledDaysCount;
      });

    if (availableLeads.length + availableHelpers.length < crewSize) {
      continue;
    }

    let chosen: TechInstallEligibility[];
    let helperCount = 0;
    let leadCount = 0;

    if (crewSize === 1) {
      chosen = [availableLeads[0]];
      leadCount = 1;
    } else {
      const preferredHelpers = Math.min(availableHelpers.length, Math.floor(crewSize / 2));
      let leadsToTake = Math.min(availableLeads.length, crewSize - preferredHelpers);
      const helpersToTake = Math.min(availableHelpers.length, crewSize - leadsToTake);
      if (leadsToTake + helpersToTake < crewSize) {
        leadsToTake = Math.min(availableLeads.length, crewSize - helpersToTake);
      }
      chosen = [
        ...availableLeads.slice(0, leadsToTake),
        ...availableHelpers.slice(0, helpersToTake),
      ];
      leadCount = leadsToTake;
      helperCount = helpersToTake;
    }

    const emergencyCount = chosen.filter((c) => c.tech.role === 'emergency').length;
    const leadLabel =
      emergencyCount > 0 && emergencyCount === leadCount
        ? `${emergencyCount} emergency tech${emergencyCount > 1 ? 's' : ''}`
        : `${leadCount} lead${leadCount > 1 ? 's' : ''}`;

    const crewSummary =
      helperCount > 0
        ? `${leadLabel} + ${helperCount} helper${helperCount > 1 ? 's' : ''}`
        : leadLabel;

    const daysLabel = formatDurationDays(durationDays > 0 ? durationDays : 1) || '1';
    return {
      startDate: candidateDate,
      techIds: chosen.map((c) => c.tech.id),
      techNames: chosen.map((c) => c.tech.name),
      isRequestedDate: offset === 0,
      reason:
        offset === 0
          ? `Paired ${crewSummary} free for ${daysLabel}d starting ${formatShortDate(candidateDate)}`
          : `Earliest conflict-free ${daysLabel}d opening (${crewSummary}, ${formatShortDate(candidateDate)})`,
    };
  }

  return null;
}

export function sortInstallsByUrgency(jobs: InstallJob[]): InstallJob[] {
  return [...jobs].sort((a, b) => {
    const rankDiff = URGENCY_META[b.urgency].rank - URGENCY_META[a.urgency].rank;
    if (rankDiff !== 0) return rankDiff;
    return b.durationDays - a.durationDays;
  });
}
