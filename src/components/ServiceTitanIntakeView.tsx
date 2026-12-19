import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Clipboard,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  MapPin,
  Package,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  ELECTRICAL_OPTIONS,
  ElectricalStatus,
  HVAC_SKILLS,
  HvacSkill,
  InstallJob,
  SOLD_BY_OPTIONS,
  ServiceTitanEstimateDraft,
  UTILITIES_OPTIONS,
  UrgencyLevel,
  UtilitiesStatus,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import { formatDurationDays, hasEstimateDeposit } from '../utils/scheduling';
import { tryParseStructuredEstimateText } from '../utils/estimateParser';
import { resolveAddressText } from '../hooks/useMapsServices';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { DeadlineDatePickerButton } from './DeadlineDatePickerButton';

interface ServiceTitanIntakeViewProps {
  workspace: Workspace | null;
  installJobs: InstallJob[];
  initialTargetJobId?: string;
  getIdToken: () => Promise<string>;
  onQueueInstallJob: (data: Omit<InstallJob, 'id' | 'ownerId'>) => Promise<void>;
  onUpdateExistingInstallJob?: (
    jobId: string,
    data: Omit<InstallJob, 'id' | 'ownerId'>
  ) => Promise<void>;
  onGoToInstallBoard: () => void;
  onGoToSoldEstimates?: () => void;
  onEditInstall?: (job: InstallJob) => void;
}

const MAX_FILE_BYTES = 6 * 1024 * 1024; // 6 MB

const GEMINI_QUICK_PROMPT = `Extract these fields from this ServiceTitan sold estimate, one per line (leave blank if not listed):
Customer Name:
Phone:
Street Address:
Sale Amount ($):
Accepted Equipment:
Sold By:
Estimate #:
Sold Date:
Deposit Date:
Deposit Amount ($):
Financed:
Mass Save Rebate:
Mass Save Rebate Amount ($):
Preferred Install Timing:
Needs to Be Done By:
Notes:`;

function isSafeHttpsUrl(value: string | undefined): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

function extractEstimateNumberFromUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  const match =
    trimmed.match(/\/Estimate\/(\d{3,15})/i) ||
    trimmed.match(/\/estimates?\/(\d{3,15})/i) ||
    trimmed.match(/[?&]estimateId=(\d{3,15})/i);
  return match ? match[1] : '';
}

interface AttachedBinaryFile {
  name: string;
  sizeBytes: number;
  base64: string;
  mimeType: string;
  previewDataUrl?: string;
  fromClipboard?: boolean;
}

export const ServiceTitanIntakeView: React.FC<ServiceTitanIntakeViewProps> = ({
  workspace,
  installJobs,
  initialTargetJobId,
  getIdToken,
  onQueueInstallJob,
  onUpdateExistingInstallJob,
  onGoToInstallBoard,
  onGoToSoldEstimates,
  onEditInstall,
}) => {
  const placesLib = useMapsLibrary('places');

  // Universal Capture Inputs
  const [rawText, setRawText] = useState('');
  const [serviceTitanUrlInput, setServiceTitanUrlInput] = useState('');
  const [attachedFile, setAttachedFile] = useState<AttachedBinaryFile | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [pasteFlash, setPasteFlash] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rawTextRef = useRef<HTMLTextAreaElement>(null);
  const reviewErrorBottomRef = useRef<HTMLDivElement>(null);

  // Target existing Sold Estimate to update (e.g., marked Sold in Sales CRM)
  const [targetJobId, setTargetJobId] = useState<string>(initialTargetJobId || '');
  const [autoMatchedTarget, setAutoMatchedTarget] = useState(false);

  // Active Quick Review Card state
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewSource, setReviewSource] = useState<ServiceTitanEstimateDraft['source'] | null>(null);
  const [parsedLocally, setParsedLocally] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState<{
    label: string;
    hasDeposit: boolean;
    updatedExisting?: boolean;
  } | null>(null);
  const [verifyingAddress, setVerifyingAddress] = useState(false);
  const [addressAutoVerified, setAddressAutoVerified] = useState(false);

  // Review Form fields
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [placeId, setPlaceId] = useState('');
  const [coordsCachedAt, setCoordsCachedAt] = useState('');
  const [saleAmountInput, setSaleAmountInput] = useState('');
  const [acceptedEquipment, setAcceptedEquipment] = useState('');
  const [soldBy, setSoldBy] = useState('');
  const [estimateNumber, setEstimateNumber] = useState('');
  const [soldDate, setSoldDate] = useState('');
  const [serviceTitanUrl, setServiceTitanUrl] = useState('');
  const [jobType, setJobType] = useState('');
  const [requiredSkills, setRequiredSkills] = useState<string[]>([]);
  const [durationDaysInput, setDurationDaysInput] = useState('');
  const [crewSize, setCrewSize] = useState(2);
  const [urgency, setUrgency] = useState<UrgencyLevel>('standard');
  const [depositDate, setDepositDate] = useState('');
  const [depositAmountInput, setDepositAmountInput] = useState('');
  const [isFinanced, setIsFinanced] = useState(false);
  const [hasMassSaveRebate, setHasMassSaveRebate] = useState(false);
  const [massSaveRebateAmountInput, setMassSaveRebateAmountInput] = useState('');
  const [electrical, setElectrical] = useState<ElectricalStatus>('');
  const [gotUtilities, setGotUtilities] = useState<UtilitiesStatus>('');
  const [preferredTimingNotes, setPreferredTimingNotes] = useState('');
  const [neededByDate, setNeededByDate] = useState('');
  const [notes, setNotes] = useState('');
  const [savingQueue, setSavingQueue] = useState(false);
  const [reviewError, setReviewError] = useState('');

  const draftStorageKey = `dispatchflow_intake_draft_v1_${workspace?.id || 'default'}`;

  // When launched directly from a "Pending Estimate Import" row on Sold Estimates, pre-target that job
  useEffect(() => {
    if (!initialTargetJobId) return;
    const job = installJobs.find((j) => j.id === initialTargetJobId);
    setTargetJobId(initialTargetJobId);
    setAutoMatchedTarget(false);
    setReviewOpen(false);
    setQueuedNotice(null);
    setParseError('');
    setRawText('');
    setAttachedFile(null);
    setServiceTitanUrlInput(job?.serviceTitanUrl || '');
    window.setTimeout(() => {
      rawTextRef.current?.focus();
    }, 60);
  }, [initialTargetJobId]);

  // Restore any unsaved Quick Review draft if the user navigated away before clicking Save
  useEffect(() => {
    if (initialTargetJobId) return;
    try {
      const raw = window.sessionStorage.getItem(draftStorageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as Record<string, unknown>;
      if (!saved || typeof saved !== 'object' || !saved.reviewOpen) return;
      setReviewOpen(true);
      setReviewSource(
        saved.reviewSource === 'screenshot' || saved.reviewSource === 'file'
          ? saved.reviewSource
          : 'paste'
      );
      setParsedLocally(Boolean(saved.parsedLocally));
      setCustomerName(String(saved.customerName || ''));
      setCustomerPhone(String(saved.customerPhone || ''));
      setAddress(String(saved.address || ''));
      setLat(Number(saved.lat || 0));
      setLng(Number(saved.lng || 0));
      setSaleAmountInput(String(saved.saleAmountInput || ''));
      setAcceptedEquipment(String(saved.acceptedEquipment || ''));
      setSoldBy(String(saved.soldBy || ''));
      setEstimateNumber(String(saved.estimateNumber || ''));
      setSoldDate(String(saved.soldDate || ''));
      setServiceTitanUrl(String(saved.serviceTitanUrl || ''));
      setJobType(String(saved.jobType || ''));
      setRequiredSkills(
        Array.isArray(saved.requiredSkills) ? saved.requiredSkills.map(String) : []
      );
      setDurationDaysInput(String(saved.durationDaysInput || ''));
      setCrewSize(Number(saved.crewSize || 2));
      setUrgency(
        saved.urgency === 'emergency' ||
          saved.urgency === 'urgent' ||
          saved.urgency === 'high'
          ? saved.urgency
          : 'standard'
      );
      setDepositDate(String(saved.depositDate || ''));
      setDepositAmountInput(String(saved.depositAmountInput || ''));
      setIsFinanced(Boolean(saved.isFinanced));
      setHasMassSaveRebate(Boolean(saved.hasMassSaveRebate));
      setMassSaveRebateAmountInput(String(saved.massSaveRebateAmountInput || ''));
      setElectrical(
        saved.electrical === 'Yes' ||
          saved.electrical === 'No' ||
          saved.electrical === 'NA' ||
          saved.electrical === '?'
          ? saved.electrical
          : ''
      );
      setGotUtilities(
        saved.gotUtilities === 'Yes' ||
          saved.gotUtilities === 'No' ||
          saved.gotUtilities === 'NA'
          ? saved.gotUtilities
          : ''
      );
      setPreferredTimingNotes(String(saved.preferredTimingNotes || ''));
      setNeededByDate(String(saved.neededByDate || ''));
      setNotes(String(saved.notes || ''));
      setTargetJobId(typeof saved.targetJobId === 'string' ? saved.targetJobId : '');
      setAutoMatchedTarget(Boolean(saved.autoMatchedTarget));
      setRestoredFromDraft(true);
    } catch {
      // Ignore corrupt sessionStorage entries
    }
  }, [draftStorageKey]);

  // Mirror active Quick Review draft to sessionStorage so tab switches never wipe unsaved imports
  useEffect(() => {
    try {
      if (!reviewOpen) {
        window.sessionStorage.removeItem(draftStorageKey);
        return;
      }
      window.sessionStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          reviewOpen: true,
          reviewSource,
          parsedLocally,
          customerName,
          customerPhone,
          address,
          lat,
          lng,
          saleAmountInput,
          acceptedEquipment,
          soldBy,
          estimateNumber,
          soldDate,
          serviceTitanUrl,
          jobType,
          requiredSkills,
          durationDaysInput,
          crewSize,
          urgency,
          depositDate,
          depositAmountInput,
          isFinanced,
          hasMassSaveRebate,
          massSaveRebateAmountInput,
          electrical,
          gotUtilities,
          preferredTimingNotes,
          neededByDate,
          notes,
          targetJobId,
          autoMatchedTarget,
        })
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [
    draftStorageKey,
    reviewOpen,
    reviewSource,
    parsedLocally,
    customerName,
    customerPhone,
    address,
    lat,
    lng,
    saleAmountInput,
    acceptedEquipment,
    soldBy,
    estimateNumber,
    soldDate,
    serviceTitanUrl,
    jobType,
    requiredSkills,
    durationDaysInput,
    crewSize,
    urgency,
    depositDate,
    depositAmountInput,
    isFinanced,
    hasMassSaveRebate,
    massSaveRebateAmountInput,
    electrical,
    gotUtilities,
    preferredTimingNotes,
    neededByDate,
    notes,
    targetJobId,
    autoMatchedTarget,
  ]);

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

  const detectedLinkEstimateNum = useMemo(
    () => extractEstimateNumberFromUrl(serviceTitanUrlInput),
    [serviceTitanUrlInput]
  );

  // Pending CRM sold leads waiting for estimate import details, plus other active sold estimates
  const pendingSoldJobs = useMemo(
    () =>
      installJobs
        .filter(
          (j) =>
            j.status !== 'cancelled' &&
            j.status !== 'completed' &&
            (j.jobType === 'Pending Estimate Import' ||
              (!j.acceptedEquipment?.trim() && (!j.saleAmount || j.saleAmount === 0)))
        )
        .sort((a, b) => (b.soldDate || '').localeCompare(a.soldDate || '')),
    [installJobs]
  );

  const otherActiveSoldJobs = useMemo(() => {
    const pendingIds = new Set(pendingSoldJobs.map((j) => j.id));
    return installJobs
      .filter(
        (j) => j.status !== 'cancelled' && j.status !== 'completed' && !pendingIds.has(j.id)
      )
      .sort((a, b) => a.customerName.localeCompare(b.customerName));
  }, [installJobs, pendingSoldJobs]);

  const activeTargetJob = useMemo(
    () => (targetJobId ? installJobs.find((j) => j.id === targetJobId) || null : null),
    [installJobs, targetJobId]
  );

  const formatTargetJobLabel = useCallback((job: InstallJob, includeSoldDate = false): string => {
    const details: string[] = [];
    if (job.acceptedEquipment?.trim()) {
      const shortEquip =
        job.acceptedEquipment.trim().length > 42
          ? `${job.acceptedEquipment.trim().slice(0, 42)}…`
          : job.acceptedEquipment.trim();
      details.push(shortEquip);
    }
    if (job.estimateNumber?.trim()) {
      details.push(`#${job.estimateNumber.trim()}`);
    }
    if (job.saleAmount && job.saleAmount > 0) {
      details.push(`$${job.saleAmount.toLocaleString('en-US')}`);
    }
    if (details.length === 0 && includeSoldDate && job.soldDate) {
      details.push(`Sold ${job.soldDate}`);
    }
    return details.length > 0 ? `${job.customerName} — ${details.join(' · ')}` : job.customerName;
  }, []);

  const findAutoMatchingSoldJob = useCallback(
    (draft: ServiceTitanEstimateDraft): InstallJob | null => {
      if (!onUpdateExistingInstallJob) return null;
      const normalizeName = (s: string) =>
        s
          .toLowerCase()
          .replace(/\b(residence|home|house|mr\.?|mrs\.?|ms\.?)\b/g, '')
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

      const draftName = normalizeName(draft.customerName || '');
      const draftAddr = (draft.address || '').trim().toLowerCase();
      const draftEst = (draft.estimateNumber || '').trim().toLowerCase();
      const draftEquip = (draft.acceptedEquipment || '').trim().toLowerCase();
      const draftAmount = Number(draft.saleAmount || 0);

      // 1. Exact estimate number match always wins (disambiguates multiple estimates for same customer)
      if (draftEst) {
        const estMatch = pendingSoldJobs.find(
          (j) => (j.estimateNumber || '').trim().toLowerCase() === draftEst
        );
        if (estMatch) return estMatch;
      }

      const pickUniqueOrDisambiguate = (candidates: InstallJob[]): InstallJob | null => {
        if (candidates.length === 0) return null;
        if (candidates.length === 1) return candidates[0];

        // Multiple pending estimates for the same customer — try matching by amount or title
        if (draftAmount > 0) {
          const byAmount = candidates.filter(
            (j) => typeof j.saleAmount === 'number' && j.saleAmount > 0 && Math.abs(j.saleAmount - draftAmount) < 1
          );
          if (byAmount.length === 1) return byAmount[0];
        }
        if (draftEquip.length >= 4) {
          const byEquip = candidates.filter((j) => {
            const jEquip = (j.acceptedEquipment || '').trim().toLowerCase();
            return jEquip.length >= 4 && (draftEquip.includes(jEquip) || jEquip.includes(draftEquip));
          });
          if (byEquip.length === 1) return byEquip[0];
        }
        // Ambiguous: multiple pending estimates for the same person — let user pick explicitly
        return null;
      };

      // 2. Match pending CRM Sold Estimates by customer name (only if unambiguous)
      if (draftName.length >= 3) {
        const exactPending = pendingSoldJobs.filter(
          (j) => normalizeName(j.customerName) === draftName
        );
        if (exactPending.length > 0) {
          return pickUniqueOrDisambiguate(exactPending);
        }

        const fuzzyPending = pendingSoldJobs.filter((j) => {
          const jName = normalizeName(j.customerName);
          return (
            jName.length >= 4 &&
            draftName.length >= 4 &&
            (jName.includes(draftName) || draftName.includes(jName))
          );
        });
        if (fuzzyPending.length > 0) {
          return pickUniqueOrDisambiguate(fuzzyPending);
        }
      }

      if (draftAddr.length >= 8) {
        const streetPrefix = draftAddr.split(',')[0].trim();
        if (streetPrefix.length >= 5) {
          const addrPending = pendingSoldJobs.filter((j) =>
            j.address.trim().toLowerCase().startsWith(streetPrefix)
          );
          if (addrPending.length > 0) {
            return pickUniqueOrDisambiguate(addrPending);
          }
        }
      }

      return null;
    },
    [onUpdateExistingInstallJob, pendingSoldJobs]
  );

  // Duplicate Estimate # check against existing Firestore installJobs (excluding current target)
  const duplicateInstallJob = useMemo(() => {
    const cleaned = estimateNumber.trim().toLowerCase();
    if (!cleaned) return null;
    return (
      installJobs.find(
        (j) =>
          j.id !== targetJobId &&
          j.status !== 'cancelled' &&
          (j.estimateNumber || '').trim().toLowerCase() === cleaned
      ) || null
    );
  }, [estimateNumber, installJobs, targetJobId]);

  const triggerPasteFlash = useCallback(() => {
    setPasteFlash(true);
    window.setTimeout(() => setPasteFlash(false), 200);
  }, []);

  // Automatically verify extracted street address via Places API (New) Place.searchByText
  const autoVerifyAddress = useCallback(
    async (rawAddress: string) => {
      const cleaned = rawAddress.trim();
      if (!cleaned || !placesLib) {
        setAddressAutoVerified(false);
        setVerifyingAddress(false);
        return;
      }

      setVerifyingAddress(true);
      setAddressAutoVerified(false);
      try {
        const biasCenter =
          workspace?.hasHq && (workspace.hqLat !== 0 || workspace.hqLng !== 0)
            ? { lat: workspace.hqLat, lng: workspace.hqLng }
            : undefined;
        const resolved = await resolveAddressText(placesLib, cleaned, biasCenter);
        if (resolved) {
          setAddress(resolved.address);
          setLat(resolved.lat);
          setLng(resolved.lng);
          setPlaceId(resolved.placeId || '');
          setCoordsCachedAt(resolved.cachedAt || new Date().toISOString());
          setAddressAutoVerified(true);
        }
      } finally {
        setVerifyingAddress(false);
      }
    },
    [placesLib, workspace]
  );

  const loadDraftIntoReview = useCallback(
    (draft: ServiceTitanEstimateDraft) => {
      // Determine if we are filling in an existing Sold Estimate (manually chosen or auto-matched)
      let matchedJob: InstallJob | null = activeTargetJob;
      let wasAutoMatched = false;
      if (!matchedJob) {
        matchedJob = findAutoMatchingSoldJob(draft);
        if (matchedJob) {
          setTargetJobId(matchedJob.id);
          wasAutoMatched = true;
        }
      }
      setAutoMatchedTarget(wasAutoMatched);

      const resolvedCustomerName = draft.customerName || matchedJob?.customerName || '';
      const resolvedPhone = draft.customerPhone || matchedJob?.customerPhone || '';
      const draftAddressClean = (draft.address || '').trim();
      const matchedAddressUsable =
        matchedJob &&
        matchedJob.address.trim() &&
        matchedJob.address.trim().toLowerCase() !== 'cape cod, ma';
      const resolvedAddress =
        draftAddressClean || (matchedAddressUsable && matchedJob ? matchedJob.address.trim() : '');
      const keepMatchedCoords =
        !draftAddressClean &&
        Boolean(matchedJob) &&
        ((matchedJob?.lat || 0) !== 0 || (matchedJob?.lng || 0) !== 0);

      const mergedNotes = (() => {
        const draftNotes = (draft.notes || '').trim();
        const existingNotes = (matchedJob?.notes || '').trim();
        if (draftNotes && existingNotes && !draftNotes.includes(existingNotes)) {
          return `${draftNotes}\n${existingNotes}`.slice(0, VALIDATION_LIMITS.notesMax);
        }
        return draftNotes || existingNotes;
      })();

      setReviewSource(draft.source);
      setCustomerName(resolvedCustomerName);
      setCustomerPhone(resolvedPhone);
      setAddress(resolvedAddress);
      setLat(keepMatchedCoords && matchedJob ? matchedJob.lat : 0);
      setLng(keepMatchedCoords && matchedJob ? matchedJob.lng : 0);
      setAddressAutoVerified(false);
      setEstimateNumber(draft.estimateNumber || matchedJob?.estimateNumber || '');
      setSaleAmountInput(
        draft.saleAmount > 0
          ? String(draft.saleAmount)
          : matchedJob?.saleAmount && matchedJob.saleAmount > 0
            ? String(matchedJob.saleAmount)
            : ''
      );
      setAcceptedEquipment(draft.acceptedEquipment || matchedJob?.acceptedEquipment || '');
      setSoldBy(draft.soldBy || matchedJob?.soldBy || '');
      setSoldDate(draft.soldDate || matchedJob?.soldDate || '');
      setServiceTitanUrl(draft.serviceTitanUrl || matchedJob?.serviceTitanUrl || '');
      const existingJobType =
        matchedJob?.jobType && matchedJob.jobType !== 'Pending Estimate Import'
          ? matchedJob.jobType
          : '';
      setJobType(existingJobType);
      setRequiredSkills(matchedJob?.requiredSkills || []);
      setDurationDaysInput(
        matchedJob && matchedJob.durationDays > 0
          ? formatDurationDays(matchedJob.durationDays)
          : ''
      );
      setCrewSize(2);
      setUrgency(draft.suggestedUrgency || 'standard');
      setDepositDate(draft.depositDate || matchedJob?.depositDate || '');
      setDepositAmountInput(
        draft.depositAmount && draft.depositAmount > 0
          ? String(draft.depositAmount)
          : matchedJob?.depositAmount && matchedJob.depositAmount > 0
            ? String(matchedJob.depositAmount)
            : ''
      );
      setIsFinanced(Boolean(draft.isFinanced || matchedJob?.isFinanced));
      const draftHasRebate = Boolean(
        draft.hasMassSaveRebate ||
          (draft.massSaveRebateAmount && draft.massSaveRebateAmount > 0) ||
          matchedJob?.hasMassSaveRebate
      );
      setHasMassSaveRebate(draftHasRebate);
      setMassSaveRebateAmountInput(
        draftHasRebate && draft.massSaveRebateAmount && draft.massSaveRebateAmount > 0
          ? String(draft.massSaveRebateAmount)
          : draftHasRebate && matchedJob?.massSaveRebateAmount && matchedJob.massSaveRebateAmount > 0
            ? String(matchedJob.massSaveRebateAmount)
            : ''
      );
      setElectrical(draft.electrical || matchedJob?.electrical || '');
      setGotUtilities(draft.gotUtilities || matchedJob?.gotUtilities || '');
      setPreferredTimingNotes(draft.preferredTimingNotes || matchedJob?.preferredTimingNotes || '');
      setNeededByDate(draft.neededByDate || matchedJob?.neededByDate || '');
      setNotes(mergedNotes);
      setReviewError('');
      setRestoredFromDraft(false);
      setQueuedNotice(null);
      setReviewOpen(true);

      if (!keepMatchedCoords && resolvedAddress.length >= 5) {
        void autoVerifyAddress(resolvedAddress);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeTargetJob, autoVerifyAddress, findAutoMatchingSoldJob]
  );

  const resetReviewCard = () => {
    setReviewOpen(false);
    setReviewSource(null);
    setParsedLocally(false);
    setRestoredFromDraft(false);
    setReviewError('');
    setVerifyingAddress(false);
    setAddressAutoVerified(false);
    setAutoMatchedTarget(false);
    try {
      window.sessionStorage.removeItem(draftStorageKey);
    } catch {
      // Ignore storage errors
    }
  };

  const runExtraction = useCallback(
    async (opts: {
      text: string;
      url: string;
      file: AttachedBinaryFile | null;
      source: ServiceTitanEstimateDraft['source'];
    }) => {
      setParseError('');
      setQueuedNotice(null);

      const trimmedText = opts.text.trim();
      const trimmedUrl = opts.url.trim();

      if (trimmedUrl && !isSafeHttpsUrl(trimmedUrl)) {
        setParseError('ServiceTitan link must be a valid https:// URL.');
        return;
      }

      if (!trimmedText && !opts.file && trimmedUrl) {
        const urlEst = extractEstimateNumberFromUrl(trimmedUrl);
        setParsedLocally(true);
        loadDraftIntoReview({
          id: `link_${Date.now()}`,
          source: 'paste',
          receivedAt: new Date().toISOString(),
          customerName: '',
          customerPhone: '',
          address: '',
          estimateTitle: '',
          estimateNumber: urlEst,
          soldBy: '',
          soldDate: new Date().toISOString().slice(0, 10),
          saleAmount: 0,
          acceptedEquipment: '',
          serviceTitanUrl: trimmedUrl,
          suggestedJobType: '',
          suggestedSkills: [],
          suggestedDurationDays: 0,
          suggestedCrewSize: 2,
          suggestedUrgency: 'standard',
          notes: '',
        });
        return;
      }

      if (!trimmedText && !opts.file) {
        setParseError(
          'Paste a summary from Gemini, paste directly from ServiceTitan (text or screenshot), or drop an Estimate PDF.'
        );
        return;
      }

      // Fast path: if text-only paste uses labeled fields (like Gemini's reply to our prompt),
      // parse it locally in 0ms with zero API call and zero 503 risk.
      if (!opts.file && trimmedText) {
        const localDraft = tryParseStructuredEstimateText(trimmedText, trimmedUrl);
        if (localDraft) {
          setParsedLocally(true);
          loadDraftIntoReview(localDraft);
          return;
        }
      }

      setParsedLocally(false);
      setParsing(true);
      try {
        const token = await getIdToken();
        const res = await fetch('/api/servicetitan/parse', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            source: opts.source,
            rawText: trimmedText,
            serviceTitanUrl: trimmedUrl,
            fileBase64: opts.file ? opts.file.base64 : undefined,
            fileMimeType: opts.file ? opts.file.mimeType : undefined,
          }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          draft?: ServiceTitanEstimateDraft;
          error?: string | { message?: string };
        };
        if (!res.ok || !payload.draft) {
          const rawErr =
            typeof payload.error === 'string'
              ? payload.error
              : payload.error?.message || 'Could not extract details from this estimate.';
          throw new Error(rawErr);
        }

        loadDraftIntoReview(payload.draft);
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : 'Failed to extract estimate details.';
        const isHighDemand = /\b503\b|UNAVAILABLE|high demand|overloaded/i.test(rawMessage);
        setParseError(
          isHighDemand
            ? 'AI image/PDF extraction is temporarily busy due to high demand. Paste text from ServiceTitan or Gemini for instant local parsing (no AI needed), or click Fill Out Manually.'
            : rawMessage
        );
      } finally {
        setParsing(false);
      }
    },
    [getIdToken, loadDraftIntoReview]
  );

  const openBlankManualReview = useCallback(() => {
    const trimmedUrl = serviceTitanUrlInput.trim();
    const safeUrl = isSafeHttpsUrl(trimmedUrl) ? trimmedUrl : '';
    setParseError('');
    setParsedLocally(true);
    loadDraftIntoReview({
      id: `manual_${Date.now()}`,
      source: 'paste',
      receivedAt: new Date().toISOString(),
      customerName: '',
      customerPhone: '',
      address: '',
      estimateTitle: '',
      estimateNumber: extractEstimateNumberFromUrl(safeUrl),
      soldBy: '',
      soldDate: new Date().toISOString().slice(0, 10),
      saleAmount: 0,
      acceptedEquipment: '',
      serviceTitanUrl: safeUrl,
      suggestedJobType: '',
      suggestedSkills: [],
      suggestedDurationDays: 0,
      suggestedCrewSize: 2,
      suggestedUrgency: 'standard',
      notes: rawText.trim().slice(0, 1000),
    });
  }, [loadDraftIntoReview, rawText, serviceTitanUrlInput]);

  const processBinaryFile = useCallback(
    (file: File | null, opts?: { fromClipboard?: boolean; autoExtract?: boolean }) => {
      setParseError('');
      if (!file) return;

      if (file.size > MAX_FILE_BYTES) {
        setParseError('File is too large. Please use a PDF or screenshot under 6 MB.');
        return;
      }

      const lower = file.name.toLowerCase();
      const allowedMimes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
      const isSupported =
        allowedMimes.includes(file.type) ||
        lower.endsWith('.pdf') ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp');

      if (!isSupported) {
        setParseError('Supported files: ServiceTitan Estimate PDF or PNG/JPG/WEBP screenshots.');
        return;
      }

      let mimeType = file.type;
      if (!mimeType) {
        if (lower.endsWith('.pdf')) mimeType = 'application/pdf';
        else if (lower.endsWith('.png')) mimeType = 'image/png';
        else if (lower.endsWith('.webp')) mimeType = 'image/webp';
        else mimeType = 'image/jpeg';
      }

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        const isImage = mimeType.startsWith('image/');
        const nextFile: AttachedBinaryFile = {
          name: file.name || (opts?.fromClipboard ? 'pasted-screenshot.png' : 'estimate-upload'),
          sizeBytes: file.size,
          base64,
          mimeType,
          previewDataUrl: isImage ? dataUrl : undefined,
          fromClipboard: opts?.fromClipboard,
        };
        setAttachedFile(nextFile);

        if (opts?.autoExtract) {
          void runExtraction({
            text: rawText,
            url: serviceTitanUrlInput,
            file: nextFile,
            source: opts.fromClipboard ? 'screenshot' : 'file',
          });
        }
      };
      reader.readAsDataURL(file);
    },
    [rawText, runExtraction, serviceTitanUrlInput]
  );

  // Global Ctrl+V capture for screenshots anywhere on Intake, or text when not typing inside a form field
  useEffect(() => {
    const handleGlobalPaste = (event: ClipboardEvent) => {
      if (parsing) return;
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;

      // 1. Check for pasted image screenshot (Win+Shift+S / Cmd+Shift+4 -> Ctrl+V)
      const items = Array.from(clipboardData.items || []);
      const imageItem = items.find((item) => item.type.startsWith('image/'));
      if (imageItem) {
        const imageFile = imageItem.getAsFile();
        if (imageFile) {
          event.preventDefault();
          triggerPasteFlash();
          processBinaryFile(imageFile, { fromClipboard: true, autoExtract: true });
          return;
        }
      }

      // 2. For text paste, ignore if user is focused inside an input/textarea/select
      const activeEl = document.activeElement;
      const tagName = activeEl?.tagName?.toLowerCase();
      if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
        return;
      }

      const pastedText = clipboardData.getData('text/plain')?.trim() || '';
      if (!pastedText) return;

      event.preventDefault();
      triggerPasteFlash();

      // If it's strictly a single HTTPS URL, slot it into the ServiceTitan Link input
      if (!pastedText.includes('\n') && isSafeHttpsUrl(pastedText)) {
        setServiceTitanUrlInput(pastedText);
        return;
      }

      setRawText(pastedText);
      if (pastedText.length >= 25 || pastedText.includes('\n')) {
        void runExtraction({
          text: pastedText,
          url: serviceTitanUrlInput,
          file: attachedFile,
          source: 'paste',
        });
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [attachedFile, parsing, processBinaryFile, runExtraction, serviceTitanUrlInput, triggerPasteFlash]);

  const handleParseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const source: ServiceTitanEstimateDraft['source'] = attachedFile
      ? attachedFile.fromClipboard
        ? 'screenshot'
        : 'file'
      : 'paste';
    await runExtraction({
      text: rawText,
      url: serviceTitanUrlInput,
      file: attachedFile,
      source,
    });
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(GEMINI_QUICK_PROMPT);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      // Clipboard blocked in some embedded contexts
    }
  };

  const toggleSkill = (skill: HvacSkill) => {
    setRequiredSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  const reportReviewError = (msg: string) => {
    setReviewError(msg);
    window.setTimeout(() => {
      reviewErrorBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 30);
  };

  const handleQueueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError('');

    if (!customerName.trim()) {
      reportReviewError('Customer name is required.');
      return;
    }
    if (!address.trim()) {
      reportReviewError('Street address is required before saving.');
      return;
    }
    const cleanUrl = serviceTitanUrl.trim();
    if (cleanUrl && !isSafeHttpsUrl(cleanUrl)) {
      reportReviewError('ServiceTitan link must start with https://');
      return;
    }

    let safeDurationDays = 0;
    if (durationDaysInput.trim()) {
      const rawDaysNum = Number(durationDaysInput);
      if (!Number.isFinite(rawDaysNum) || rawDaysNum <= 0 || rawDaysNum > 14) {
        reportReviewError(
          'Install days must be left blank or a number between 0.05 and 14 (up to 2 decimal places).'
        );
        return;
      }
      safeDurationDays = Math.max(
        VALIDATION_LIMITS.minDurationDays,
        Math.min(VALIDATION_LIMITS.maxDurationDays, Math.round(rawDaysNum * 100) / 100)
      );
    }

    const parsedAmount = saleAmountInput.trim() ? Number(saleAmountInput.replace(/[^0-9.]/g, '')) : 0;
    const safeAmount =
      Number.isFinite(parsedAmount) && parsedAmount >= 0
        ? Math.min(10000000, Math.round(parsedAmount * 100) / 100)
        : 0;

    setSavingQueue(true);
    try {
      // Attempt one automatic Google Places lookup if coordinates are not yet verified.
      let finalAddress = address.trim();
      let finalLat = lat;
      let finalLng = lng;
      let finalPlaceId = placeId.trim();
      let finalCoordsCachedAt = coordsCachedAt.trim();
      if (finalLat === 0 && finalLng === 0 && placesLib) {
        const biasCenter =
          workspace?.hasHq && (workspace.hqLat !== 0 || workspace.hqLng !== 0)
            ? { lat: workspace.hqLat, lng: workspace.hqLng }
            : undefined;
        const resolved = await resolveAddressText(placesLib, finalAddress, biasCenter);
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

      if (finalLat === 0 && finalLng === 0) {
        reportReviewError(
          'Address must be verified before saving. Select a matching Massachusetts address from the Google Places dropdown above.'
        );
        setSavingQueue(false);
        return;
      }

      const jobPayload: Omit<InstallJob, 'id' | 'ownerId'> = {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        address: finalAddress,
        lat: finalLat,
        lng: finalLng,
        ...(finalPlaceId ? { placeId: finalPlaceId } : {}),
        ...(finalCoordsCachedAt ? { coordsCachedAt: finalCoordsCachedAt } : {}),
        jobType:
          jobType.trim() === 'Pending Estimate Import' ? '' : jobType.trim(),
        requiredSkills,
        crewSize,
        durationDays: safeDurationDays,
        urgency,
        status: activeTargetJob ? activeTargetJob.status : 'unscheduled',
        startDate: activeTargetJob ? activeTargetJob.startDate : '',
        startTime: activeTargetJob?.startTime || '',
        assignedTechIds: activeTargetJob ? activeTargetJob.assignedTechIds : [],
        notes: notes.trim(),
        estimateNumber: estimateNumber.trim().replace(/^#+/, ''),
        soldBy: soldBy.trim(),
        soldDate: soldDate.trim(),
        saleAmount: safeAmount,
        acceptedEquipment: acceptedEquipment.trim(),
        serviceTitanUrl: cleanUrl,
        depositDate: depositDate.trim(),
        depositAmount: parsedDepositAmount,
        isFinanced,
        hasMassSaveRebate,
        massSaveRebateAmount: hasMassSaveRebate ? parsedMassSaveRebateAmount : 0,
        electrical,
        gotUtilities,
        preferredTimingNotes: preferredTimingNotes.trim(),
        neededByDate: neededByDate.trim(),
      };

      const updatingExisting = Boolean(activeTargetJob && onUpdateExistingInstallJob);
      if (updatingExisting && activeTargetJob && onUpdateExistingInstallJob) {
        await onUpdateExistingInstallJob(activeTargetJob.id, jobPayload);
      } else {
        await onQueueInstallJob(jobPayload);
      }

      const label = estimateNumber.trim()
        ? `${customerName.trim()} (Est #${estimateNumber.trim()})`
        : customerName.trim();
      setQueuedNotice({
        label,
        hasDeposit: qualifiesAsDeposited,
        updatedExisting: updatingExisting,
      });
      setReviewOpen(false);
      setReviewSource(null);
      setRestoredFromDraft(false);
      setTargetJobId('');
      setAutoMatchedTarget(false);
      setRawText('');
      setServiceTitanUrlInput('');
      setAttachedFile(null);
      try {
        window.sessionStorage.removeItem(draftStorageKey);
      } catch {
        // Ignore storage errors
      }
    } catch (err) {
      reportReviewError(err instanceof Error ? err.message : 'Unable to save install job to database.');
    } finally {
      setSavingQueue(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Confirmation Banner After Saving */}
      {queuedNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-900">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              <strong>{queuedNotice.label}</strong>{' '}
              {queuedNotice.updatedExisting ? 'updated on ' : 'saved to '}
              {queuedNotice.hasDeposit
                ? 'Install Schedule (With Deposits) & below the Dispatch Board.'
                : 'Install Schedule (No Deposit). Add a deposit or check Financed when ready to dispatch.'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onGoToInstallBoard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100/60 rounded-md cursor-pointer"
            >
              <span>Open Dispatch</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onGoToSoldEstimates || onGoToInstallBoard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
            >
              <span>Open Install Schedule</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ================= QUICK REVIEW CARD (Active Draft) ================= */}
      {reviewOpen && (
        <form
          onSubmit={handleQueueSubmit}
          className={`bg-white border-2 rounded-lg overflow-hidden ${
            urgency === 'emergency' ? 'border-red-500' : 'border-blue-600/80'
          }`}
        >
          <div
            className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${
              urgency === 'emergency'
                ? 'bg-red-50 border-red-300'
                : 'bg-blue-50/70 border-blue-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {urgency === 'emergency' ? (
                <AlertTriangle className="w-4 h-4 text-red-600" />
              ) : (
                <Sparkles className="w-4 h-4 text-blue-700" />
              )}
              <h2
                className={`text-sm font-bold ${
                  urgency === 'emergency' ? 'text-red-950' : 'text-slate-900'
                }`}
              >
                Quick Review — Confirm Sold Estimate
              </h2>
              {urgency === 'emergency' && (
                <span className="text-xs font-bold text-red-700 uppercase tracking-wide">
                  · Emergency
                </span>
              )}
              {reviewSource && (
                <span className="text-[11px] font-mono text-blue-800">
                  ·{' '}
                  {parsedLocally
                    ? 'Instant Parse'
                    : reviewSource === 'screenshot'
                      ? 'Screenshot'
                      : reviewSource === 'file'
                        ? 'File Drop'
                        : 'Pasted Text'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={resetReviewCard}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span>Close Review</span>
            </button>
          </div>

          <div className="p-5 space-y-5">
            {restoredFromDraft && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-md flex items-start gap-2 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Restored your unsaved estimate draft from earlier. Click the Save button at the bottom to store it in your database.
                </span>
              </div>
            )}

            {reviewError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{reviewError}</span>
              </div>
            )}

            {onUpdateExistingInstallJob &&
              (pendingSoldJobs.length > 0 || otherActiveSoldJobs.length > 0) && (
                <div
                  className={`p-3 rounded-md border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
                    activeTargetJob
                      ? 'bg-blue-50/80 border-blue-300 text-blue-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    {activeTargetJob ? (
                      <span>
                        <strong>
                          {autoMatchedTarget ? 'Matched existing Sold Estimate:' : 'Updating existing Sold Estimate:'}
                        </strong>{' '}
                        <strong>{formatTargetJobLabel(activeTargetJob, true)}</strong> — saving will fill in this
                        record instead of creating a duplicate.
                      </span>
                    ) : (
                      <span>
                        <strong>Save Destination:</strong> Creating a new Sold Estimate (or choose one of
                        the pending/existing estimates on the right to fill in).
                      </span>
                    )}
                  </div>
                  <select
                    aria-label="Target Sold Estimate to update"
                    value={targetJobId}
                    onChange={(e) => {
                      setTargetJobId(e.target.value);
                      setAutoMatchedTarget(false);
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 max-w-sm shrink-0 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="">Create as new Sold Estimate</option>
                    {pendingSoldJobs.length > 0 && (
                      <optgroup label="Waiting on Estimate Import (from Sales CRM)">
                        {pendingSoldJobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            Update: {formatTargetJobLabel(j, true)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherActiveSoldJobs.length > 0 && (
                      <optgroup label="Other Active Sold Estimates">
                        {otherActiveSoldJobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            Update: {formatTargetJobLabel(j, false)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              )}

            {duplicateInstallJob && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-md flex items-start gap-2 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Estimate <strong className="font-mono">#{estimateNumber}</strong> is already on your board for{' '}
                  <strong>{duplicateInstallJob.customerName}</strong> (status:{' '}
                  {duplicateInstallJob.status.replace('_', ' ')}). Confirm before adding a duplicate.
                </span>
              </div>
            )}

            {/* 5 Core Fields First: Customer, Amount, Salesperson, Verified Address, Accepted Equipment */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5">
                <label htmlFor="review-customer" className="block text-xs font-semibold text-slate-700 mb-1">
                  Customer Name
                </label>
                <input
                  id="review-customer"
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.nameMax}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Customer or account name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="md:col-span-3">
                <label htmlFor="review-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                  Sale Amount ($)
                </label>
                <input
                  id="review-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={saleAmountInput}
                  onChange={(e) => setSaleAmountInput(e.target.value)}
                  placeholder="14250"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="md:col-span-4">
                <label htmlFor="review-sold-by" className="block text-xs font-semibold text-slate-700 mb-1">
                  Sold By
                </label>
                <select
                  id="review-sold-by"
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

            {/* Auto-Verified Street Address */}
            <div
              className={`p-3.5 rounded-md border ${
                verifyingAddress
                  ? 'bg-slate-50 border-slate-300'
                  : lat === 0 && lng === 0
                    ? 'bg-amber-50/70 border-amber-300'
                    : 'bg-emerald-50/50 border-emerald-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="review-address"
                  className="text-xs font-bold text-slate-900 flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5 text-slate-600" />
                  <span>Street Address</span>
                </label>
                {verifyingAddress ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Verifying street address with Google Places...
                  </span>
                ) : lat !== 0 || lng !== 0 ? (
                  <span className="text-[11px] font-semibold text-emerald-700">
                    {addressAutoVerified
                      ? 'Verified via Google Places'
                      : 'Verified coordinates ready'}
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-red-700">
                    Required — select a verified address from Google Places before saving
                  </span>
                )}
              </div>
              <AddressAutocompleteInput
                id="review-address"
                value={address}
                hasCoordinates={lat !== 0 || lng !== 0}
                placeholder="Start typing or pick the customer's verified street address..."
                onChangeText={(nextText) => {
                  setAddress(nextText);
                  setLat(0);
                  setLng(0);
                  setPlaceId('');
                  setCoordsCachedAt('');
                  setAddressAutoVerified(false);
                }}
                onSelect={(resolved) => {
                  setAddress(resolved.address);
                  setLat(resolved.lat);
                  setLng(resolved.lng);
                  setPlaceId(resolved.placeId || '');
                  setCoordsCachedAt(resolved.cachedAt || new Date().toISOString());
                  setAddressAutoVerified(false);
                }}
                onClear={() => {
                  setAddress('');
                  setLat(0);
                  setLng(0);
                  setPlaceId('');
                  setCoordsCachedAt('');
                  setAddressAutoVerified(false);
                }}
              />
            </div>

            {/* Prominent Accepted Equipment Field */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="review-equipment"
                  className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                >
                  <Package className="w-3.5 h-3.5 text-slate-500" />
                  <span>Accepted Equipment</span>
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {acceptedEquipment.length}/{VALIDATION_LIMITS.acceptedEquipmentMax}
                </span>
              </div>
              <textarea
                id="review-equipment"
                rows={2}
                maxLength={VALIDATION_LIMITS.acceptedEquipmentMax}
                value={acceptedEquipment}
                onChange={(e) => setAcceptedEquipment(e.target.value)}
                placeholder="e.g., Carrier 59TN6 80k BTU 96% 2-Stage Gas Furnace; 3-Ton Evaporator Coil; New Supply Plenum & Main Trunk Tie-In"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Secondary Reference Details */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label htmlFor="review-est-num" className="block text-xs font-semibold text-slate-700 mb-1">
                  Estimate #
                </label>
                <input
                  id="review-est-num"
                  type="text"
                  maxLength={VALIDATION_LIMITS.estimateNumberMax}
                  value={estimateNumber}
                  onChange={(e) => setEstimateNumber(e.target.value)}
                  placeholder="48219"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="review-sold-date" className="block text-xs font-semibold text-slate-700 mb-1">
                  Sold Date
                </label>
                <input
                  id="review-sold-date"
                  type="date"
                  value={soldDate}
                  onChange={(e) => setSoldDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="review-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact Phone (Optional)
                </label>
                <input
                  id="review-phone"
                  type="tel"
                  maxLength={VALIDATION_LIMITS.phoneMax}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="(555) 234-5678"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="review-st-url" className="block text-xs font-semibold text-slate-700 mb-1">
                  ServiceTitan Link (Optional)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="review-st-url"
                    type="url"
                    maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                    value={serviceTitanUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setServiceTitanUrl(val);
                      if (!estimateNumber.trim()) {
                        const found = extractEstimateNumberFromUrl(val);
                        if (found) setEstimateNumber(found);
                      }
                    }}
                    placeholder="https://go.servicetitan.com/..."
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {isSafeHttpsUrl(serviceTitanUrl) && (
                    <a
                      href={serviceTitanUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open in ServiceTitan"
                      className="p-2 text-blue-700 hover:bg-blue-50 border border-slate-300 rounded-md shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Install Scope, Skills & Sizing */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200">
              <div>
                <label htmlFor="review-urgency" className="block text-xs font-semibold text-slate-700 mb-1">
                  Urgency
                </label>
                <select
                  id="review-urgency"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as UrgencyLevel)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="emergency">Emergency</option>
                  <option value="urgent">Urgent (48h)</option>
                  <option value="high">High Priority</option>
                  <option value="standard">Standard</option>
                </select>
              </div>
              <div>
                <label htmlFor="review-days" className="block text-xs font-semibold text-slate-700 mb-1">
                  Install Days
                </label>
                <input
                  id="review-days"
                  type="text"
                  inputMode="decimal"
                  value={durationDaysInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '' || /^\d{0,2}(\.\d{0,2})?$/.test(val)) {
                      setDurationDaysInput(val);
                    }
                  }}
                  placeholder="Blank or e.g. 1.5"
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="review-crew" className="block text-xs font-semibold text-slate-700 mb-1">
                  Techs
                </label>
                <input
                  id="review-crew"
                  type="number"
                  min={VALIDATION_LIMITS.minCrewSize}
                  max={VALIDATION_LIMITS.maxCrewSize}
                  value={crewSize}
                  onChange={(e) =>
                    setCrewSize(Math.max(1, Math.min(8, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                />
              </div>
            </div>

            {/* Deposit, Financing, Electrical & Got Utilities */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-slate-200 items-end">
              <div className="md:col-span-3">
                <label htmlFor="review-deposit-date" className="block text-xs font-semibold text-slate-700 mb-1">
                  Deposit Date
                </label>
                <input
                  id="review-deposit-date"
                  type="date"
                  value={depositDate}
                  onChange={(e) => setDepositDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="md:col-span-3">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor="review-deposit-amount"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Deposit ($)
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
                  id="review-deposit-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={depositAmountInput}
                  onChange={(e) => setDepositAmountInput(e.target.value)}
                  placeholder="Blank if none"
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="md:col-span-2">
                <label className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-300 rounded-md text-xs font-semibold text-slate-800 cursor-pointer hover:bg-slate-100">
                  <input
                    type="checkbox"
                    checked={isFinanced}
                    onChange={(e) => setIsFinanced(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span>Financed</span>
                </label>
              </div>
              <div className="md:col-span-2">
                <label htmlFor="review-electrical" className="block text-xs font-semibold text-slate-700 mb-1">
                  Electrical
                </label>
                <select
                  id="review-electrical"
                  value={electrical}
                  onChange={(e) => setElectrical(e.target.value as ElectricalStatus)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Select...</option>
                  {ELECTRICAL_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label htmlFor="review-utilities" className="block text-xs font-semibold text-slate-700 mb-1">
                  Got Utilities
                </label>
                <select
                  id="review-utilities"
                  value={gotUtilities}
                  onChange={(e) => setGotUtilities(e.target.value as UtilitiesStatus)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Select...</option>
                  {UTILITIES_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Mass Save Rebate */}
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
                    Select Yes if this estimate includes a Mass Save rebate.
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
                    htmlFor="review-mass-save-amount"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Mass Save Rebate Amount ($)
                  </label>
                  <input
                    id="review-mass-save-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={massSaveRebateAmountInput}
                    onChange={(e) => setMassSaveRebateAmountInput(e.target.value)}
                    placeholder="e.g., 3000"
                    className="w-full sm:max-w-xs px-2.5 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  />
                </div>
              )}
            </div>

            <div>
              <label htmlFor="review-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                Dispatch Notes (Optional)
              </label>
              <textarea
                id="review-notes"
                rows={2}
                maxLength={VALIDATION_LIMITS.notesMax}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Site access notes, removals, permits, or crew instructions..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Customer Preferred Install Timing & Needs-to-Be-Done-By Deadline */}
            <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <CalendarClock className="w-4 h-4 text-blue-700 shrink-0" />
                <span>Customer Install Timing &amp; Deadline</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                <div className="md:col-span-5">
                  <label
                    htmlFor="review-needed-by"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Needs to Be Done By (Optional)
                  </label>
                  <DeadlineDatePickerButton
                    id="review-needed-by"
                    value={neededByDate}
                    onChange={setNeededByDate}
                  />
                </div>

                <div className="md:col-span-7">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="review-preferred-timing"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      When Customer Would Like the Install
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {preferredTimingNotes.length}/{VALIDATION_LIMITS.preferredTimingNotesMax}
                    </span>
                  </div>
                  <textarea
                    id="review-preferred-timing"
                    rows={2}
                    maxLength={VALIDATION_LIMITS.preferredTimingNotesMax}
                    value={preferredTimingNotes}
                    onChange={(e) => setPreferredTimingNotes(e.target.value)}
                    placeholder="e.g., Prefers Tuesdays or Thursdays after 8:30 AM, away May 12–16, call 24 hours ahead..."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Required Skills (optional — manually select any needed skills)
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {HVAC_SKILLS.map((skill) => {
                  const active = requiredSkills.includes(skill);
                  return (
                    <button
                      key={skill}
                      type="button"
                      onClick={() => toggleSkill(skill)}
                      className={`px-3 py-2 text-left text-xs font-medium rounded border transition-colors flex items-center justify-between cursor-pointer ${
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

            <div ref={reviewErrorBottomRef} className="pt-3 border-t border-slate-200 space-y-3">
              {reviewError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{reviewError}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span
                  className={`text-xs font-medium ${
                    qualifiesAsDeposited ? 'text-emerald-700' : 'text-amber-800'
                  }`}
                >
                  {qualifiesAsDeposited
                    ? 'Has deposit / financed — will appear on Sold Estimates AND below the Dispatch Board.'
                    : 'No deposit entered — will appear in Sold Estimates (No Deposit) until deposit or financing is added.'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetReviewCard}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingQueue || verifyingAddress}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    {savingQueue ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {activeTargetJob && onUpdateExistingInstallJob
                        ? qualifiesAsDeposited
                          ? 'Update Sold Estimate & Ready Queue'
                          : 'Update Sold Estimate'
                        : qualifiesAsDeposited
                          ? 'Save to Ready Queue & Sold Estimates'
                          : 'Save to Sold Estimates (No Deposit)'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* ================= SINGLE UNIVERSAL CAPTURE PANEL ================= */}
      <form
        onSubmit={handleParseSubmit}
        className={`bg-white border rounded-lg overflow-hidden transition-colors duration-150 ${
          pasteFlash ? 'border-blue-600 ring-2 ring-blue-600/20' : 'border-blue-200/80'
        }`}
      >
        <div className="px-5 py-3.5 bg-blue-50/80 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clipboard className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-blue-950">
              Paste or Drop Sold Estimate
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openBlankManualReview}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md whitespace-nowrap cursor-pointer"
            >
              <span>Enter Manually (No AI)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              {copiedPrompt ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                  <span className="text-emerald-700">Prompt Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copy Prompt for Gemini</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {parseError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-700">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={parsing}
                  className="px-2.5 py-1.5 text-xs font-semibold text-red-900 bg-white border border-red-300 hover:bg-red-100/60 rounded-md cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={openBlankManualReview}
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
                >
                  Fill Out Manually
                </button>
              </div>
            </div>
          )}

          {/* Concise Workflow Strip (Flat, no nested cards) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 text-xs text-slate-600">
            <span>
              <strong>Fastest (Zero Wait):</strong> Click <strong>Copy Prompt for Gemini</strong> and paste Gemini&apos;s labeled reply here for instant parsing. You can also paste raw ServiceTitan text, press <span className="font-mono text-slate-800">Ctrl+V</span> with a screenshot, or drop an Estimate PDF.
            </span>
          </div>

          {/* Optional Existing Sold Estimate Selector (for leads marked Sold from Sales CRM) */}
          {onUpdateExistingInstallJob &&
            (pendingSoldJobs.length > 0 || otherActiveSoldJobs.length > 0) && (
              <div className="p-3 rounded-md bg-blue-50/70 border border-blue-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <label
                    htmlFor="st-target-sold-estimate"
                    className="block text-xs font-semibold text-blue-950"
                  >
                    Fill in an Existing Sold Estimate (Optional)
                  </label>
                  <p className="text-[11px] text-blue-900/75">
                    {pendingSoldJobs.length > 0
                      ? `${pendingSoldJobs.length} sold ${pendingSoldJobs.length === 1 ? 'lead' : 'leads'} from Sales CRM waiting for approved estimate details. Leave on Auto-match or pick one below.`
                      : 'Leave on Auto-match to create a new Sold Estimate, or pick an existing one to update.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    id="st-target-sold-estimate"
                    value={targetJobId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setTargetJobId(nextId);
                      setAutoMatchedTarget(false);
                      const chosen = installJobs.find((j) => j.id === nextId);
                      if (chosen?.serviceTitanUrl && !serviceTitanUrlInput.trim()) {
                        setServiceTitanUrlInput(chosen.serviceTitanUrl);
                      }
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium bg-white border border-blue-200 rounded-md text-slate-800 max-w-xs focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="">Auto-match by customer name or create new</option>
                    {pendingSoldJobs.length > 0 && (
                      <optgroup label="Waiting on Estimate Import (from Sales CRM)">
                        {pendingSoldJobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            {formatTargetJobLabel(j, true)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherActiveSoldJobs.length > 0 && (
                      <optgroup label="Other Active Sold Estimates">
                        {otherActiveSoldJobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            {formatTargetJobLabel(j, false)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {activeTargetJob?.serviceTitanUrl &&
                    isSafeHttpsUrl(activeTargetJob.serviceTitanUrl) && (
                      <a
                        href={activeTargetJob.serviceTitanUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open ${activeTargetJob.customerName} in ServiceTitan`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-md whitespace-nowrap transition-colors"
                      >
                        <span>ServiceTitan</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                </div>
              </div>
            )}

          {/* Universal Paste Box */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="st-universal-text"
                className="text-xs font-semibold text-slate-700"
              >
                Pasted Notes from Gemini or Copied ServiceTitan Estimate Text
              </label>
              <span className="text-[11px] text-slate-500">
                Extracts Name · Street Address · Amount ($) · Accepted Equipment · Salesperson
              </span>
            </div>
            <textarea
              ref={rawTextRef}
              id="st-universal-text"
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              onPaste={(e) => {
                // If user pastes an image while focused inside the textarea, capture it cleanly
                const items = Array.from(e.clipboardData?.items || []);
                const imageItem = items.find((item) => item.type.startsWith('image/'));
                if (imageItem) {
                  const file = imageItem.getAsFile();
                  if (file) {
                    e.preventDefault();
                    triggerPasteFlash();
                    processBinaryFile(file, { fromClipboard: true, autoExtract: true });
                  }
                }
              }}
              placeholder={`Paste Gemini's labeled reply for instant parsing (zero AI wait), for example:\n\nCustomer Name: Henderson Residence\nStreet Address: 412 Main St, Hyannis, MA 02601\nSale Amount ($): $14,250.00\nAccepted Equipment: Carrier 59TN6 80k BTU 96% Gas Furnace, 3-Ton Evaporator Coil, New Supply Plenum\nSold By: Jason\nEstimate #: 48219`}
              className="w-full px-3 py-2.5 text-xs font-mono leading-relaxed border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          {/* Screenshot Paste / Estimate PDF Drop Zone */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                processBinaryFile(e.target.files?.[0] || null, { autoExtract: false });
                e.target.value = '';
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                processBinaryFile(e.dataTransfer.files?.[0] || null, { autoExtract: true });
              }}
              className={`border border-dashed rounded-md px-4 py-3.5 transition-colors ${
                dragActive
                  ? 'border-blue-600 bg-blue-50/50'
                  : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
              }`}
            >
              {attachedFile ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {attachedFile.previewDataUrl ? (
                      <img
                        src={attachedFile.previewDataUrl}
                        alt="Pasted estimate screenshot preview"
                        className="w-12 h-12 object-cover rounded border border-slate-200 shrink-0 bg-white"
                      />
                    ) : (
                      <FileText className="w-5 h-5 text-blue-700 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {attachedFile.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {(attachedFile.sizeBytes / 1024).toFixed(0)} KB ·{' '}
                        {attachedFile.fromClipboard ? 'Pasted from clipboard' : 'Attached file'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachedFile(null)}
                    className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-slate-600">
                    <div className="flex items-center gap-1 text-slate-400 shrink-0">
                      <ImageIcon className="w-4 h-4" />
                      <Upload className="w-4 h-4" />
                    </div>
                    <span>
                      Press <strong className="font-mono text-slate-800">Ctrl+V</strong> to paste a ServiceTitan screenshot, or drag &amp; drop an Estimate PDF
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-semibold text-blue-700 hover:text-blue-800 underline cursor-pointer"
                    >
                      Browse PDF / Image
                    </button>
                    <span className="text-[11px] text-slate-400">Max 6 MB</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Optional ServiceTitan Link */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="st-link-input"
                className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
              >
                <Link2 className="w-3.5 h-3.5 text-slate-400" />
                <span>ServiceTitan Estimate Link (Optional — saves a 1-click shortcut on the job)</span>
              </label>
              {detectedLinkEstimateNum && (
                <span className="text-[11px] font-mono text-blue-700 font-semibold">
                  Detected Est #{detectedLinkEstimateNum}
                </span>
              )}
            </div>
            <input
              id="st-link-input"
              type="url"
              maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
              value={serviceTitanUrlInput}
              onChange={(e) => setServiceTitanUrlInput(e.target.value)}
              placeholder="https://go.servicetitan.com/#/Estimate/48219"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          {/* Submit Actions */}
          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setRawText('');
                setServiceTitanUrlInput('');
                setAttachedFile(null);
                setParseError('');
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Clear
            </button>
            <button
              type="submit"
              disabled={parsing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {parsing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Extracting Estimate Details...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {!rawText.trim() && !attachedFile && serviceTitanUrlInput.trim()
                      ? 'Open Review Card from Link'
                      : 'Extract & Review Estimate'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
