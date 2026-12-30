import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Compass,
  ExternalLink,
  Link2,
  Loader2,
  Mail,
  Phone,
  Trash2,
  X,
} from 'lucide-react';
import {
  PLUMBING_LEAD_STATUS_META,
  PlumbingLead,
  PlumbingLeadStatus,
  VALIDATION_LIMITS,
} from '../types/hvac';
import { toDateString } from '../utils/scheduling';
import { normalizeHttpsUrl } from '../utils/leadParser';
import { podiumContactUrl, podiumConversationUrl, resolvePodiumUrl } from '../utils/podium';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { StreetViewTarget } from './StreetViewModal';
import { CopyNameButton } from './CopyNameButton';

interface PlumbingLeadModalProps {
  open: boolean;
  lead: PlumbingLead | null; // null = create new manually
  getIdToken: () => Promise<string>;
  focusPodiumLink?: boolean;
  onClose: () => void;
  onSave: (data: Omit<PlumbingLead, 'id' | 'ownerId'>, existingId?: string) => Promise<void>;
  onDelete?: (leadId: string) => Promise<void>;
  onOpenStreetView?: (target: StreetViewTarget) => void;
}

interface PlumbingAutofillDraft {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  serviceTitanUrl: string;
  podiumUrl: string;
  jobSummary: string;
  notes: string;
  createdDate: string;
  neededByDate: string;
  isUrgent: boolean;
  podiumContactUid: string;
  podiumConversationUid: string;
}

interface PlumbingAutofillResponse {
  draft?: PlumbingAutofillDraft;
  filledFields?: string[];
  missingFields?: string[];
  summary?: string;
  error?: string;
}

const STATUS_OPTIONS: PlumbingLeadStatus[] = ['open', 'scheduled', 'completed'];

const FIELD_LABELS: Record<string, string> = {
  customerName: 'Customer name',
  customerPhone: 'Telephone number',
  customerEmail: 'Email address',
  address: 'Service address',
  serviceTitanUrl: 'Podium page link',
  jobSummary: 'Job summary',
  notes: 'Notes',
  createdDate: 'Date added',
  neededByDate: 'Need job by',
  isUrgent: 'Urgent',
};

function filledInputClass(highlighted: boolean): string {
  return highlighted
    ? 'w-full px-3 py-2 text-sm border border-amber-400 bg-amber-50 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:border-amber-500'
    : 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';
}

export const PlumbingLeadModal: React.FC<PlumbingLeadModalProps> = ({
  open,
  lead,
  getIdToken,
  focusPodiumLink = false,
  onClose,
  onSave,
  onDelete,
  onOpenStreetView,
}) => {
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [serviceTitanUrl, setServiceTitanUrl] = useState('');
  const [jobSummary, setJobSummary] = useState('');
  const [notes, setNotes] = useState('');
  const [createdDate, setCreatedDate] = useState(() => toDateString(new Date()));
  const [neededByDate, setNeededByDate] = useState('');
  const [status, setStatus] = useState<PlumbingLeadStatus>('open');
  const [isUrgent, setIsUrgent] = useState(false);
  const [podiumContactUid, setPodiumContactUid] = useState('');
  const [podiumConversationUid, setPodiumConversationUid] = useState('');
  const [podiumLinkInput, setPodiumLinkInput] = useState('');
  const [filling, setFilling] = useState(false);
  const [fillSummary, setFillSummary] = useState('');
  const [fillError, setFillError] = useState('');
  const [highlightedFields, setHighlightedFields] = useState<Set<string>>(new Set());
  const podiumLinkInputRef = useRef<HTMLInputElement>(null);

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setConfirmDelete(false);
    setSaving(false);
    setDeleting(false);
    setFilling(false);
    setFillSummary('');
    setFillError('');
    setHighlightedFields(new Set());
    setPodiumLinkInput('');

    if (lead) {
      setCustomerName(lead.customerName || '');
      setCustomerEmail(lead.customerEmail || '');
      setCustomerPhone(lead.customerPhone || '');
      setAddress(lead.address || '');
      setLat(lead.lat || 0);
      setLng(lead.lng || 0);
      setServiceTitanUrl(lead.podiumUrl || lead.serviceTitanUrl || '');
      setJobSummary(lead.jobSummary || '');
      setNotes(lead.notes || '');
      setCreatedDate(lead.createdDate || toDateString(new Date()));
      setNeededByDate(lead.neededByDate || '');
      setStatus(lead.status || 'open');
      setIsUrgent(Boolean(lead.isUrgent));
      setPodiumContactUid(lead.podiumContactUid || '');
      setPodiumConversationUid(lead.podiumConversationUid || '');
      setPodiumLinkInput(lead.podiumUrl || lead.serviceTitanUrl || '');
    } else {
      setCustomerName('');
      setCustomerEmail('');
      setCustomerPhone('');
      setAddress('');
      setLat(0);
      setLng(0);
      setServiceTitanUrl('');
      setJobSummary('');
      setNotes('');
      setCreatedDate(toDateString(new Date()));
      setNeededByDate('');
      setStatus('open');
      setIsUrgent(false);
      setPodiumContactUid('');
      setPodiumConversationUid('');
    }
  }, [open, lead]);

  useEffect(() => {
    if (!open || !focusPodiumLink) return;
    const timer = window.setTimeout(() => podiumLinkInputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open, focusPodiumLink]);

  if (!open) return null;

  const conversationLink = podiumConversationUrl(podiumConversationUid);
  const contactLink = podiumContactUid ? podiumContactUrl(podiumContactUid) : '';
  const safeStUrl = normalizeHttpsUrl(
    resolvePodiumUrl(conversationLink, serviceTitanUrl, contactLink)
  );

  const currentFieldValue = (field: string): string => {
    switch (field) {
      case 'customerName':
        return customerName;
      case 'customerEmail':
        return customerEmail;
      case 'customerPhone':
        return customerPhone;
      case 'address':
        return address;
      case 'serviceTitanUrl':
        return serviceTitanUrl;
      case 'jobSummary':
        return jobSummary;
      case 'notes':
        return notes;
      case 'createdDate':
        return createdDate;
      case 'neededByDate':
        return neededByDate;
      case 'isUrgent':
        return isUrgent ? 'yes' : '';
      default:
        return '';
    }
  };

  const applyDraftField = (field: string, draft: PlumbingAutofillDraft) => {
    switch (field) {
      case 'customerName':
        setCustomerName(draft.customerName);
        break;
      case 'customerEmail':
        setCustomerEmail(draft.customerEmail);
        break;
      case 'customerPhone':
        setCustomerPhone(draft.customerPhone);
        break;
      case 'address':
        setAddress(draft.address);
        setLat(0);
        setLng(0);
        break;
      case 'serviceTitanUrl':
        setServiceTitanUrl(draft.podiumUrl || draft.serviceTitanUrl);
        break;
      case 'jobSummary':
        setJobSummary(draft.jobSummary);
        break;
      case 'notes':
        setNotes(draft.notes);
        break;
      case 'createdDate':
        if (draft.createdDate) setCreatedDate(draft.createdDate);
        break;
      case 'neededByDate':
        setNeededByDate(draft.neededByDate);
        break;
      case 'isUrgent':
        setIsUrgent(Boolean(draft.isUrgent));
        break;
      default:
        break;
    }
  };

  const handleFillFromPodium = async (linkOverride?: string) => {
    setError('');
    setFillError('');
    setFillSummary('');
    const link = (linkOverride ?? podiumLinkInput).trim() || serviceTitanUrl.trim();
    if (!link) {
      setFillError('Paste a Podium link first.');
      return;
    }

    setFilling(true);
    try {
      const token = await getIdToken();
      const response = await fetch('/api/plumbing/podium-autofill', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
        body: JSON.stringify({ link }),
      });
      const data = (await response.json().catch(() => ({}))) as PlumbingAutofillResponse;
      if (!response.ok || !data.draft) {
        throw new Error(data.error || 'Could not fill plumbing fields from Podium.');
      }

      const draft = data.draft;
      const candidateFields = [
        'customerName',
        'customerEmail',
        'customerPhone',
        'address',
        'serviceTitanUrl',
        'jobSummary',
        'notes',
        'createdDate',
        'neededByDate',
        'isUrgent',
      ];
      const incomingValue = (field: string): string => {
        if (field === 'isUrgent') return draft.isUrgent ? 'yes' : '';
        if (field === 'serviceTitanUrl') return draft.podiumUrl || draft.serviceTitanUrl;
        return String((draft as unknown as Record<string, unknown>)[field] || '');
      };

      const conflicts = candidateFields.filter((field) => {
        const incoming = incomingValue(field).trim();
        const current = currentFieldValue(field).trim();
        if (!incoming || !current) return false;
        if (field === 'createdDate' && !lead && current === toDateString(new Date())) return false;
        return incoming !== current;
      });

      let overwriteExisting = true;
      if (conflicts.length > 0) {
        const labels = conflicts.map((field) => FIELD_LABELS[field] || field).join(', ');
        overwriteExisting = window.confirm(
          `Replace fields you already filled (${labels}) with Podium data?`
        );
      }

      const nextHighlighted = new Set<string>();
      for (const field of candidateFields) {
        const incoming = incomingValue(field).trim();
        if (!incoming) continue;
        const current = currentFieldValue(field).trim();
        const createdDateIsDefault =
          field === 'createdDate' && !lead && current === toDateString(new Date());
        if (current && !createdDateIsDefault && incoming !== current && !overwriteExisting) {
          continue;
        }
        applyDraftField(field, draft);
        nextHighlighted.add(field);
      }

      if (draft.podiumContactUid) setPodiumContactUid(draft.podiumContactUid);
      if (draft.podiumConversationUid) setPodiumConversationUid(draft.podiumConversationUid);
      setHighlightedFields(nextHighlighted);
      setFillSummary(data.summary || 'Filled plumbing fields from Podium.');
    } catch (err) {
      setFillError(err instanceof Error ? err.message : 'Could not fill plumbing fields from Podium.');
    } finally {
      setFilling(false);
    }
  };

  const handlePodiumLinkPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain').trim();
    if (!text) return;
    e.preventDefault();
    setPodiumLinkInput(text);
    void handleFillFromPodium(text);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = customerName.trim();
    if (!cleanName) {
      setError('Customer name is required.');
      return;
    }

    const rawUrl = serviceTitanUrl.trim();
    const safeUrl = rawUrl ? normalizeHttpsUrl(rawUrl) : '';
    if (rawUrl && !safeUrl) {
      setError('Podium page link must be a valid https:// URL.');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          customerName: cleanName.slice(0, VALIDATION_LIMITS.nameMax),
          customerEmail: customerEmail.trim().slice(0, VALIDATION_LIMITS.emailMax),
          customerPhone: customerPhone.trim().slice(0, VALIDATION_LIMITS.phoneMax),
          address: address.trim().slice(0, VALIDATION_LIMITS.addressMax),
          lat,
          lng,
          serviceTitanUrl: safeUrl,
          podiumUrl: safeUrl,
          podiumContactUid: podiumContactUid.trim() || undefined,
          podiumConversationUid: podiumConversationUid.trim() || undefined,
          jobSummary: jobSummary.trim().slice(0, VALIDATION_LIMITS.jobSummaryMax),
          notes: notes.trim().slice(0, VALIDATION_LIMITS.leadNotesMax),
          createdDate: createdDate || toDateString(new Date()),
          neededByDate: neededByDate || '',
          status,
          isUrgent,
        },
        lead?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save plumbing lead.');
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
      setError(err instanceof Error ? err.message : 'Could not delete plumbing lead.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              {lead ? customerName || 'Plumbing Job Details' : 'New Plumbing Job'}
            </h2>
            {lead && customerName.trim() && <CopyNameButton name={customerName.trim()} />}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {safeStUrl && (
              <a
                href={safeStUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Podium
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Paste Podium link
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={podiumLinkInputRef}
                  type="text"
                  value={podiumLinkInput}
                  onChange={(e) => setPodiumLinkInput(e.target.value)}
                  onPaste={handlePodiumLinkPaste}
                  placeholder="https://app.podium.com/inbox/... job, contact link, or uid"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <button
                type="button"
                disabled={filling}
                onClick={() => void handleFillFromPodium()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50 transition-colors shrink-0"
              >
                {filling ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Filling...
                  </>
                ) : (
                  'Fill'
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Paste a Podium inbox, conversation, contact, or job link. Fill starts automatically and highlights the fields it completed.
            </p>
            {filling && (
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Looking up that Podium link...
              </div>
            )}
            {fillError && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{fillError}</span>
              </div>
            )}
            {fillSummary && (
              <div className="text-xs text-blue-900 bg-white/80 border border-blue-100 rounded-lg px-3 py-2">
                {fillSummary}
              </div>
            )}
          </div>

          {/* Name & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.nameMax}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer full name"
                className={filledInputClass(highlightedFields.has('customerName'))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PlumbingLeadStatus)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {PLUMBING_LEAD_STATUS_META[opt].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Phone & Email */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Telephone Number
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="tel"
                  maxLength={VALIDATION_LIMITS.phoneMax}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="(508) 555-0199"
                  className={`flex-1 min-w-0 px-3 py-2 text-sm rounded-lg focus:outline-none focus:ring-2 ${
                    highlightedFields.has('customerPhone')
                      ? 'border border-amber-400 bg-amber-50 focus:ring-amber-400/30 focus:border-amber-500'
                      : 'border border-slate-300 focus:ring-blue-600/20 focus:border-blue-600'
                  }`}
                />
                {customerPhone.trim() && (
                  <a
                    href={`tel:${customerPhone.replace(/[^\d+]/g, '')}`}
                    title="Call customer"
                    className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50 transition-colors shrink-0"
                  >
                    <Phone className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Email Address
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="email"
                  maxLength={VALIDATION_LIMITS.emailMax}
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="customer@example.com"
                  className={`flex-1 min-w-0 px-3 py-2 text-sm rounded-lg focus:outline-none focus:ring-2 ${
                    highlightedFields.has('customerEmail')
                      ? 'border border-amber-400 bg-amber-50 focus:ring-amber-400/30 focus:border-amber-500'
                      : 'border border-slate-300 focus:ring-blue-600/20 focus:border-blue-600'
                  }`}
                />
                {customerEmail.trim() && (
                  <a
                    href={`mailto:${customerEmail.trim()}`}
                    title="Email customer"
                    className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50 transition-colors shrink-0"
                  >
                    <Mail className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Address + Street View */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-700">
                Service Address
              </label>
              {address.trim() && onOpenStreetView && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenStreetView({
                      label: customerName.trim() || 'Plumbing Customer',
                      address: address.trim(),
                      lat,
                      lng,
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
                >
                  <Compass className="w-3.5 h-3.5" />
                  Street View
                </button>
              )}
            </div>
            <div
              className={
                highlightedFields.has('address')
                  ? 'rounded-lg ring-2 ring-amber-300/80 bg-amber-50/70 p-0.5'
                  : ''
              }
            >
              <AddressAutocompleteInput
                value={address}
                hasCoordinates={lat !== 0 || lng !== 0}
                onChangeText={(txt) => {
                  setAddress(txt);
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
          </div>

          {/* Podium Link */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Podium Customer Page Link
            </label>
            <input
              type="url"
              maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
              value={serviceTitanUrl}
              onChange={(e) => setServiceTitanUrl(e.target.value)}
              placeholder="https://app.podium.com/..."
              className={filledInputClass(highlightedFields.has('serviceTitanUrl'))}
            />
          </div>

          {/* Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Date Added
              </label>
              <input
                type="date"
                value={createdDate}
                onChange={(e) => setCreatedDate(e.target.value)}
                className={filledInputClass(highlightedFields.has('createdDate'))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Need Job By
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={neededByDate}
                  onChange={(e) => setNeededByDate(e.target.value)}
                  className={`flex-1 px-3 py-2 text-sm rounded-lg focus:outline-none focus:ring-2 ${
                    highlightedFields.has('neededByDate')
                      ? 'border border-amber-400 bg-amber-50 focus:ring-amber-400/30 focus:border-amber-500'
                      : 'border border-slate-300 focus:ring-blue-600/20 focus:border-blue-600'
                  }`}
                />
                {neededByDate && (
                  <button
                    type="button"
                    onClick={() => setNeededByDate('')}
                    className="px-2 py-2 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={isUrgent}
              onChange={(e) => setIsUrgent(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-600/20"
            />
            <span className={highlightedFields.has('isUrgent') ? 'px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300' : ''}>
              Urgent plumbing job
            </span>
          </label>

          {/* Job Summary */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Job Summary
            </label>
            <textarea
              rows={3}
              maxLength={VALIDATION_LIMITS.jobSummaryMax}
              value={jobSummary}
              onChange={(e) => setJobSummary(e.target.value)}
              placeholder="Plumbing scope, fixture details, or reported issue..."
              className={`${filledInputClass(highlightedFields.has('jobSummary'))} resize-y`}
            />
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes
            </label>
            <textarea
              rows={3}
              maxLength={VALIDATION_LIMITS.leadNotesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Office notes, scheduling preferences, parts needed..."
              className={`${filledInputClass(highlightedFields.has('notes'))} resize-y`}
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Footer */}
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              {lead && onDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-rose-700">
                      Delete this job?
                    </span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDelete()}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
                    >
                      {deleting ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50 transition-colors"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Saving...
                  </>
                ) : lead ? (
                  'Save Changes'
                ) : (
                  'Add Plumbing Job'
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
