import React, { useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  Leaf,
  Link2,
  Loader2,
  MapPin,
  Phone,
  Plus,
  RotateCcw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  SALES_LEAD_STATUS_META,
  SALES_LEAD_TAG_OPTIONS,
  SOLD_BY_OPTIONS,
  SalesLead,
  SalesLeadEstimate,
  SalesLeadStatus,
  SalesLeadTag,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import { toDateString } from '../utils/scheduling';
import {
  extractEstimateNumberFromUrl,
  isValidHttpsUrl,
  normalizeHttpsUrl,
} from '../utils/leadParser';
import { resolveAddressText } from '../hooks/useMapsServices';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { LeadPhotosSection } from './LeadPhotosSection';
import { StreetViewTarget } from './StreetViewModal';

interface SalesLeadModalProps {
  lead: SalesLead | null; // null = creating a brand-new lead
  open: boolean;
  workspace: Workspace | null;
  onClose: () => void;
  onSave: (data: Omit<SalesLead, 'id' | 'ownerId'>, existingId?: string) => Promise<void>;
  onDelete?: (leadId: string) => Promise<void>;
  onConvertToSoldEstimate?: (
    lead: SalesLead,
    estimate?: SalesLeadEstimate
  ) => Promise<void>;
  onUnsellEstimate?: (
    lead: SalesLead,
    estimate: SalesLeadEstimate
  ) => Promise<void>;
  onOpenStreetView: (target: StreetViewTarget) => void;
}

interface EditableEstimateRow {
  id: string;
  title: string;
  amountInput: string;
  serviceTitanUrl: string;
  estimateNumber: string;
}

function makeEstimateRow(est?: Partial<SalesLeadEstimate>): EditableEstimateRow {
  return {
    id: est?.id || `est_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: est?.title || '',
    amountInput:
      typeof est?.amount === 'number' && est.amount > 0 ? String(est.amount) : '',
    serviceTitanUrl: est?.serviceTitanUrl || '',
    estimateNumber: est?.estimateNumber || '',
  };
}

function formatMoney(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  const hasCents = Math.round(amount * 100) % 100 !== 0;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

export const SalesLeadModal: React.FC<SalesLeadModalProps> = ({
  lead,
  open,
  workspace,
  onClose,
  onSave,
  onDelete,
  onConvertToSoldEstimate,
  onUnsellEstimate,
  onOpenStreetView,
}) => {
  const placesLib = useMapsLibrary('places');

  const [customerName, setCustomerName] = useState('');
  const [createdDate, setCreatedDate] = useState(() => toDateString(new Date()));
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [estimatePageUrl, setEstimatePageUrl] = useState('');
  const [status, setStatus] = useState<SalesLeadStatus>('open');
  const [salesRep, setSalesRep] = useState('');
  const [notes, setNotes] = useState('');
  const [estimates, setEstimates] = useState<EditableEstimateRow[]>([]);
  const [called, setCalled] = useState(false);
  const [texted, setTexted] = useState(false);
  const [voicemail, setVoicemail] = useState(false);
  const [emailed, setEmailed] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [leadTag, setLeadTag] = useState<SalesLeadTag>('no_estimate');
  const [leadTagManuallySet, setLeadTagManuallySet] = useState(false);
  const prevHasEstimateRef = useRef<boolean>(false);
  const [isHot, setIsHot] = useState(false);
  const [hasMassSaveRebate, setHasMassSaveRebate] = useState(false);
  const [massSaveRebateAmountInput, setMassSaveRebateAmountInput] = useState('');
  const [soldEstimateIds, setSoldEstimateIds] = useState<string[]>([]);
  const [soldBanner, setSoldBanner] = useState('');
  const loadedLeadKeyRef = useRef<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      loadedLeadKeyRef.current = null;
      return;
    }
    const nextKey = lead?.id || '__new__';
    if (loadedLeadKeyRef.current === nextKey) {
      return;
    }
    loadedLeadKeyRef.current = nextKey;

    if (lead) {
      setCustomerName(lead.customerName || '');
      setCreatedDate(lead.createdDate || toDateString(new Date()));
      setAddress(lead.address || '');
      setLat(typeof lead.lat === 'number' ? lead.lat : 0);
      setLng(typeof lead.lng === 'number' ? lead.lng : 0);
      setCustomerPhone(lead.customerPhone || '');
      setCustomerEmail(lead.customerEmail || '');
      setEstimatePageUrl(lead.podiumPageUrl || lead.estimatePageUrl || '');
      setStatus(lead.status || 'open');
      setSalesRep(lead.salesRep || '');
      setNotes(lead.notes || '');
      setEstimates(
        lead.estimates && lead.estimates.length > 0
          ? lead.estimates.map((e) => makeEstimateRow(e))
          : []
      );
      setCalled(Boolean(lead.called));
      setTexted(Boolean(lead.texted));
      setVoicemail(Boolean(lead.voicemail));
      setEmailed(Boolean(lead.emailed));
      setFollowUpDate(lead.followUpDate || '');
      const initialHasEstimates = Boolean(lead.estimates && lead.estimates.length > 0);
      prevHasEstimateRef.current = initialHasEstimates;
      setLeadTag(
        lead.leadTag !== undefined
          ? lead.leadTag
          : initialHasEstimates
            ? 'no_reply'
            : 'no_estimate'
      );
      setLeadTagManuallySet(false);
      setIsHot(Boolean(lead.isHot));
      setHasMassSaveRebate(Boolean(lead.hasMassSaveRebate));
      setMassSaveRebateAmountInput(
        lead.hasMassSaveRebate && lead.massSaveRebateAmount && lead.massSaveRebateAmount > 0
          ? String(lead.massSaveRebateAmount)
          : ''
      );
      setSoldEstimateIds(Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : []);
    } else {
      setCustomerName('');
      setCreatedDate(toDateString(new Date()));
      setAddress('');
      setLat(0);
      setLng(0);
      setCustomerPhone('');
      setCustomerEmail('');
      setEstimatePageUrl('');
      setStatus('open');
      setSalesRep('');
      setNotes('');
      setEstimates([makeEstimateRow()]);
      setCalled(false);
      setTexted(false);
      setVoicemail(false);
      setEmailed(false);
      setFollowUpDate('');
      prevHasEstimateRef.current = false;
      setLeadTag('no_estimate');
      setLeadTagManuallySet(false);
      setIsHot(false);
      setHasMassSaveRebate(false);
      setMassSaveRebateAmountInput('');
      setSoldEstimateIds([]);
    }
    setSoldBanner('');
    setConfirmDelete(false);
    setError('');
  }, [open, lead]);

  const remoteSoldIdsKey = Array.isArray(lead?.soldEstimateIds)
    ? lead.soldEstimateIds.join(',')
    : '';

  useEffect(() => {
    if (!open || !lead) return;
    setSoldEstimateIds(Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : []);
  }, [open, lead?.id, remoteSoldIdsKey]);

  const hasAnyEstimateEntry = estimates.some(
    (row) =>
      row.title.trim() !== '' ||
      row.serviceTitanUrl.trim() !== '' ||
      row.estimateNumber.trim() !== '' ||
      (row.amountInput.trim() !== '' &&
        Number(row.amountInput.replace(/[^0-9.]/g, '')) > 0)
  );

  useEffect(() => {
    if (!open || leadTagManuallySet) {
      prevHasEstimateRef.current = hasAnyEstimateEntry;
      return;
    }
    if (!lead) {
      setLeadTag(hasAnyEstimateEntry ? 'no_reply' : 'no_estimate');
      prevHasEstimateRef.current = hasAnyEstimateEntry;
      return;
    }
    if (hasAnyEstimateEntry !== prevHasEstimateRef.current) {
      if (!hasAnyEstimateEntry && (leadTag === 'no_reply' || leadTag === '')) {
        setLeadTag('no_estimate');
      } else if (hasAnyEstimateEntry && leadTag === 'no_estimate') {
        setLeadTag('no_reply');
      }
      prevHasEstimateRef.current = hasAnyEstimateEntry;
    }
  }, [open, lead, leadTagManuallySet, hasAnyEstimateEntry, leadTag]);

  if (!open) return null;

  const isEditing = Boolean(lead);
  const legacySalesRep =
    salesRep.trim() && !(SOLD_BY_OPTIONS as readonly string[]).includes(salesRep.trim())
      ? salesRep.trim()
      : '';

  const normalizedPageUrl = normalizeHttpsUrl(estimatePageUrl);

  const handleAddEstimate = () => {
    if (estimates.length >= VALIDATION_LIMITS.maxLeadEstimates) return;
    setEstimates((prev) => [...prev, makeEstimateRow()]);
  };

  const handleUpdateEstimate = (
    id: string,
    field: keyof EditableEstimateRow,
    value: string
  ) => {
    setEstimates((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, [field]: value };
        if (field === 'serviceTitanUrl' && !next.estimateNumber.trim()) {
          const found = extractEstimateNumberFromUrl(value);
          if (found) next.estimateNumber = found;
        }
        return next;
      })
    );
  };

  const handleRemoveEstimate = (id: string) => {
    setEstimates((prev) => prev.filter((row) => row.id !== id));
  };

  const buildSanitizedEstimates = (): {
    valid: boolean;
    errorMessage?: string;
    items: SalesLeadEstimate[];
  } => {
    const clean: SalesLeadEstimate[] = [];
    for (let i = 0; i < estimates.length; i += 1) {
      const row = estimates[i];
      const title = row.title.trim();
      const rawUrl = row.serviceTitanUrl.trim();
      const amountVal = row.amountInput.trim()
        ? Number(row.amountInput.replace(/[^0-9.]/g, ''))
        : 0;
      const safeAmount =
        Number.isFinite(amountVal) && amountVal >= 0
          ? Math.min(10000000, Math.round(amountVal * 100) / 100)
          : 0;

      if (!title && safeAmount === 0 && !rawUrl && !row.estimateNumber.trim()) {
        continue;
      }

      const normUrl = normalizeHttpsUrl(rawUrl);
      if (rawUrl && !normUrl) {
        return {
          valid: false,
          errorMessage: `Estimate "${title || `#${i + 1}`}" link must be a valid https:// Podium URL.`,
          items: [],
        };
      }

      const estNum =
        row.estimateNumber.trim().replace(/^#+/, '').slice(0, VALIDATION_LIMITS.estimateNumberMax) ||
        extractEstimateNumberFromUrl(normUrl);

      const estObj: SalesLeadEstimate = {
        id: row.id,
        title: (title || (estNum ? `Estimate #${estNum}` : `Estimate ${i + 1}`)).slice(
          0,
          VALIDATION_LIMITS.estimateTitleMax
        ),
        amount: safeAmount,
        serviceTitanUrl: normUrl,
      };
      if (estNum) estObj.estimateNumber = estNum;
      clean.push(estObj);
    }
    return { valid: true, items: clean };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!customerName.trim()) {
      setError('Customer name is required.');
      return;
    }

    const rawPageUrl = estimatePageUrl.trim();
    const safePageUrl = normalizeHttpsUrl(rawPageUrl);
    if (rawPageUrl && !safePageUrl) {
      setError('Estimate page link must be a valid https:// URL.');
      return;
    }

    const estResult = buildSanitizedEstimates();
    if (!estResult.valid) {
      setError(estResult.errorMessage || 'Invalid estimate details.');
      return;
    }

    setSaving(true);
    try {
      let finalAddress = address.trim();
      let finalLat = lat;
      let finalLng = lng;

      // Best-effort background address lookup if address text changed without coordinates
      if (finalAddress.length >= 6 && finalLat === 0 && finalLng === 0 && placesLib) {
        const biasCenter =
          workspace?.hasHq && (workspace.hqLat !== 0 || workspace.hqLng !== 0)
            ? { lat: workspace.hqLat, lng: workspace.hqLng }
            : undefined;
        const resolved = await resolveAddressText(placesLib, finalAddress, biasCenter);
        if (resolved) {
          finalAddress = resolved.address;
          finalLat = resolved.lat;
          finalLng = resolved.lng;
        }
      }

      const parsedMassSaveAmount =
        hasMassSaveRebate && massSaveRebateAmountInput.trim()
          ? Number(massSaveRebateAmountInput.replace(/[^0-9.]/g, ''))
          : 0;
      const safeMassSaveAmount =
        Number.isFinite(parsedMassSaveAmount) && parsedMassSaveAmount > 0
          ? Math.min(10000000, Math.round(parsedMassSaveAmount * 100) / 100)
          : 0;

      const initialHadEstimates = Boolean(lead?.estimates && lead.estimates.length > 0);
      const nextHasEstimates = estResult.items.length > 0;
      const resolvedLeadTag: SalesLeadTag = leadTagManuallySet
        ? leadTag
        : !lead
          ? nextHasEstimates
            ? 'no_reply'
            : 'no_estimate'
          : initialHadEstimates !== nextHasEstimates
            ? !nextHasEstimates && (leadTag === 'no_reply' || leadTag === '')
              ? 'no_estimate'
              : nextHasEstimates && leadTag === 'no_estimate'
                ? 'no_reply'
                : leadTag
            : leadTag;

      const savedPayload: Omit<SalesLead, 'id' | 'ownerId'> = {
        customerName: customerName.trim(),
        createdDate: createdDate.trim() || toDateString(new Date()),
        notes: notes.trim(),
        address: finalAddress,
        lat: finalLat,
        lng: finalLng,
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        estimatePageUrl: safePageUrl,
        podiumPageUrl: safePageUrl,
        estimates: estResult.items,
        status,
        salesRep: salesRep.trim(),
        called,
        texted,
        voicemail,
        emailed,
        followUpDate: followUpDate.trim(),
        leadTag: resolvedLeadTag,
        isHot,
        hasMassSaveRebate,
        massSaveRebateAmount: hasMassSaveRebate ? safeMassSaveAmount : 0,
        soldEstimateIds,
      };

      const transitioningToSold = status === 'won' && (!lead || lead.status !== 'won');

      await onSave(savedPayload, lead?.id);

      if (transitioningToSold && onConvertToSoldEstimate) {
        await onConvertToSoldEstimate({
          id: lead?.id || '',
          ownerId: lead?.ownerId || '',
          ...savedPayload,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save sales lead.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!lead || !onDelete) return;
    setDeleting(true);
    setError('');
    try {
      await onDelete(lead.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete lead.');
    } finally {
      setDeleting(false);
    }
  };

  const handleConvertEstimate = async (row: EditableEstimateRow) => {
    if (!lead || !onConvertToSoldEstimate) return;
    if (!customerName.trim()) {
      setError('Customer name is required.');
      return;
    }

    const rawPageUrl = estimatePageUrl.trim();
    const safePageUrl = normalizeHttpsUrl(rawPageUrl);
    if (rawPageUrl && !safePageUrl) {
      setError('Estimate page link must be a valid https:// URL.');
      return;
    }

    const estResult = buildSanitizedEstimates();
    if (!estResult.valid) {
      setError(estResult.errorMessage || 'Invalid estimate details.');
      return;
    }

    const amountVal = row.amountInput.trim()
      ? Number(row.amountInput.replace(/[^0-9.]/g, ''))
      : 0;
    const safeAmount =
      Number.isFinite(amountVal) && amountVal >= 0
        ? Math.min(10000000, Math.round(amountVal * 100) / 100)
        : 0;
    const estObj: SalesLeadEstimate = {
      id: row.id,
      title: row.title.trim() || 'HVAC Install',
      amount: safeAmount,
      serviceTitanUrl: normalizeHttpsUrl(row.serviceTitanUrl) || safePageUrl,
      estimateNumber:
        row.estimateNumber.trim().replace(/^#+/, '') ||
        extractEstimateNumberFromUrl(row.serviceTitanUrl),
    };

    setConvertingId(row.id);
    setError('');
    try {
      const parsedMassSaveAmount =
        hasMassSaveRebate && massSaveRebateAmountInput.trim()
          ? Number(massSaveRebateAmountInput.replace(/[^0-9.]/g, ''))
          : 0;
      const safeMassSaveAmount =
        Number.isFinite(parsedMassSaveAmount) && parsedMassSaveAmount > 0
          ? Math.min(10000000, Math.round(parsedMassSaveAmount * 100) / 100)
          : 0;

      const existingSoldIds = Array.from(
        new Set([
          ...soldEstimateIds,
          ...(Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : []),
        ])
      );
      const nextSoldIds = existingSoldIds.includes(estObj.id)
        ? existingSoldIds
        : [...existingSoldIds, estObj.id];

      const updatedPayload: Omit<SalesLead, 'id' | 'ownerId'> = {
        customerName: customerName.trim(),
        createdDate: createdDate.trim() || toDateString(new Date()),
        notes: notes.trim(),
        address: address.trim(),
        lat,
        lng,
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        estimatePageUrl: safePageUrl,
        podiumPageUrl: safePageUrl,
        estimates: estResult.items,
        status: 'won',
        salesRep: salesRep.trim(),
        called,
        texted,
        voicemail,
        emailed,
        followUpDate: followUpDate.trim(),
        leadTag,
        isHot,
        hasMassSaveRebate,
        massSaveRebateAmount: hasMassSaveRebate ? safeMassSaveAmount : 0,
        soldEstimateIds: nextSoldIds,
      };

      await onSave(updatedPayload, lead.id);
      await onConvertToSoldEstimate(
        {
          ...lead,
          ...updatedPayload,
        },
        estObj
      );

      setSoldEstimateIds(nextSoldIds);
      setStatus('won');

      const hasMoreUnsold = estResult.items.some((item) => !nextSoldIds.includes(item.id));
      if (hasMoreUnsold) {
        setSoldBanner(
          `Sold "${estObj.title}" — added to Pending Estimate Import on Install Schedule. You can sell another estimate below or click Done.`
        );
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send estimate to Install Schedule.');
    } finally {
      setConvertingId(null);
    }
  };

  const handleUnsellEstimate = async (row: EditableEstimateRow) => {
    if (!lead || !onUnsellEstimate) return;
    const rawPageUrl = estimatePageUrl.trim();
    const safePageUrl = normalizeHttpsUrl(rawPageUrl);
    const amountVal = row.amountInput.trim()
      ? Number(row.amountInput.replace(/[^0-9.]/g, ''))
      : 0;
    const safeAmount =
      Number.isFinite(amountVal) && amountVal >= 0
        ? Math.min(10000000, Math.round(amountVal * 100) / 100)
        : 0;
    const estObj: SalesLeadEstimate = {
      id: row.id,
      title: row.title.trim() || 'HVAC Install',
      amount: safeAmount,
      serviceTitanUrl: normalizeHttpsUrl(row.serviceTitanUrl) || safePageUrl,
      estimateNumber:
        row.estimateNumber.trim().replace(/^#+/, '') ||
        extractEstimateNumberFromUrl(row.serviceTitanUrl),
    };

    setConvertingId(`unsell:${row.id}`);
    setError('');
    try {
      const nextSoldIds = soldEstimateIds.filter((id) => id !== row.id);
      await onUnsellEstimate(
        {
          ...lead,
          customerName: customerName.trim() || lead.customerName,
          status,
          soldEstimateIds,
        },
        estObj
      );
      setSoldEstimateIds(nextSoldIds);
      if (nextSoldIds.length === 0 && status === 'won') {
        setStatus('open');
      }
      setSoldBanner('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unsell estimate.');
    } finally {
      setConvertingId(null);
    }
  };

  const handleMarkWholeLeadSold = async () => {
    if (!lead || !onConvertToSoldEstimate) return;
    if (!customerName.trim()) {
      setError('Customer name is required.');
      return;
    }

    const rawPageUrl = estimatePageUrl.trim();
    const safePageUrl = normalizeHttpsUrl(rawPageUrl);
    if (rawPageUrl && !safePageUrl) {
      setError('Estimate page link must be a valid https:// URL.');
      return;
    }

    const estResult = buildSanitizedEstimates();
    if (!estResult.valid) {
      setError(estResult.errorMessage || 'Invalid estimate details.');
      return;
    }

    const singleEstimate = estResult.items.length === 1 ? estResult.items[0] : undefined;
    const existingSoldIds = Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : [];
    const nextSoldIds =
      singleEstimate && !existingSoldIds.includes(singleEstimate.id)
        ? [...existingSoldIds, singleEstimate.id]
        : existingSoldIds;

    setConvertingId('__lead__');
    setError('');
    try {
      const updatedPayload: Omit<SalesLead, 'id' | 'ownerId'> = {
        customerName: customerName.trim(),
        createdDate: createdDate.trim() || toDateString(new Date()),
        notes: notes.trim(),
        address: address.trim(),
        lat,
        lng,
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        estimatePageUrl: safePageUrl,
        podiumPageUrl: safePageUrl,
        estimates: estResult.items,
        status: 'won',
        salesRep: salesRep.trim(),
        called,
        texted,
        voicemail,
        emailed,
        followUpDate: followUpDate.trim(),
        leadTag,
        isHot,
        hasMassSaveRebate,
        massSaveRebateAmount:
          hasMassSaveRebate && massSaveRebateAmountInput.trim()
            ? Math.min(
                10000000,
                Math.max(0, Math.round(Number(massSaveRebateAmountInput.replace(/[^0-9.]/g, '')) * 100) / 100) || 0
              )
            : 0,
        soldEstimateIds: nextSoldIds,
      };
      await onSave(updatedPayload, lead.id);
      await onConvertToSoldEstimate(
        {
          ...lead,
          ...updatedPayload,
        },
        singleEstimate
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark lead as Sold.');
    } finally {
      setConvertingId(null);
    }
  };

  const validEstimateAmounts = estimates
    .map((e) => Number(e.amountInput.replace(/[^0-9.]/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);
  const highestAmount = validEstimateAmounts.length > 0 ? Math.max(...validEstimateAmounts) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sales-lead-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-blue-200 rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-blue-700 shrink-0" />
              <h2
                id="sales-lead-modal-title"
                className="text-base font-bold text-blue-950 truncate"
              >
                {isEditing ? customerName || 'Lead Details' : 'New Sales Lead'}
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>{isEditing ? `Created ${createdDate}` : 'Add lead & unsold Podium estimates'}</span>
              {estimates.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {estimates.length} {estimates.length === 1 ? 'estimate' : 'estimates'}
                    {highestAmount > 0 ? ` · Top ${formatMoney(highestAmount)}` : ''}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsHot((v) => !v)}
              aria-pressed={isHot}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
                isHot
                  ? 'bg-red-600 hover:bg-red-700 text-white border-red-700'
                  : 'bg-white hover:bg-red-50 text-slate-700 hover:text-red-700 border-blue-200'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
              <span>Hot</span>
            </button>
            {isEditing && onConvertToSoldEstimate && lead?.status !== 'won' && (
              <button
                type="button"
                disabled={saving || convertingId !== null}
                onClick={() => void handleMarkWholeLeadSold()}
                title="Mark lead as Sold and add it to Sold Estimates"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
              >
                {convertingId === '__lead__' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Mark Sold</span>
              </button>
            )}
            <select
              aria-label="Lead status"
              value={status}
              onChange={(e) => setStatus(e.target.value as SalesLeadStatus)}
              className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-blue-200 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 cursor-pointer"
            >
              {(Object.keys(SALES_LEAD_STATUS_META) as SalesLeadStatus[]).map((s) => (
                <option key={s} value={s}>
                  {SALES_LEAD_STATUS_META[s].label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-blue-100/70 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {error && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {lead && (lead.source === 'Angi' || lead.angiJobNumber) ? (
              <div className="p-3 bg-orange-50 border border-orange-200 rounded-md space-y-1.5 text-xs text-orange-950">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded bg-white text-orange-900 border border-orange-200">
                    Angi
                  </span>
                  {lead.angiJobNumber ? <span className="font-mono">Job #{lead.angiJobNumber}</span> : null}
                  {lead.angiLeadType ? <span>{lead.angiLeadType}</span> : null}
                  {lead.angiUrl ? (
                    <a
                      href={lead.angiUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-orange-800 hover:underline"
                    >
                      Open in Angi
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : null}
                </div>
                {(lead.serviceDescription || lead.jobType) && (
                  <div>
                    <span className="font-semibold">Service: </span>
                    {lead.serviceDescription || lead.jobType}
                  </div>
                )}
                {lead.receivedAt ? (
                  <div>
                    <span className="font-semibold">Received: </span>
                    {new Date(lead.receivedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}
                  </div>
                ) : null}
                {(lead.comments || lead.notes) && (
                  <div>
                    <span className="font-semibold">Comments: </span>
                    {lead.comments || lead.notes}
                  </div>
                )}
              </div>
            ) : null}

            {soldBanner && (
              <div
                role="status"
                className="p-3 bg-blue-50 border border-blue-300 rounded-md flex items-center justify-between gap-3 text-xs text-blue-900"
              >
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                  <span>{soldBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Done
                </button>
              </div>
            )}

            {/* Outreach Checkboxes, Reason Dropdown & Follow-Up Date */}
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={called}
                      onChange={(e) => setCalled(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-400 text-blue-700 cursor-pointer"
                    />
                    <span>Called</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={texted}
                      onChange={(e) => setTexted(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-400 text-blue-700 cursor-pointer"
                    />
                    <span>Texted</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={voicemail}
                      onChange={(e) => setVoicemail(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-400 text-blue-700 cursor-pointer"
                    />
                    <span>Voicemail</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={emailed}
                      onChange={(e) => setEmailed(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-400 text-blue-700 cursor-pointer"
                    />
                    <span>Emailed</span>
                  </label>
                </div>

                <select
                  aria-label="Lead reason or stage"
                  value={leadTag}
                  onChange={(e) => {
                    setLeadTag(e.target.value as SalesLeadTag);
                    setLeadTagManuallySet(true);
                  }}
                  className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Stage / Reason...</option>
                  {SALES_LEAD_TAG_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {status === 'follow_up' && (
                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label
                    htmlFor="lead-modal-followup-date"
                    className="inline-flex items-center gap-1.5 font-semibold text-amber-900"
                  >
                    <Calendar className="w-3.5 h-3.5 text-amber-700" />
                    <span>Follow-Up Date</span>
                  </label>
                  <input
                    id="lead-modal-followup-date"
                    type="date"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-amber-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>
              )}
            </div>

            {/* Contact Information Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-5">
                <label
                  htmlFor="lead-modal-name"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Person&apos;s Name
                </label>
                <input
                  id="lead-modal-name"
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.nameMax}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Customer full name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="lead-modal-phone"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Phone Number
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="lead-modal-phone"
                    type="tel"
                    maxLength={VALIDATION_LIMITS.phoneMax}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="(508) 555-0199"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {customerPhone.trim() && (
                    <a
                      href={`tel:${customerPhone.replace(/[^\d+]/g, '')}`}
                      title={`Call ${customerPhone}`}
                      className="p-2 text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md shrink-0 transition-colors"
                    >
                      <Phone className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="lead-modal-email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Email
                </label>
                <input
                  id="lead-modal-email"
                  type="email"
                  maxLength={VALIDATION_LIMITS.emailMax}
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="lead-modal-date"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Created On
                </label>
                <input
                  id="lead-modal-date"
                  type="date"
                  required
                  value={createdDate}
                  onChange={(e) => setCreatedDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Address + Street View */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="lead-modal-address"
                  className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5 text-slate-500" />
                  <span>Address</span>
                </label>
                {address.trim() && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenStreetView({
                        label: customerName.trim() || 'Sales Lead',
                        address: address.trim(),
                        lat: lat || undefined,
                        lng: lng || undefined,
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
                id="lead-modal-address"
                value={address}
                hasCoordinates={lat !== 0 || lng !== 0}
                placeholder="Street address, town, MA..."
                onChangeText={(nextText) => {
                  setAddress(nextText);
                  setLat(0);
                  setLng(0);
                }}
                onSelect={(resolved) => {
                  setAddress(resolved.address);
                  setLat(resolved.lat);
                  setLng(resolved.lng);
                }}
                onClear={() => {
                  setAddress('');
                  setLat(0);
                  setLng(0);
                }}
              />
            </div>

            {/* Estimate Page Link & Sales Rep */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-8">
                <label
                  htmlFor="lead-modal-estimate-page-url"
                  className="text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>Estimate Page Link (Podium)</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="lead-modal-estimate-page-url"
                    type="url"
                    maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                    value={estimatePageUrl}
                    onChange={(e) => setEstimatePageUrl(e.target.value)}
                    placeholder="https://app.podium.com/..."
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {normalizedPageUrl && (
                    <a
                      href={normalizedPageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>Open Page</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="lead-modal-rep"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Sales Rep (Optional)
                </label>
                <select
                  id="lead-modal-rep"
                  value={salesRep}
                  onChange={(e) => setSalesRep(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Unassigned</option>
                  {SOLD_BY_OPTIONS.map((rep) => (
                    <option key={rep} value={rep}>
                      {rep}
                    </option>
                  ))}
                  {legacySalesRep && <option value={legacySalesRep}>{legacySalesRep}</option>}
                </select>
              </div>
            </div>

            {/* All Estimates Section */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-bold text-blue-950">
                    All Estimates ({estimates.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleAddEstimate}
                  disabled={estimates.length >= VALIDATION_LIMITS.maxLeadEstimates}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Estimate</span>
                </button>
              </div>

              {estimates.length === 0 ? (
                <div className="p-5 bg-slate-50 border border-dashed border-slate-300 rounded-md text-center space-y-2">
                  <p className="text-xs text-slate-600">
                    No estimates listed for this lead yet.
                  </p>
                  <button
                    type="button"
                    onClick={handleAddEstimate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add First Estimate</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md overflow-hidden">
                  {estimates.map((est, index) => {
                    const estUrl = normalizeHttpsUrl(est.serviceTitanUrl);
                    const amountNum = Number(est.amountInput.replace(/[^0-9.]/g, ''));
                    const hasValidAmount = Number.isFinite(amountNum) && amountNum > 0;

                    return (
                      <div key={est.id} className="p-3.5 bg-slate-50/50 space-y-2.5">
                        {/* Quick Clickable Summary Bar when Estimate has Title or Link */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[11px] font-mono font-semibold text-slate-500 shrink-0">
                              #{index + 1}
                            </span>
                            {estUrl ? (
                              <a
                                href={estUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:text-blue-900 hover:underline truncate"
                                title={`Open "${est.title || 'Estimate'}" in Podium`}
                              >
                                <span className="truncate">
                                  {est.title.trim() || 'Open Estimate in Podium'}
                                </span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-xs font-semibold text-slate-800 truncate">
                                {est.title.trim() || `Estimate Option ${index + 1}`}
                              </span>
                            )}
                            {hasValidAmount && (
                              <span className="text-xs font-mono tabular-nums font-bold text-slate-900 shrink-0">
                                · {formatMoney(amountNum)}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {estUrl && (
                              <a
                                href={estUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded whitespace-nowrap transition-colors"
                              >
                                <span>Podium</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {soldEstimateIds.includes(est.id) ? (
                              <div className="inline-flex items-center gap-1">
                                <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-blue-800 bg-blue-100 border border-blue-300 rounded whitespace-nowrap">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Sold</span>
                                </span>
                                {isEditing && onUnsellEstimate && (
                                  <button
                                    type="button"
                                    disabled={convertingId !== null}
                                    onClick={() => void handleUnsellEstimate(est)}
                                    title="Unsell this estimate (removes it from Pending Estimate Import if not imported yet)"
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {convertingId === `unsell:${est.id}` ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <RotateCcw className="w-3 h-3" />
                                    )}
                                    <span>Unsell</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              isEditing &&
                              onConvertToSoldEstimate && (
                                <button
                                  type="button"
                                  disabled={convertingId !== null}
                                  onClick={() => void handleConvertEstimate(est)}
                                  title="Sell this estimate, mark lead Sold, and add it to Pending Estimate Import on Install Schedule"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-600 hover:text-white border border-blue-300 hover:border-blue-700 rounded whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  {convertingId === est.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3 h-3" />
                                  )}
                                  <span>Sell Estimate</span>
                                </button>
                              )
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveEstimate(est.id)}
                              title="Remove estimate"
                              aria-label="Remove estimate"
                              className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Editable Fields for Estimate Title, Amount, and Podium Link */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <div className="sm:col-span-5">
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Estimate Title
                            </label>
                            <input
                              type="text"
                              maxLength={VALIDATION_LIMITS.estimateTitleMax}
                              value={est.title}
                              onChange={(e) =>
                                handleUpdateEstimate(est.id, 'title', e.target.value)
                              }
                              placeholder="e.g. Option 1 — Carrier 96% Furnace + AC"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                            />
                          </div>

                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Amount ($)
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={est.amountInput}
                              onChange={(e) =>
                                handleUpdateEstimate(est.id, 'amountInput', e.target.value)
                              }
                              placeholder="12500"
                              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                            />
                          </div>

                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Podium Estimate Link
                            </label>
                            <input
                              type="url"
                              maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                              value={est.serviceTitanUrl}
                              onChange={(e) =>
                                handleUpdateEstimate(est.id, 'serviceTitanUrl', e.target.value)
                              }
                              placeholder="https://app.podium.com/..."
                              className={`w-full px-2.5 py-1.5 text-xs font-mono bg-white border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 ${
                                est.serviceTitanUrl.trim() &&
                                !isValidHttpsUrl(normalizeHttpsUrl(est.serviceTitanUrl))
                                  ? 'border-red-300'
                                  : 'border-slate-300'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Mass Save Rebate / Discount Section */}
            <div
              className={`p-3.5 rounded-md border space-y-2.5 ${
                hasMassSaveRebate
                  ? 'bg-blue-50/50 border-blue-200'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Leaf className="w-4 h-4 text-blue-700 shrink-0" />
                  <div>
                    <span className="text-xs font-bold text-slate-900">
                      Mass Save Discount / Rebate
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Automatically adds this lead to the Mass Save page regardless of status.
                    </p>
                  </div>
                </div>
                <div
                  className="inline-grid grid-cols-2 rounded-md border border-slate-300 overflow-hidden bg-white shrink-0"
                  role="group"
                  aria-label="Mass Save Discount"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setHasMassSaveRebate(false);
                      setMassSaveRebateAmountInput('');
                    }}
                    className={`px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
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
                    className={`px-3 py-1 text-xs font-semibold border-l border-slate-300 transition-colors cursor-pointer ${
                      hasMassSaveRebate
                        ? 'bg-blue-700 text-white'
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
                    htmlFor="lead-modal-mass-save-amount"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Mass Save Discount Amount ($)
                  </label>
                  <input
                    id="lead-modal-mass-save-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={massSaveRebateAmountInput}
                    onChange={(e) => setMassSaveRebateAmountInput(e.target.value)}
                    placeholder="e.g., 3000"
                    className="w-full sm:max-w-xs px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
              )}
            </div>

            {/* Notes */}
            <div className="pt-3 border-t border-slate-200">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="lead-modal-notes"
                  className="text-xs font-semibold text-slate-700"
                >
                  Notes
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {notes.length}/{VALIDATION_LIMITS.leadNotesMax}
                </span>
              </div>
              <textarea
                id="lead-modal-notes"
                rows={3}
                maxLength={VALIDATION_LIMITS.leadNotesMax}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Follow-up notes, customer questions, preferred timing, competing quotes..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Lead Photos Upload & Gallery */}
            <LeadPhotosSection
              entityType="lead"
              entityId={lead?.id}
              reportedPhotoCount={lead?.photoCount}
              title="Lead & Site Photos"
            />
          </div>

          {/* Modal Footer */}
          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div>
              {isEditing && onDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-red-700">Delete this lead?</span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDelete()}
                      className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer disabled:opacity-50"
                    >
                      {deleting ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Lead</span>
                  </button>
                )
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isEditing ? 'Save Changes' : 'Save Lead'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
