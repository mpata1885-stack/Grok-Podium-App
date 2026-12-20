import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  Camera,
  Compass,
  Loader2,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  InstallJob,
  PlumbingLead,
  SalesLead,
  Technician,
  URGENCY_META,
  Workspace,
} from '../types/hvac';
import { buildCustomerDirectory } from '../utils/customerDirectory';
import { PageCustomerLookup } from './PageCustomerLookup';
import {
  extractTownFromAddress,
  formatDurationDays,
  getInstallJobDates,
  hasEstimateDeposit,
  sortInstallsByUrgency,
} from '../utils/scheduling';
import { DEFAULT_SHOP_HQ_ADDRESS, MapConsentMode } from '../hooks/useMapsServices';
import { LiveRouteMap } from './LiveRouteMap';
import { StreetViewSearchPanel } from './StreetViewSearchPanel';
import { StreetViewTarget } from './StreetViewModal';
import { PhotoModalTarget } from './LeadPhotosModal';
import { UniversalSearchBar } from './UniversalSearchBar';
import { CopyNameButton } from './CopyNameButton';

interface OverviewDashboardProps {
  workspace: Workspace | null;
  technicians: Technician[];
  installJobs: InstallJob[];
  salesLeads?: SalesLead[];
  plumbingLeads?: PlumbingLead[];
  selectedDate: string;
  onDateChange: (date: string) => void;
  onPopulateSampleJobs: () => Promise<void>;
  populatingSamples: boolean;
  onOpenSoldEstimates: () => void;
  onOpenCrew: () => void;
  onEditInstall: (job: InstallJob) => void;
  onOpenStreetView: (target: StreetViewTarget) => void;
  onOpenPhotos?: (target: PhotoModalTarget) => void;
  mapConsentMode: MapConsentMode;
  onChangeMapConsent: (mode: MapConsentMode) => void;
  onPersistJobCoords?: (
    jobId: string,
    coords: {
      address: string;
      lat: number;
      lng: number;
      placeId?: string;
      coordsCachedAt: string;
    }
  ) => Promise<void>;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  workspace,
  technicians,
  installJobs,
  salesLeads = [],
  plumbingLeads = [],
  selectedDate,
  onDateChange,
  onPopulateSampleJobs,
  populatingSamples,
  onOpenSoldEstimates,
  onOpenCrew,
  onEditInstall,
  onOpenStreetView,
  onOpenPhotos,
  mapConsentMode,
  onChangeMapConsent,
  onPersistJobCoords,
}) => {
  const dedicatedInstallTechs = useMemo(
    () => technicians.filter((t) => t.role === 'install'),
    [technicians]
  );
  const installHelpers = useMemo(
    () => technicians.filter((t) => t.role === 'helper'),
    [technicians]
  );
  const emergencyTechs = useMemo(
    () => technicians.filter((t) => t.role === 'emergency'),
    [technicians]
  );
  const allInstallCrew = useMemo(
    () => [...dedicatedInstallTechs, ...installHelpers, ...emergencyTechs],
    [dedicatedInstallTechs, installHelpers, emergencyTechs]
  );

  const techNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of technicians) map[t.id] = t.name;
    return map;
  }, [technicians]);

  const scheduledInstallsToday = useMemo(() => {
    const matching = installJobs.filter(
      (job) =>
        job.status !== 'completed' &&
        job.status !== 'cancelled' &&
        Boolean(job.startDate.trim()) &&
        getInstallJobDates(job).includes(selectedDate)
    );
    return sortInstallsByUrgency(matching);
  }, [installJobs, selectedDate]);

  // Install availability for selectedDate across all crew members
  const installAssignmentToday = useMemo(() => {
    const map: Record<string, InstallJob> = {};
    for (const job of scheduledInstallsToday) {
      for (const techId of job.assignedTechIds) {
        map[techId] = job;
      }
    }
    return map;
  }, [scheduledInstallsToday]);

  const busyInstallCount = allInstallCrew.filter((t) =>
    Boolean(installAssignmentToday[t.id])
  ).length;

  const unscheduledInstallCount = installJobs.filter(
    (j) =>
      !j.startDate.trim() &&
      j.status !== 'completed' &&
      j.status !== 'cancelled' &&
      hasEstimateDeposit(j)
  ).length;
  const noDepositEstimateCount = installJobs.filter(
    (j) =>
      !j.startDate.trim() &&
      j.status !== 'completed' &&
      j.status !== 'cancelled' &&
      !hasEstimateDeposit(j)
  ).length;

  const activeEmergencyCount = installJobs.filter(
    (j) =>
      j.urgency === 'emergency' &&
      j.status !== 'completed' &&
      j.status !== 'cancelled'
  ).length;

  const hasAnyJobs = installJobs.length > 0;

  const recentSavedJobs = useMemo(() => {
    const parseIdTime = (id: string): number => {
      const parts = id.split('_');
      if (parts.length >= 2) {
        const ts = parseInt(parts[1], 36);
        if (Number.isFinite(ts) && ts > 0) return ts;
      }
      return 0;
    };
    return [...installJobs]
      .sort((a, b) => parseIdTime(b.id) - parseIdTime(a.id))
      .slice(0, 8);
  }, [installJobs]);

  const customerDirectory = useMemo(
    () => buildCustomerDirectory({ salesLeads, installJobs, plumbingLeads }),
    [salesLeads, installJobs, plumbingLeads]
  );
  const [customerQuery, setCustomerQuery] = useState('');

  return (
    <div className="space-y-5">
      <PageCustomerLookup
        directory={customerDirectory}
        pageLabel="Overview"
        query={customerQuery}
        onQueryChange={setCustomerQuery}
        placeholder="Type a customer name to pull overview details and Open Podium..."
      />

      {/* Universal Search across Jobs, Estimates & Crew */}
      <UniversalSearchBar
        installJobs={installJobs}
        technicians={technicians}
        onSelectInstallJob={onEditInstall}
        onSelectTechnician={onOpenCrew}
        onOpenStreetView={onOpenStreetView}
      />

      {/* Address Street View Search */}
      <StreetViewSearchPanel workspace={workspace} />

      {/* Optional Empty-Workspace Sample Loader */}
      {workspace?.hasHq && !hasAnyJobs && (
        <div className="bg-white border border-blue-200/80 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Your {dedicatedInstallTechs.length} Leads, {installHelpers.length} Helpers &amp;{' '}
            {emergencyTechs.length} Emergency Install Techs are ready. Add an install job or load sample Cape Cod sites.
          </div>
          <button
            type="button"
            disabled={populatingSamples}
            onClick={() => void onPopulateSampleJobs()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {populatingSamples ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>Load Sample Cape Cod Installs</span>
          </button>
        </div>
      )}

      {/* Compact 3-Column Single-Row Install KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-blue-50/85 border border-blue-200 rounded-lg px-3.5 py-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-blue-900 truncate">
              Active Installs on Date
            </span>
            <span className="text-[11px] font-mono tabular-nums font-semibold text-blue-700 shrink-0">
              {selectedDate}
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-blue-950">
              {scheduledInstallsToday.length}
            </span>
            <span className="text-[11px] text-slate-600 truncate">
              {busyInstallCount} tech{busyInstallCount === 1 ? '' : 's'} assigned
            </span>
          </div>
        </div>

        <div
          className={`border rounded-lg px-3.5 py-2.5 min-w-0 ${
            unscheduledInstallCount > 0
              ? 'bg-amber-50/75 border-amber-200'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[11px] font-semibold truncate ${
                unscheduledInstallCount > 0 ? 'text-amber-900' : 'text-emerald-900'
              }`}
            >
              Ready to Schedule (Deposited)
            </span>
            <span
              className={`text-[11px] font-semibold shrink-0 ${
                unscheduledInstallCount > 0 ? 'text-amber-800' : 'text-emerald-700'
              }`}
            >
              {unscheduledInstallCount > 0 ? 'Needs crew' : 'Queue clear'}
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {unscheduledInstallCount}
            </span>
            <span className="text-[11px] text-slate-600 truncate">
              {noDepositEstimateCount > 0
                ? `${noDepositEstimateCount} awaiting deposit`
                : 'All deposited / financed'}
            </span>
          </div>
        </div>

        <div
          className={`border rounded-lg px-3.5 py-2.5 min-w-0 ${
            activeEmergencyCount > 0
              ? 'bg-red-50/85 border-red-300'
              : 'bg-white border-blue-200/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[11px] font-semibold truncate ${
                activeEmergencyCount > 0 ? 'text-red-800' : 'text-slate-600'
              }`}
            >
              Active Emergency Installs
            </span>
            <span
              className={`text-[11px] font-semibold shrink-0 ${
                activeEmergencyCount > 0 ? 'text-red-700' : 'text-blue-700'
              }`}
            >
              {emergencyTechs.length} emergency tech{emergencyTechs.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={`text-xl font-bold font-mono tabular-nums ${
                activeEmergencyCount > 0 ? 'text-red-900' : 'text-slate-900'
              }`}
            >
              {activeEmergencyCount}
            </span>
            <span
              className={`text-[11px] truncate ${
                activeEmergencyCount > 0 ? 'text-red-800' : 'text-slate-500'
              }`}
            >
              {activeEmergencyCount > 0 ? 'Priority dispatch' : 'None active'}
            </span>
          </div>
        </div>
      </div>

      {/* Scheduled Installs Directly Above the Live Travel Routes Map */}
      <section className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-blue-50/75 border-b border-blue-200/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
            <h3 className="text-sm font-semibold text-blue-950">
              Scheduled Installs ({scheduledInstallsToday.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="overview-date" className="text-xs font-semibold text-blue-950">
              Schedule Date
            </label>
            <input
              id="overview-date"
              type="date"
              value={selectedDate}
              onChange={(e) => onDateChange(e.target.value)}
              className="px-2.5 py-1 text-xs font-mono tabular-nums border border-blue-200 rounded text-slate-900 bg-white"
            />
          </div>
        </div>

        {scheduledInstallsToday.length === 0 ? (
          <div className="p-5 text-center text-xs text-slate-500">
            No installs scheduled on <span className="font-mono">{selectedDate}</span>.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 max-h-[380px] overflow-y-auto">
            {scheduledInstallsToday.map((job) => {
              const isEmergency = job.urgency === 'emergency';
              const crewNames = job.assignedTechIds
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
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    isEmergency
                      ? 'bg-red-50 hover:bg-red-100/80'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {isEmergency ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      ) : (
                        <Wrench className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      <span
                        className={`font-semibold truncate ${
                          isEmergency ? 'text-red-950' : 'text-slate-900'
                        }`}
                      >
                        {job.customerName}
                      </span>
                      <CopyNameButton name={job.customerName} />
                    </div>
                    <span
                      className={`font-mono text-[11px] shrink-0 font-semibold ${URGENCY_META[job.urgency].textClass}`}
                    >
                      {job.durationDays > 0 ? `${formatDurationDays(job.durationDays)}d · ` : ''}
                      {URGENCY_META[job.urgency].label}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
                    <span className="truncate">
                      {job.jobType ? `${job.jobType} · ` : ''}
                      {job.address}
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
                    {onOpenPhotos && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenPhotos({
                            entityType: 'job',
                            entityId: job.id,
                            customerName: job.customerName,
                            subtitle: job.address || job.jobType,
                          });
                        }}
                        title={`Upload or view photos for ${job.customerName}`}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          (job.photoCount || 0) > 0
                            ? 'text-blue-700 bg-blue-50 hover:bg-blue-100 border-blue-200'
                            : 'text-slate-600 bg-white hover:bg-slate-50 border-slate-200'
                        }`}
                      >
                        <Camera className="w-3 h-3" />
                        <span>
                          Photos{(job.photoCount || 0) > 0 ? ` (${job.photoCount})` : ''}
                        </span>
                      </button>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                    Crew: <strong className="text-slate-700">{crewNames || 'Unassigned'}</strong>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Cape Cod, Massachusetts Live Travel Routes Map */}
      <div className="flex flex-col">
        <LiveRouteMap
          workspace={workspace}
          technicians={technicians}
          installJobs={installJobs}
          selectedDate={selectedDate}
          mapConsentMode={mapConsentMode}
          onChangeMapConsent={onChangeMapConsent}
          onSelectInstallJob={onEditInstall}
          onPersistJobCoords={onPersistJobCoords}
        />
        <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
          <Building2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
          <span className="truncate">
            Shop HQ:{' '}
            <strong className="font-medium text-slate-700">
              {workspace?.hqAddress || DEFAULT_SHOP_HQ_ADDRESS}
            </strong>
          </span>
        </div>
      </div>

      {/* Recently Saved in Database Feed */}
      {recentSavedJobs.length > 0 && (
        <section className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
          <div className="px-5 py-3 bg-blue-50/75 border-b border-blue-200/70 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-blue-950">
              Recently Saved in Database ({installJobs.length} Total)
            </h2>
            <button
              type="button"
              onClick={onOpenSoldEstimates}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline cursor-pointer"
            >
              <span>View All in Install Schedule</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {recentSavedJobs.map((job) => {
              const hasDep = hasEstimateDeposit(job);
              const town = extractTownFromAddress(job.address);
              const statusLabel =
                job.status === 'completed'
                  ? 'Completed'
                  : job.status === 'cancelled'
                    ? 'Cancelled'
                    : job.startDate.trim()
                      ? job.assignedTechIds.length > 0
                        ? `Scheduled (${job.startDate})`
                        : `Unassigned (${job.startDate})`
                      : hasDep
                        ? 'Ready Queue'
                        : 'No Deposit';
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
                  className="w-full px-5 py-2.5 text-left hover:bg-blue-50/40 transition-colors flex flex-wrap items-center justify-between gap-2 text-xs cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="inline-flex items-center gap-0.5 min-w-0">
                      <span className="font-semibold text-slate-900">{job.customerName}</span>
                      <CopyNameButton name={job.customerName} />
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-slate-600">{job.address || town}</span>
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
                    {onOpenPhotos && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenPhotos({
                            entityType: 'job',
                            entityId: job.id,
                            customerName: job.customerName,
                            subtitle: job.address || job.jobType,
                          });
                        }}
                        title={`Upload or view photos for ${job.customerName}`}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          (job.photoCount || 0) > 0
                            ? 'text-blue-700 bg-blue-50 hover:bg-blue-100 border-blue-200'
                            : 'text-slate-600 bg-white hover:bg-slate-50 border-slate-200'
                        }`}
                      >
                        <Camera className="w-3 h-3" />
                        <span>
                          Photos{(job.photoCount || 0) > 0 ? ` (${job.photoCount})` : ''}
                        </span>
                      </button>
                    )}
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-slate-600">
                      Deposit:{' '}
                      <strong className={hasDep ? 'text-emerald-700' : 'text-amber-800'}>
                        {hasDep ? 'Yes' : 'No'}
                      </strong>
                    </span>
                    {job.lat === 0 && job.lng === 0 && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="text-amber-700 font-medium">Map pin unverified</span>
                      </>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {statusLabel}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
