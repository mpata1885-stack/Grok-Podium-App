import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  ExternalLink,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  ELECTRICAL_OPTIONS,
  ElectricalStatus,
  HVAC_SKILLS,
  InstallJob,
  InstallStatus,
  SOLD_BY_OPTIONS,
  START_TIME_OPTIONS,
  StartTimeOption,
  Technician,
  UTILITIES_OPTIONS,
  UrgencyLevel,
  UtilitiesStatus,
  VALIDATION_LIMITS,
} from '../types/hvac';
import {
  evaluateInstallTechsForWindow,
  findBestInstallRecommendation,
  formatDurationDays,
  formatShortDate,
  hasEstimateDeposit,
  toDateString,
} from '../utils/scheduling';
import { resolveAddressText } from '../hooks/useMapsServices';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { DeadlineDatePickerButton } from './DeadlineDatePickerButton';
import { StreetViewTarget } from './StreetViewModal';

export interface DrawerMode {
  job?: InstallJob;
  defaultDate?: string;
}

interface JobDrawerModalProps {
  mode: DrawerMode | null;
  technicians: Technician[];
  installJobs: InstallJob[];
  onClose: () => void;
  onSaveInstall: (
    data: Omit<InstallJob, 'id' | 'ownerId'>,
    existingId?: string
  ) => Promise<void>;
  onDeleteInstall: (jobId: string) => Promise<void>;
  onMarkCompleted?: (jobId: string, customerName: string) => Promise<void>;
  onReopenInstall?: (
    jobId: string,
    customerName: string,
    hasSchedule: boolean
  ) => Promise<void>;
  onOpenStreetView: (target: StreetViewTarget) => void;
}

function isSafeHttpsUrl(value: string | undefined): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

export const JobDrawerModal: React.FC<JobDrawerModalProps> = ({
  mode,
  technicians,
  installJobs,
  onClose,
  onSaveInstall,
  onDeleteInstall,
  onMarkCompleted,
  onReopenInstall,
  onOpenStreetView,
}) => {
  const today = toDateString(new Date());
  const placesLib = useMapsLibrary('places');

  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [crewDropdownOpen, setCrewDropdownOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const errorBottomRef = useRef<HTMLDivElement>(null);
  const crewDropdownRef = useRef<HTMLDivElement>(null);

  // Customer & Site
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [placeId, setPlaceId] = useState('');
  const [coordsCachedAt, setCoordsCachedAt] = useState('');
  const [notes, setNotes] = useState('');

  // Install fields
  const [jobType, setJobType] = useState('');
  const [requiredSkills, setRequiredSkills] = useState<string[]>([]);
  const [crewSize, setCrewSize] = useState(2);
  const [durationDaysInput, setDurationDaysInput] = useState('');
  const [urgency, setUrgency] = useState<UrgencyLevel>('standard');
  const [installStatus, setInstallStatus] = useState<InstallStatus>('unscheduled');
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState<StartTimeOption>('');
  const [assignedTechIds, setAssignedTechIds] = useState<string[]>([]);
  const [estimateNumber, setEstimateNumber] = useState('');
  const [soldBy, setSoldBy] = useState('');
  const [soldDate, setSoldDate] = useState('');
  const [saleAmountInput, setSaleAmountInput] = useState('');
  const [serviceTitanUrl, setServiceTitanUrl] = useState('');
  const [acceptedEquipment, setAcceptedEquipment] = useState('');
  const [depositDate, setDepositDate] = useState('');
  const [depositAmountInput, setDepositAmountInput] = useState('');
  const [isFinanced, setIsFinanced] = useState(false);
  const [hasMassSaveRebate, setHasMassSaveRebate] = useState(false);
  const [massSaveRebateAmountInput, setMassSaveRebateAmountInput] = useState('');
  const [electrical, setElectrical] = useState<ElectricalStatus>('');
  const [gotUtilities, setGotUtilities] = useState<UtilitiesStatus>('');
  const [preferredTimingNotes, setPreferredTimingNotes] = useState('');
  const [neededByDate, setNeededByDate] = useState('');

  const parsedDurationDays = useMemo(() => {
    if (!durationDaysInput.trim()) return 0;
    const num = Number(durationDaysInput);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.max(
      VALIDATION_LIMITS.minDurationDays,
      Math.min(VALIDATION_LIMITS.maxDurationDays, Math.round(num * 100) / 100)
    );
  }, [durationDaysInput]);

  const parsedDepositAmount = useMemo(() => {
    if (!depositAmountInput.trim()) return 0;
    const num = Number(depositAmountInput.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.min(10000000, Math.round(num * 100) / 100);
  }, [depositAmountInput]);

  const halfSaleAmount = useMemo(() => {
    if (!saleAmountInput.trim()) return 0;
    const num = Number(saleAmountInput.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round((num / 2) * 100) / 100;
  }, [saleAmountInput]);

  const parsedMassSaveRebateAmount = useMemo(() => {
    if (!hasMassSaveRebate || !massSaveRebateAmountInput.trim()) return 0;
    const num = Number(massSaveRebateAmountInput.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.min(10000000, Math.round(num * 100) / 100);
  }, [hasMassSaveRebate, massSaveRebateAmountInput]);

  const qualifiesAsDeposited = hasEstimateDeposit({
    depositDate,
    depositAmount: parsedDepositAmount,
    isFinanced,
  });

  const legacySoldByOption =
    soldBy.trim() && !(SOLD_BY_OPTIONS as readonly string[]).includes(soldBy.trim())
      ? soldBy.trim()
      : '';

  const installTechs = useMemo(() => {
    const leads = technicians.filter((t) => t.role === 'install');
    const helpers = technicians.filter((t) => t.role === 'helper');
    const emergency = technicians.filter((t) => t.role === 'emergency');
    return [...leads, ...helpers, ...emergency];
  }, [technicians]);

  const isEditing = Boolean(mode?.job);
  const editingInstallId = mode?.job?.id;

  useEffect(() => {
    if (!mode) return;
    setFormError('');
    setConfirmingDelete(false);
    setCrewDropdownOpen(false);

    if (mode.job) {
      const j = mode.job;
      setCustomerName(j.customerName);
      setCustomerPhone(j.customerPhone);
      setAddress(j.address);
      setLat(j.lat);
      setLng(j.lng);
      setPlaceId(j.placeId || '');
      setCoordsCachedAt(j.coordsCachedAt || '');
      setNotes(j.notes);
      setJobType(j.jobType || '');
      setRequiredSkills(j.requiredSkills);
      setCrewSize(j.crewSize);
      setDurationDaysInput(j.durationDays > 0 ? formatDurationDays(j.durationDays) : '');
      setUrgency(j.urgency);
      setInstallStatus(j.status);
      setStartDate(j.startDate);
      setStartTime(j.startTime || '');
      setAssignedTechIds(j.assignedTechIds);
      setEstimateNumber(j.estimateNumber || '');
      setSoldBy(j.soldBy || '');
      setSoldDate(j.soldDate || '');
      setSaleAmountInput(j.saleAmount && j.saleAmount > 0 ? String(j.saleAmount) : '');
      setServiceTitanUrl(j.serviceTitanUrl || '');
      setAcceptedEquipment(j.acceptedEquipment || '');
      setDepositDate(j.depositDate || '');
      setDepositAmountInput(
        j.depositAmount && j.depositAmount > 0 ? String(j.depositAmount) : ''
      );
      setIsFinanced(Boolean(j.isFinanced));
      setHasMassSaveRebate(Boolean(j.hasMassSaveRebate));
      setMassSaveRebateAmountInput(
        j.hasMassSaveRebate && j.massSaveRebateAmount && j.massSaveRebateAmount > 0
          ? String(j.massSaveRebateAmount)
          : ''
      );
      setElectrical(j.electrical || '');
      setGotUtilities(j.gotUtilities || '');
      setPreferredTimingNotes(j.preferredTimingNotes || '');
      setNeededByDate(j.neededByDate || '');
    } else {
      setCustomerName('');
      setCustomerPhone('');
      setAddress('');
      setLat(0);
      setLng(0);
      setPlaceId('');
      setCoordsCachedAt('');
      setNotes('');
      setJobType('');
      setRequiredSkills([]);
      setCrewSize(2);
      setDurationDaysInput('');
      setUrgency('standard');
      setInstallStatus(mode.defaultDate ? 'scheduled' : 'unscheduled');
      setStartDate(mode.defaultDate || '');
      setStartTime('');
      setAssignedTechIds([]);
      setEstimateNumber('');
      setSoldBy('');
      setSoldDate('');
      setSaleAmountInput('');
      setServiceTitanUrl('');
      setAcceptedEquipment('');
      setDepositDate('');
      setDepositAmountInput('');
      setIsFinanced(false);
      setHasMassSaveRebate(false);
      setMassSaveRebateAmountInput('');
      setElectrical('');
      setGotUtilities('');
      setPreferredTimingNotes('');
      setNeededByDate('');
    }
  }, [mode, today]);

  // Smart Install Crew Evaluation (Lead Installers, Install Helpers & Emergency Install Techs)
  const effectiveScheduleDays = parsedDurationDays > 0 ? parsedDurationDays : 1;

  const installEvaluations = useMemo(() => {
    return evaluateInstallTechsForWindow(
      installTechs,
      installJobs,
      requiredSkills,
      startDate || today,
      effectiveScheduleDays,
      editingInstallId
    );
  }, [
    installTechs,
    installJobs,
    requiredSkills,
    startDate,
    today,
    effectiveScheduleDays,
    editingInstallId,
  ]);

  const installRecommendation = useMemo(() => {
    return findBestInstallRecommendation(
      installTechs,
      installJobs,
      requiredSkills,
      crewSize,
      effectiveScheduleDays,
      startDate || today,
      editingInstallId,
      urgency
    );
  }, [
    installTechs,
    installJobs,
    requiredSkills,
    crewSize,
    effectiveScheduleDays,
    startDate,
    today,
    editingInstallId,
    urgency,
  ]);

  useEffect(() => {
    if (!crewDropdownOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (
        crewDropdownRef.current &&
        !crewDropdownRef.current.contains(event.target as Node)
      ) {
        setCrewDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCrewDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [crewDropdownOpen]);

  const selectedCrewNames = useMemo(() => {
    const techMap = new Map(technicians.map((t) => [t.id, t.name]));
    return assignedTechIds
      .map((id) => techMap.get(id))
      .filter((name): name is string => Boolean(name));
  }, [assignedTechIds, technicians]);

  if (!mode) return null;

  const toggleSkill = (skill: string) => {
    setRequiredSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  const toggleAssignedTech = (techId: string) => {
    setAssignedTechIds((prev) =>
      prev.includes(techId) ? prev.filter((id) => id !== techId) : [...prev, techId]
    );
  };

  const reportFormError = (msg: string) => {
    setFormError(msg);
    window.setTimeout(() => {
      errorBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 30);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!customerName.trim()) {
      reportFormError('Customer name is required.');
      return;
    }
    if (!address.trim()) {
      reportFormError('Street address is required.');
      return;
    }

    setSaving(true);
    try {
      let finalAddress = address.trim();
      let finalLat = lat;
      let finalLng = lng;
      let finalPlaceId = placeId.trim();
      let finalCoordsCachedAt = coordsCachedAt.trim();
      if (finalLat === 0 && finalLng === 0 && placesLib) {
        const resolved = await resolveAddressText(placesLib, finalAddress);
        if (resolved) {
          finalAddress = resolved.address;
          finalLat = resolved.lat;
          finalLng = resolved.lng;
          finalPlaceId = resolved.placeId || '';
          finalCoordsCachedAt = resolved.cachedAt || new Date().toISOString();
          setAddress(resolved.address);
          setLat(resolved.lat);
          setLng(resolved.lng);
          setPlaceId(finalPlaceId);
          setCoordsCachedAt(finalCoordsCachedAt);
        }
      }

      const cleanUrl = serviceTitanUrl.trim();
      if (cleanUrl) {
        let validHttps = false;
        try {
          validHttps = new URL(cleanUrl).protocol === 'https:';
        } catch {
          validHttps = false;
        }
        if (!validHttps) {
          reportFormError('ServiceTitan link must be a valid https:// URL.');
          setSaving(false);
          return;
        }
      }

      let safeDurationDays = 0;
      if (durationDaysInput.trim()) {
        const rawDaysNum = Number(durationDaysInput);
        if (!Number.isFinite(rawDaysNum) || rawDaysNum <= 0 || rawDaysNum > 14) {
          reportFormError('Install days must be left blank or a number between 0.05 and 14 (up to 2 decimal places).');
          setSaving(false);
          return;
        }
        safeDurationDays = Math.max(
          VALIDATION_LIMITS.minDurationDays,
          Math.min(VALIDATION_LIMITS.maxDurationDays, Math.round(rawDaysNum * 100) / 100)
        );
      }

      const parsedAmount = saleAmountInput.trim()
        ? Number(saleAmountInput.replace(/[^0-9.]/g, ''))
        : 0;
      const safeAmount =
        Number.isFinite(parsedAmount) && parsedAmount >= 0
          ? Math.min(10000000, Math.round(parsedAmount * 100) / 100)
          : 0;

      const cleanStartDate = startDate.trim();
      const finalStatus: InstallStatus =
        installStatus === 'completed' || installStatus === 'cancelled'
          ? installStatus
          : cleanStartDate
            ? installStatus === 'unscheduled'
              ? 'scheduled'
              : installStatus
            : 'unscheduled';

      await onSaveInstall(
        {
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          address: finalAddress,
          lat: finalLat,
          lng: finalLng,
          ...(finalPlaceId ? { placeId: finalPlaceId } : {}),
          ...(finalCoordsCachedAt ? { coordsCachedAt: finalCoordsCachedAt } : {}),
          jobType: jobType.trim(),
          requiredSkills,
          crewSize,
          durationDays: safeDurationDays,
          urgency,
          status: finalStatus,
          startDate: cleanStartDate,
          startTime,
          assignedTechIds,
          notes: notes.trim(),
          estimateNumber: estimateNumber.trim().replace(/^#+/, ''),
          soldBy: soldBy.trim(),
          soldDate: soldDate.trim(),
          saleAmount: safeAmount,
          serviceTitanUrl: cleanUrl,
          acceptedEquipment: acceptedEquipment.trim(),
          depositDate: depositDate.trim(),
          depositAmount: parsedDepositAmount,
          isFinanced,
          hasMassSaveRebate,
          massSaveRebateAmount: hasMassSaveRebate ? parsedMassSaveRebateAmount : 0,
          electrical,
          gotUtilities,
          preferredTimingNotes: preferredTimingNotes.trim(),
          neededByDate: neededByDate.trim(),
        },
        editingInstallId
      );
      onClose();
    } catch (err) {
      reportFormError(err instanceof Error ? err.message : 'Unable to save record.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]">
      <div className="w-full max-w-xl bg-white h-full border-l border-blue-200 flex flex-col shadow-2xl">
        {/* Drawer Header */}
        <div
          className={`px-6 py-4 border-b flex items-center justify-between ${
            urgency === 'emergency'
              ? 'bg-gradient-to-r from-red-700 to-red-600 border-red-800 text-white'
              : 'bg-gradient-to-r from-blue-900 to-blue-700 border-blue-900 text-white'
          }`}
        >
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-white">
                {isEditing
                  ? 'Sold Estimate / Install Details'
                  : 'New Install Job / Sold Estimate'}
              </h2>
              {urgency === 'emergency' && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-red-100 uppercase tracking-wide">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-200" />
                  Emergency
                </span>
              )}
            </div>
            <p
              className={`text-xs mt-0.5 ${
                urgency === 'emergency' ? 'text-red-100' : 'text-blue-100'
              }`}
            >
              Match certifications, install days, deposit status, and crew across {installTechs.length} install techs
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 text-white/80 hover:text-white rounded-md hover:bg-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {isEditing && editingInstallId && installStatus === 'completed' && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>This install is marked Completed and listed under Completed Installs.</span>
              </div>
              {onReopenInstall && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      await onReopenInstall(
                        editingInstallId,
                        customerName.trim() || 'Install job',
                        Boolean(startDate.trim())
                      );
                      onClose();
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100/60 rounded cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reopen Job</span>
                </button>
              )}
            </div>
          )}

          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Customer & Verified Site Address */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="customer-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Customer / Account Name
                </label>
                <input
                  id="customer-name"
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.nameMax}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g., Sarah & Mark Donovan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="customer-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact Phone
                </label>
                <input
                  id="customer-phone"
                  type="tel"
                  maxLength={VALIDATION_LIMITS.phoneMax}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="(508) 555-0192"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="job-address" className="block text-xs font-semibold text-slate-700">
                  Job Site Street Address (Massachusetts)
                </label>
                {address.trim() && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenStreetView({
                        label: customerName.trim() || 'Job Site',
                        address: address.trim(),
                        lat,
                        lng,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                  >
                    <Compass className="w-3 h-3" />
                    <span>Street View</span>
                  </button>
                )}
              </div>
              <AddressAutocompleteInput
                id="job-address"
                value={address}
                hasCoordinates={lat !== 0 || lng !== 0}
                onChangeText={(nextText) => {
                  setAddress(nextText);
                  setLat(0);
                  setLng(0);
                  setPlaceId('');
                  setCoordsCachedAt('');
                }}
                onSelect={(resolved) => {
                  setAddress(resolved.address);
                  setLat(resolved.lat);
                  setLng(resolved.lng);
                  setPlaceId(resolved.placeId || '');
                  setCoordsCachedAt(resolved.cachedAt || new Date().toISOString());
                }}
                onClear={() => {
                  setAddress('');
                  setLat(0);
                  setLng(0);
                  setPlaceId('');
                  setCoordsCachedAt('');
                }}
              />
              {lat === 0 && lng === 0 && (
                <p className="mt-1 text-[11px] font-medium text-amber-800">
                  Required before saving — select a verified Massachusetts address from the Google Places dropdown.
                </p>
              )}
            </div>
          </div>

          <hr className="border-slate-200" />

          {/* Install Job Fields */}
          <div className="space-y-4">
            {/* Unified Schedule: Start Date, Start Time (8AM / 1PM) & Manual Crew Assignment */}
            <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label htmlFor="start-date" className="block text-xs font-semibold text-slate-700">
                      Start Date
                    </label>
                    {startDate && (
                      <button
                        type="button"
                        onClick={() => {
                          setStartDate('');
                          setStartTime('');
                          if (installStatus === 'scheduled') {
                            setInstallStatus('unscheduled');
                          }
                        }}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    id="start-date"
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setStartDate(nextDate);
                      if (nextDate.trim() && installStatus === 'unscheduled') {
                        setInstallStatus('scheduled');
                      } else if (!nextDate.trim() && installStatus === 'scheduled') {
                        setInstallStatus('unscheduled');
                      }
                    }}
                    className="w-full px-2.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span>Start Time</span>
                    </span>
                    {startTime && (
                      <button
                        type="button"
                        onClick={() => setStartTime('')}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2" role="group" aria-label="Install start time">
                    {START_TIME_OPTIONS.map((slot) => {
                      const active = startTime === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setStartTime(active ? '' : slot)}
                          className={`py-2 px-3 text-sm font-mono font-semibold rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-700 border-blue-700 text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {startDate && assignedTechIds.length === 0 && (
                <p className="text-[11px] text-amber-800">
                  Shows under <strong>Unassigned</strong> on the board until a tech is selected below.
                </p>
              )}

              {/* Manual Crew Assignment directly beside Start Date & Start Time */}
              <div className="pt-2.5 border-t border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-slate-500" />
                    <span>
                      Assign Crew Manually ({assignedTechIds.length}/{crewSize} selected)
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    {installRecommendation && (
                      <button
                        type="button"
                        onClick={() => {
                          setStartDate(installRecommendation.startDate);
                          setAssignedTechIds(installRecommendation.techIds);
                          if (installStatus === 'unscheduled') setInstallStatus('scheduled');
                        }}
                        title={`Recommended: ${installRecommendation.techNames.join(', ')} starting ${formatShortDate(installRecommendation.startDate)}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3 text-blue-700" />
                        <span>Auto-Assign Crew</span>
                      </button>
                    )}
                    {assignedTechIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAssignedTechIds([])}
                        className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Clear crew
                      </button>
                    )}
                  </div>
                </div>

                {installRecommendation && (
                  <p className="text-[11px] text-slate-600">
                    Suggested: <strong className="text-slate-800">{installRecommendation.techNames.join(', ')}</strong> · Starts{' '}
                    <span className="font-mono">{formatShortDate(installRecommendation.startDate)}</span>
                  </p>
                )}

                <div ref={crewDropdownRef} className="relative">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={crewDropdownOpen}
                    onClick={() => setCrewDropdownOpen((prev) => !prev)}
                    className={`w-full px-3 py-2 text-left text-sm bg-white border rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      crewDropdownOpen
                        ? 'border-blue-600 ring-2 ring-blue-600/20'
                        : 'border-slate-300 hover:border-slate-400'
                    }`}
                  >
                    <span
                      className={`truncate ${
                        selectedCrewNames.length > 0
                          ? 'text-slate-900 font-medium'
                          : 'text-slate-400'
                      }`}
                    >
                      {selectedCrewNames.length > 0
                        ? selectedCrewNames.join(', ')
                        : 'Select crew members...'}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                        crewDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {crewDropdownOpen && (
                    <div
                      role="listbox"
                      aria-multiselectable="true"
                      aria-label="Assign crew members"
                      className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-300 rounded-md shadow-lg overflow-hidden"
                    >
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                        {installEvaluations.map((ev) => {
                          const checked = assignedTechIds.includes(ev.tech.id);
                          return (
                            <button
                              key={ev.tech.id}
                              type="button"
                              role="option"
                              aria-selected={checked}
                              onClick={() => toggleAssignedTech(ev.tech.id)}
                              className={`w-full text-left flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors ${
                                checked ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                              }`}
                            >
                              <span
                                className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                  checked
                                    ? 'bg-blue-700 border-blue-700 text-white'
                                    : 'bg-white border-slate-300'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-900">
                                    {ev.tech.name}
                                    {ev.isHelper && (
                                      <span className="ml-1.5 text-[10px] font-medium text-amber-700">
                                        (Helper)
                                      </span>
                                    )}
                                    {ev.tech.role === 'emergency' && (
                                      <span className="ml-1.5 text-[10px] font-semibold text-red-700">
                                        (Emergency)
                                      </span>
                                    )}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-500">
                                    {ev.tech.vanLabel}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                  {ev.isHelper ? (
                                    <span className="text-slate-600 font-medium">
                                      Pairs with lead installer
                                    </span>
                                  ) : ev.qualified ? (
                                    <span className="text-emerald-700 font-medium">
                                      {ev.tech.role === 'emergency'
                                        ? 'Qualified Emergency Tech'
                                        : 'Qualified Lead'}
                                    </span>
                                  ) : (
                                    <span className="text-amber-700">
                                      Missing: {ev.missingSkills.join(', ')}
                                    </span>
                                  )}
                                  <span className="text-slate-300">·</span>
                                  {ev.availableOnDates ? (
                                    <span className="text-emerald-700">Available</span>
                                  ) : (
                                    <span className="text-red-700">{ev.conflictReason}</span>
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px]">
                        <span className="text-slate-600 font-medium">
                          {assignedTechIds.length} selected
                        </span>
                        <button
                          type="button"
                          onClick={() => setCrewDropdownOpen(false)}
                          className="font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {assignedTechIds.length > 0 &&
                  assignedTechIds.every(
                    (id) => technicians.find((t) => t.id === id)?.role === 'helper'
                  ) && (
                    <p className="text-[11px] text-amber-700 font-medium">
                      Tip: Install helpers are typically partnered with at least one lead or emergency installer.
                    </p>
                  )}
              </div>
            </div>

            {/* Deposit & Financing Section */}
            <div
              className={`p-3.5 rounded-md border space-y-3 ${
                qualifiesAsDeposited
                  ? 'bg-emerald-50/40 border-emerald-200'
                  : 'bg-amber-50/50 border-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Deposit &amp; Financing
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    qualifiesAsDeposited ? 'text-emerald-700' : 'text-amber-800'
                  }`}
                >
                  {qualifiesAsDeposited
                    ? 'Qualifies as Deposited · Shows below Dispatch Board'
                    : 'No Deposit Yet · Stays in Sold Estimates (No Deposit)'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                <div>
                  <label
                    htmlFor="drawer-deposit-date"
                    className="block text-[11px] font-medium text-slate-700 mb-1"
                  >
                    Deposit Date
                  </label>
                  <input
                    id="drawer-deposit-date"
                    type="date"
                    value={depositDate}
                    onChange={(e) => setDepositDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label
                      htmlFor="drawer-deposit-amount"
                      className="text-[11px] font-medium text-slate-700"
                    >
                      Deposit Amount ($)
                    </label>
                    <button
                      type="button"
                      disabled={halfSaleAmount <= 0}
                      onClick={() => setDepositAmountInput(String(halfSaleAmount))}
                      title={
                        halfSaleAmount > 0
                          ? `Fill in 50% of sold estimate ($${halfSaleAmount.toLocaleString('en-US', {
                              minimumFractionDigits: Math.round(halfSaleAmount * 100) % 100 !== 0 ? 2 : 0,
                              maximumFractionDigits: 2,
                            })})`
                          : 'Enter a Sale Amount first to calculate 50%'
                      }
                      className={`px-1.5 py-0.5 text-[10px] font-bold font-mono tabular-nums rounded border transition-colors whitespace-nowrap ${
                        halfSaleAmount > 0
                          ? parsedDepositAmount === halfSaleAmount
                            ? 'bg-emerald-700 text-white border-emerald-700 cursor-pointer'
                            : 'bg-blue-50 hover:bg-blue-700 text-blue-800 hover:text-white border-blue-300 cursor-pointer'
                          : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                      }`}
                    >
                      {halfSaleAmount > 0
                        ? `50% ($${halfSaleAmount.toLocaleString('en-US', {
                            minimumFractionDigits: Math.round(halfSaleAmount * 100) % 100 !== 0 ? 2 : 0,
                            maximumFractionDigits: 2,
                          })})`
                        : '50%'}
                    </button>
                  </div>
                  <input
                    id="drawer-deposit-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={depositAmountInput}
                    onChange={(e) => setDepositAmountInput(e.target.value)}
                    placeholder="Leave blank if none"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <label className="flex items-center gap-2 px-3 py-2 bg-white border border-slate-300 rounded-md text-xs font-semibold text-slate-800 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={isFinanced}
                    onChange={(e) => setIsFinanced(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span>Financed</span>
                </label>
              </div>
            </div>

            {isEditing && (
              <div>
                <label htmlFor="install-status" className="block text-xs font-semibold text-slate-700 mb-1">
                  Job Status
                </label>
                <select
                  id="install-status"
                  value={installStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as InstallStatus;
                    setInstallStatus(nextStatus);
                    if (nextStatus === 'unscheduled') {
                      setStartDate('');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  <option value="unscheduled">Unscheduled Backlog</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="install-urgency" className="block text-xs font-semibold text-slate-700 mb-1">
                  Urgency Level
                </label>
                <select
                  id="install-urgency"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as UrgencyLevel)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="emergency">Emergency (Immediate Slot)</option>
                  <option value="urgent">Urgent (Within 48h)</option>
                  <option value="high">High Priority</option>
                  <option value="standard">Standard Lead Time</option>
                </select>
              </div>

              <div>
                <label htmlFor="duration-days" className="block text-xs font-semibold text-slate-700 mb-1">
                  Install Days
                </label>
                <input
                  id="duration-days"
                  type="text"
                  inputMode="decimal"
                  value={durationDaysInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '' || /^\d{0,2}(\.\d{0,2})?$/.test(val)) {
                      setDurationDaysInput(val);
                    }
                  }}
                  placeholder="Blank or e.g. 0.5, 1, 2"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label htmlFor="crew-size" className="block text-xs font-semibold text-slate-700 mb-1">
                  Techs Needed
                </label>
                <input
                  id="crew-size"
                  type="number"
                  min={VALIDATION_LIMITS.minCrewSize}
                  max={VALIDATION_LIMITS.maxCrewSize}
                  value={crewSize}
                  onChange={(e) => setCrewSize(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Mass Save Rebate Section */}
            <div
              className={`p-3.5 rounded-md border space-y-3 ${
                hasMassSaveRebate
                  ? 'bg-emerald-50/40 border-emerald-200'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-slate-900">Mass Save Rebate</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Indicate whether this install qualifies for a Mass Save rebate.
                  </p>
                </div>
                <div
                  className="inline-grid grid-cols-2 rounded-md border border-slate-300 overflow-hidden bg-white shrink-0"
                  role="group"
                  aria-label="Mass Save Rebate"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setHasMassSaveRebate(false);
                      setMassSaveRebateAmountInput('');
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      !hasMassSaveRebate
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    No
                  </button>
                  <button
                    type="button"
                    onClick={() => setHasMassSaveRebate(true)}
                    className={`px-3.5 py-1.5 text-xs font-semibold border-l border-slate-300 transition-colors cursor-pointer ${
                      hasMassSaveRebate
                        ? 'bg-emerald-700 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Yes
                  </button>
                </div>
              </div>

              {hasMassSaveRebate && (
                <div>
                  <label
                    htmlFor="drawer-mass-save-amount"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Mass Save Rebate Amount ($)
                  </label>
                  <input
                    id="drawer-mass-save-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={massSaveRebateAmountInput}
                    onChange={(e) => setMassSaveRebateAmountInput(e.target.value)}
                    placeholder="e.g., 3000"
                    className="w-full sm:max-w-xs px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  />
                </div>
              )}
            </div>

            {/* Electrical, Got Utilities & Sold By */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="drawer-electrical" className="block text-xs font-semibold text-slate-700 mb-1">
                  Electrical
                </label>
                <select
                  id="drawer-electrical"
                  value={electrical}
                  onChange={(e) => setElectrical(e.target.value as ElectricalStatus)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Select...</option>
                  {ELECTRICAL_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="drawer-utilities" className="block text-xs font-semibold text-slate-700 mb-1">
                  Got Utilities
                </label>
                <select
                  id="drawer-utilities"
                  value={gotUtilities}
                  onChange={(e) => setGotUtilities(e.target.value as UtilitiesStatus)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Select...</option>
                  {UTILITIES_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="drawer-sold-by" className="block text-xs font-semibold text-slate-700 mb-1">
                  Sold By
                </label>
                <select
                  id="drawer-sold-by"
                  value={soldBy}
                  onChange={(e) => setSoldBy(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Select salesperson...</option>
                  {SOLD_BY_OPTIONS.map((rep) => (
                    <option key={rep} value={rep}>
                      {rep}
                    </option>
                  ))}
                  {legacySoldByOption && (
                    <option value={legacySoldByOption}>{legacySoldByOption}</option>
                  )}
                </select>
              </div>
            </div>

            {/* Optional ServiceTitan Estimate Metadata */}
            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  ServiceTitan Sold Estimate Reference (Optional)
                </span>
                {isSafeHttpsUrl(serviceTitanUrl) && (
                  <a
                    href={serviceTitanUrl.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                  >
                    <span>Open in ServiceTitan</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="drawer-est-num" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Estimate #
                  </label>
                  <input
                    id="drawer-est-num"
                    type="text"
                    maxLength={VALIDATION_LIMITS.estimateNumberMax}
                    value={estimateNumber}
                    onChange={(e) => setEstimateNumber(e.target.value)}
                    placeholder="48219"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="drawer-amount" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Amount ($)
                  </label>
                  <input
                    id="drawer-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={saleAmountInput}
                    onChange={(e) => setSaleAmountInput(e.target.value)}
                    placeholder="12500"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="drawer-sold-date" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Sold Date
                  </label>
                  <input
                    id="drawer-sold-date"
                    type="date"
                    value={soldDate}
                    onChange={(e) => setSoldDate(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="drawer-st-url" className="block text-[11px] font-medium text-slate-600 mb-1">
                  ServiceTitan Estimate Link
                </label>
                <input
                  id="drawer-st-url"
                  type="url"
                  maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                  value={serviceTitanUrl}
                  onChange={(e) => setServiceTitanUrl(e.target.value)}
                  placeholder="https://go.servicetitan.com/#/Estimate/..."
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="drawer-accepted-equipment" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Accepted Equipment
                </label>
                <textarea
                  id="drawer-accepted-equipment"
                  rows={2}
                  maxLength={VALIDATION_LIMITS.acceptedEquipmentMax}
                  value={acceptedEquipment}
                  onChange={(e) => setAcceptedEquipment(e.target.value)}
                  placeholder="e.g., Carrier 59TN6 80k BTU Gas Furnace; 3-Ton Coil; Supply Plenum & Trunk Tie-In"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label htmlFor="work-notes" className="block text-xs font-semibold text-slate-700 mb-1">
              Equipment / Install Notes
            </label>
            <textarea
              id="work-notes"
              rows={3}
              maxLength={VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Equipment tonnage, crane access, gate codes, parts required..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          {/* Customer Preferred Install Timing & Needs-to-Be-Done-By Deadline */}
          <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <CalendarClock className="w-4 h-4 text-blue-700 shrink-0" />
              <span>Customer Install Timing &amp; Deadline</span>
            </div>

            <div>
              <label
                htmlFor="drawer-needed-by"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Needs to Be Done By (Optional)
              </label>
              <DeadlineDatePickerButton
                id="drawer-needed-by"
                value={neededByDate}
                onChange={setNeededByDate}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="drawer-preferred-timing"
                  className="block text-xs font-semibold text-slate-700"
                >
                  When Customer Would Like the Install
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {preferredTimingNotes.length}/{VALIDATION_LIMITS.preferredTimingNotesMax}
                </span>
              </div>
              <textarea
                id="drawer-preferred-timing"
                rows={2}
                maxLength={VALIDATION_LIMITS.preferredTimingNotesMax}
                value={preferredTimingNotes}
                onChange={(e) => setPreferredTimingNotes(e.target.value)}
                placeholder="e.g., Prefers Tuesdays or Thursdays after 8:30 AM, away May 12–16, call 24 hours ahead..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>

          {/* Required Skills */}
          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-1.5">
              Required Skills (optional — manually select any needed skills)
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {HVAC_SKILLS.map((skill) => {
                const active = requiredSkills.includes(skill);
                return (
                  <button
                    key={skill}
                    type="button"
                    onClick={() => toggleSkill(skill)}
                    className={`px-2.5 py-1.5 text-left text-xs font-medium rounded border transition-colors flex items-center justify-between cursor-pointer ${
                      active
                        ? 'bg-blue-50 border-blue-600 text-blue-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{skill}</span>
                    {active && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Action Footer */}
          <div ref={errorBottomRef} className="pt-4 border-t border-slate-200 space-y-3">
            {formError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {isEditing && editingInstallId && (
                  confirmingDelete ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          setSaving(true);
                          try {
                            await onDeleteInstall(editingInstallId);
                            onClose();
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Confirm Delete</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmingDelete(false)}
                        className="px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Keep Job
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setConfirmingDelete(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )
                )}
              {isEditing &&
                editingInstallId &&
                installStatus !== 'completed' &&
                onMarkCompleted && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await onMarkCompleted(
                          editingInstallId,
                          customerName.trim() || 'Install job'
                        );
                        onClose();
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Completed</span>
                  </button>
                )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isEditing
                    ? 'Save Changes'
                    : startDate.trim()
                      ? assignedTechIds.length > 0
                        ? 'Schedule Install'
                        : 'Schedule Under Unassigned'
                      : 'Save Sold Estimate'}
                </span>
              </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
