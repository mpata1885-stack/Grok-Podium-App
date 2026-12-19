import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Compass,
  ExternalLink,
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
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { StreetViewTarget } from './StreetViewModal';
import { CopyNameButton } from './CopyNameButton';

interface PlumbingLeadModalProps {
  open: boolean;
  lead: PlumbingLead | null; // null = create new manually
  onClose: () => void;
  onSave: (data: Omit<PlumbingLead, 'id' | 'ownerId'>, existingId?: string) => Promise<void>;
  onDelete?: (leadId: string) => Promise<void>;
  onOpenStreetView?: (target: StreetViewTarget) => void;
}

const STATUS_OPTIONS: PlumbingLeadStatus[] = ['open', 'scheduled', 'completed'];

export const PlumbingLeadModal: React.FC<PlumbingLeadModalProps> = ({
  open,
  lead,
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

    if (lead) {
      setCustomerName(lead.customerName || '');
      setCustomerEmail(lead.customerEmail || '');
      setCustomerPhone(lead.customerPhone || '');
      setAddress(lead.address || '');
      setLat(lead.lat || 0);
      setLng(lead.lng || 0);
      setServiceTitanUrl(lead.serviceTitanUrl || '');
      setJobSummary(lead.jobSummary || '');
      setNotes(lead.notes || '');
      setCreatedDate(lead.createdDate || toDateString(new Date()));
      setNeededByDate(lead.neededByDate || '');
      setStatus(lead.status || 'open');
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
    }
  }, [open, lead]);

  if (!open) return null;

  const safeStUrl = normalizeHttpsUrl(serviceTitanUrl);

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
      setError('ServiceTitan page link must be a valid https:// URL.');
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
          jobSummary: jobSummary.trim().slice(0, VALIDATION_LIMITS.jobSummaryMax),
          notes: notes.trim().slice(0, VALIDATION_LIMITS.leadNotesMax),
          createdDate: createdDate || toDateString(new Date()),
          neededByDate: neededByDate || '',
          status,
          isUrgent: Boolean(lead?.isUrgent),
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
                Open ST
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
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                  className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                  className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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

          {/* ServiceTitan Link */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              ServiceTitan Customer Page Link
            </label>
            <input
              type="url"
              maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
              value={serviceTitanUrl}
              onChange={(e) => setServiceTitanUrl(e.target.value)}
              placeholder="https://go.servicetitan.com/#/Customer/..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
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
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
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
