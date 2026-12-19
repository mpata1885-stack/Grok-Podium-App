import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Search,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { InstallJob, Technician, URGENCY_META } from '../types/hvac';
import {
  extractTownFromAddress,
  formatDurationDays,
  hasEstimateDeposit,
} from '../utils/scheduling';
import { StreetViewTarget } from './StreetViewModal';
import { CopyNameButton } from './CopyNameButton';

interface UniversalSearchBarProps {
  installJobs: InstallJob[];
  technicians: Technician[];
  onSelectInstallJob: (job: InstallJob) => void;
  onSelectTechnician: () => void;
  onOpenStreetView: (target: StreetViewTarget) => void;
}

export const UniversalSearchBar: React.FC<UniversalSearchBarProps> = ({
  installJobs,
  technicians,
  onSelectInstallJob,
  onSelectTechnician,
  onOpenStreetView,
}) => {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const techNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of technicians) map[t.id] = t.name;
    return map;
  }, [technicians]);

  const trimmed = query.trim().toLowerCase();

  const matchingJobs = useMemo(() => {
    if (!trimmed) return [];
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    return installJobs.filter((job) => {
      const crewText = job.assignedTechIds
        .map((id) => techNameById[id] || '')
        .join(' ');
      const haystack = [
        job.customerName,
        job.customerPhone,
        job.address,
        job.jobType,
        job.estimateNumber || '',
        job.soldBy || '',
        job.acceptedEquipment || '',
        job.notes,
        job.preferredTimingNotes || '',
        job.neededByDate || '',
        job.startDate,
        job.startTime || '',
        job.status,
        job.urgency,
        job.hasMassSaveRebate ? 'mass save rebate' : '',
        job.isFinanced ? 'financed' : '',
        crewText,
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [installJobs, techNameById, trimmed]);

  const matchingTechs = useMemo(() => {
    if (!trimmed) return [];
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    return technicians.filter((tech) => {
      const roleText =
        tech.role === 'emergency'
          ? 'emergency install tech'
          : tech.role === 'helper'
            ? 'install helper'
            : 'lead install technician';
      const haystack = [
        tech.name,
        tech.vanLabel,
        tech.phone,
        tech.baseAddress,
        tech.status,
        roleText,
        tech.skills.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [technicians, trimmed]);

  const totalMatches = matchingJobs.length + matchingTechs.length;
  const showDropdown = isOpen && trimmed.length > 0;

  const getJobStatusSummary = (job: InstallJob) => {
    if (job.status === 'completed') return 'Completed';
    if (job.status === 'cancelled') return 'Cancelled';
    if (job.startDate.trim()) {
      const timeLabel = job.startTime ? ` ${job.startTime}` : '';
      return `Scheduled ${job.startDate}${timeLabel}`;
    }
    return hasEstimateDeposit(job) ? 'With Deposit · Unscheduled' : 'Sold · No Deposit';
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="bg-white border border-blue-200/80 rounded-lg p-3.5 shadow-xs">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-blue-600 absolute left-3.5 pointer-events-none" />
          <input
            id="universal-search-input"
            type="text"
            value={query}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setIsOpen(false);
              }
            }}
            placeholder="Universal Search — find any customer, estimate #, address, town, equipment, salesperson, or crew member..."
            autoComplete="off"
            className="w-full pl-10 pr-24 py-2.5 text-sm bg-blue-50/35 border border-blue-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
          />
          <div className="absolute right-3 flex items-center gap-2">
            {trimmed.length > 0 && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {totalMatches} {totalMatches === 1 ? 'match' : 'matches'}
              </span>
            )}
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setIsOpen(false);
                }}
                aria-label="Clear universal search"
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {showDropdown && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 bg-white border border-blue-200 rounded-lg shadow-xl max-h-[420px] overflow-y-auto">
          {totalMatches === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No matching customers, estimates, addresses, or technicians found for{' '}
              <strong className="text-slate-700">&ldquo;{query.trim()}&rdquo;</strong>.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {matchingJobs.length > 0 && (
                <div>
                  <div className="px-4 py-2 bg-blue-50/80 border-b border-blue-100 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-blue-900">
                    <span>Jobs &amp; Sold Estimates ({matchingJobs.length})</span>
                    {matchingJobs.length > 12 && (
                      <span className="font-normal normal-case text-slate-500">
                        Showing first 12
                      </span>
                    )}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {matchingJobs.slice(0, 12).map((job) => {
                      const isEmergency = job.urgency === 'emergency';
                      const town = extractTownFromAddress(job.address);
                      const crewNames = job.assignedTechIds
                        .map((id) => techNameById[id])
                        .filter(Boolean)
                        .join(', ');
                      return (
                        <div
                          key={job.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setIsOpen(false);
                            onSelectInstallJob(job);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setIsOpen(false);
                              onSelectInstallJob(job);
                            }
                          }}
                          className={`w-full text-left px-4 py-2.5 transition-colors cursor-pointer ${
                            isEmergency
                              ? 'bg-red-50/70 hover:bg-red-50'
                              : 'hover:bg-blue-50/40'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isEmergency ? (
                                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                              ) : (
                                <Wrench className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              )}
                              <span className="font-semibold text-slate-900 truncate">
                                {job.customerName}
                              </span>
                              <CopyNameButton name={job.customerName} />
                              {job.estimateNumber && (
                                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                  #{job.estimateNumber}
                                </span>
                              )}
                            </div>
                            <span
                              className={`font-mono text-[11px] font-semibold shrink-0 ${
                                isEmergency
                                  ? URGENCY_META.emergency.textClass
                                  : job.startDate.trim()
                                    ? 'text-blue-700'
                                    : hasEstimateDeposit(job)
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                              }`}
                            >
                              {getJobStatusSummary(job)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
                            <span className="truncate">
                              {job.jobType} · {town}
                              {job.address ? ` (${job.address})` : ''}
                            </span>
                            {job.address.trim() && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIsOpen(false);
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
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                            <span>{formatDurationDays(job.durationDays)}d</span>
                            {job.soldBy && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span>Sold by {job.soldBy}</span>
                              </>
                            )}
                            {crewNames && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span>Crew: {crewNames}</span>
                              </>
                            )}
                            {job.hasMassSaveRebate && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="text-emerald-700 font-medium">
                                  Mass Save
                                  {job.massSaveRebateAmount
                                    ? ` $${job.massSaveRebateAmount.toLocaleString()}`
                                    : ''}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {matchingTechs.length > 0 && (
                <div>
                  <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wide text-slate-700">
                    Crew &amp; Technicians ({matchingTechs.length})
                  </div>
                  <div className="divide-y divide-slate-100">
                    {matchingTechs.map((tech) => (
                      <div
                        key={tech.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setIsOpen(false);
                          onSelectTechnician();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setIsOpen(false);
                            onSelectTechnician();
                          }
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs">
                            <User className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="font-semibold text-slate-900">{tech.name}</span>
                            <CopyNameButton name={tech.name} />
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-[11px] text-slate-600">
                              {tech.vanLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                            {tech.skills.join(' · ') || 'No skills assigned'}
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-blue-700 shrink-0">
                          Open Crew &rarr;
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
