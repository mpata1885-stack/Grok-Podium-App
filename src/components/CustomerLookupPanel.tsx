import React, { useEffect, useState } from 'react';
import { ExternalLink, Mail, MapPin, Phone, Save } from 'lucide-react';
import { VALIDATION_LIMITS } from '../types/hvac';
import { CustomerDirectoryEntry } from '../utils/customerDirectory';
import { DEFAULT_PODIUM_URL, resolvePodiumUrl } from '../utils/podium';
import { isValidHttpsUrl, normalizeHttpsUrl } from '../utils/leadParser';
import { CopyNameButton } from './CopyNameButton';

export interface CustomerLookupSavePayload {
  customerName: string;
  address: string;
  customerPhone: string;
  customerEmail: string;
  podiumUrl: string;
  estimateUrls: Array<{ id: string; podiumUrl: string; leadId?: string; jobId?: string }>;
}

interface CustomerLookupPanelProps {
  entry: CustomerDirectoryEntry;
  pageLabel: string;
  extraDetails?: React.ReactNode;
  onSave?: (payload: CustomerLookupSavePayload) => Promise<void>;
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  const hasCents = Math.round(amount * 100) % 100 !== 0;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

export const CustomerLookupPanel: React.FC<CustomerLookupPanelProps> = ({
  entry,
  pageLabel,
  extraDetails,
  onSave,
}) => {
  const [address, setAddress] = useState(entry.address);
  const [phone, setPhone] = useState(entry.customerPhone);
  const [email, setEmail] = useState(entry.customerEmail);
  const [podiumUrl, setPodiumUrl] = useState(entry.podiumUrl);
  const [estimateUrls, setEstimateUrls] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setAddress(entry.address);
    setPhone(entry.customerPhone);
    setEmail(entry.customerEmail);
    setPodiumUrl(entry.podiumUrl);
    const next: Record<string, string> = {};
    for (const est of entry.estimates) {
      next[est.id] = est.podiumUrl === DEFAULT_PODIUM_URL ? '' : est.podiumUrl;
    }
    setEstimateUrls(next);
    setError('');
  }, [entry]);

  const openUrl = resolvePodiumUrl(podiumUrl, entry.podiumUrl);

  const handleSave = async () => {
    if (!onSave) return;
    const trimmedCustomerUrl = podiumUrl.trim();
    if (trimmedCustomerUrl && !isValidHttpsUrl(normalizeHttpsUrl(trimmedCustomerUrl))) {
      setError('Customer Podium URL must be a valid https:// link.');
      return;
    }
    for (const est of entry.estimates) {
      const raw = (estimateUrls[est.id] || '').trim();
      if (raw && !isValidHttpsUrl(normalizeHttpsUrl(raw))) {
        setError(`Estimate “${est.title}” Podium URL must be a valid https:// link.`);
        return;
      }
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        customerName: entry.customerName,
        address: address.trim(),
        customerPhone: phone.trim(),
        customerEmail: email.trim(),
        podiumUrl: normalizeHttpsUrl(trimmedCustomerUrl),
        estimateUrls: entry.estimates.map((est) => ({
          id: est.id,
          podiumUrl: normalizeHttpsUrl((estimateUrls[est.id] || '').trim()),
          leadId: est.leadId,
          jobId: est.jobId,
        })),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save customer details.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white border border-blue-200/80 rounded-xl p-3.5 space-y-3 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-bold text-slate-900">{entry.customerName}</h3>
            <CopyNameButton name={entry.customerName} />
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Pulled from stored customers, leads, jobs, and estimates for {pageLabel}.
          </p>
        </div>
        <a
          href={openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md whitespace-nowrap"
        >
          <span>Open Podium</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <label className="block">
          <span className="flex items-center gap-1 text-[11px] font-medium text-slate-600 mb-1">
            <MapPin className="w-3 h-3" /> Address
          </span>
          <input
            type="text"
            maxLength={VALIDATION_LIMITS.addressMax}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
        </label>
        <label className="block">
          <span className="flex items-center gap-1 text-[11px] font-medium text-slate-600 mb-1">
            <Phone className="w-3 h-3" /> Phone
          </span>
          <input
            type="tel"
            maxLength={VALIDATION_LIMITS.phoneMax}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
        </label>
        <label className="block">
          <span className="flex items-center gap-1 text-[11px] font-medium text-slate-600 mb-1">
            <Mail className="w-3 h-3" /> Email
          </span>
          <input
            type="email"
            maxLength={VALIDATION_LIMITS.emailMax}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
        </label>
        <label className="block">
          <span className="block text-[11px] font-medium text-slate-600 mb-1">
            Customer Podium URL
          </span>
          <input
            type="url"
            maxLength={VALIDATION_LIMITS.podiumUrlMax}
            value={podiumUrl}
            onChange={(e) => setPodiumUrl(e.target.value)}
            placeholder={DEFAULT_PODIUM_URL}
            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
          />
        </label>
      </div>

      {extraDetails}

      <div>
        <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 mb-1.5">
          Estimates ({entry.estimates.length})
        </div>
        {entry.estimates.length === 0 ? (
          <p className="text-xs text-slate-500">No estimates stored for this customer yet.</p>
        ) : (
          <div className="space-y-1.5">
            {entry.estimates.map((est) => {
              const href = resolvePodiumUrl(estimateUrls[est.id], est.podiumUrl, openUrl);
              return (
                <div
                  key={est.id}
                  className="flex flex-col sm:flex-row sm:items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {est.title}
                      {est.estimateNumber ? ` · #${est.estimateNumber}` : ''}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600">
                      {formatUsd(est.amount)} · {est.statusLabel}
                    </div>
                  </div>
                  <input
                    type="url"
                    maxLength={VALIDATION_LIMITS.podiumUrlMax}
                    value={estimateUrls[est.id] || ''}
                    onChange={(e) =>
                      setEstimateUrls((prev) => ({ ...prev, [est.id]: e.target.value }))
                    }
                    placeholder="Estimate Podium URL"
                    className="flex-1 min-w-[180px] px-2 py-1 text-[11px] font-mono border border-slate-300 rounded-md bg-white"
                  />
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md whitespace-nowrap"
                  >
                    <span>Open Podium</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {error && <p className="text-xs text-red-700">{error}</p>}

      {onSave && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving…' : 'Save customer & Podium links'}</span>
          </button>
        </div>
      )}
    </section>
  );
};
