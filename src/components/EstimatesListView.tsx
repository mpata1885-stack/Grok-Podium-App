import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Mail, Plus, Search, Trash2 } from 'lucide-react';
import { createEstimate, deleteEstimate, duplicateEstimate, fetchEstimates } from '../dataClient';
import type { EstimateStatus, HvacEstimate } from '../types/estimates';
import { ESTIMATE_STATUSES } from '../types/estimates';
import { formatMoney, tierTotal } from '../utils/estimateMath';
import { EmailEstimateModal, emailedBadgeLabel } from './EmailEstimateModal';

interface EstimatesListViewProps {
  onOpen: (estimate: HvacEstimate) => void;
  onToast: (message: string) => void;
  onOpenIntegrations?: () => void;
}

const STATUS_TONE: Record<EstimateStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-200',
  Sent: 'bg-amber-50 text-amber-900 border-amber-200',
  Accepted: 'bg-blue-50 text-blue-800 border-blue-200',
  Declined: 'bg-red-50 text-red-800 border-red-200',
};

export const EstimatesListView: React.FC<EstimatesListViewProps> = ({ onOpen, onToast, onOpenIntegrations }) => {
  const [estimates, setEstimates] = useState<HvacEstimate[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [emailEstimate, setEmailEstimate] = useState<HvacEstimate | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setEstimates(await fetchEstimates(query, status));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load estimates.');
    } finally {
      setLoading(false);
    }
  }, [onToast, query, status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-blue-950">Good / Better / Best Estimates</h2>
          <p className="text-xs text-slate-600 mt-1">
            Build HVAC proposals from Podium customers and the Pricebook, then send a shareable link.
          </p>
        </div>
        <button
          type="button"
          disabled={creating}
          onClick={() => {
            setCreating(true);
            void createEstimate()
              .then((estimate) => {
                onToast(`Created ${estimate.estimateNumber}.`);
                onOpen(estimate);
              })
              .catch((err) => onToast(err instanceof Error ? err.message : 'Could not create estimate.'))
              .finally(() => setCreating(false));
          }}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
        >
          {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          New Estimate
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by customer, estimate number, phone, or address"
            className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          />
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="text-xs border border-slate-300 rounded-md px-3 py-2 bg-white"
        >
          <option value="">All statuses</option>
          {ESTIMATE_STATUSES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="h-40 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
          Loading estimates...
        </div>
      ) : estimates.length === 0 ? (
        <div className="rounded-lg border border-dashed border-logo-sky/50 bg-blue-50 px-4 py-12 text-center">
          <p className="text-sm font-semibold text-blue-950">No estimates yet</p>
          <p className="text-xs text-slate-500 mt-1">Create a Good / Better / Best proposal to get started.</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {estimates.map((estimate) => {
            const featured =
              estimate.tiers.find((tier) => tier.key === estimate.recommendedTier) ||
              estimate.tiers.find((tier) => tier.key === 'better') ||
              estimate.tiers[0];
            return (
              <div
                key={estimate.id}
                className="rounded-lg border border-logo-sky/40 bg-white p-4 flex flex-col md:flex-row md:items-center gap-3 shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => onOpen(estimate)}
                  className="flex-1 text-left cursor-pointer min-w-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-blue-950">{estimate.estimateNumber}</span>
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[estimate.status]}`}>
                      {estimate.status}
                    </span>
                    {emailedBadgeLabel(estimate) ? (
                      <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                        {emailedBadgeLabel(estimate)}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 text-sm text-slate-800 truncate">
                    {estimate.customerName || 'No customer selected'}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {[estimate.customerPhone, estimate.customerAddress].filter(Boolean).join(' · ') || 'Add customer details in the builder'}
                  </div>
                </button>
                <div className="text-xs text-slate-600 md:text-right">
                  <div className="font-semibold text-slate-900">
                    {featured ? `${featured.title} ${formatMoney(tierTotal(featured))}` : '—'}
                  </div>
                  <div>{estimate.salesRep || 'Unassigned'} · {estimate.expirationDate || 'No expiration'}</div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEmailEstimate(estimate)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                  >
                    <Mail className="w-3 h-3" />
                    Email Estimate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void duplicateEstimate(estimate.id)
                        .then((copy) => {
                          onToast(`Duplicated as ${copy.estimateNumber}.`);
                          onOpen(copy);
                        })
                        .catch((err) => onToast(err instanceof Error ? err.message : 'Could not duplicate estimate.'));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`Delete ${estimate.estimateNumber}?`)) return;
                      void deleteEstimate(estimate.id)
                        .then(() => {
                          onToast(`Deleted ${estimate.estimateNumber}.`);
                          return load();
                        })
                        .catch((err) => onToast(err instanceof Error ? err.message : 'Could not delete estimate.'));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 bg-white border border-red-200 rounded-md cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {emailEstimate ? (
        <EmailEstimateModal
          estimate={emailEstimate}
          onClose={() => setEmailEstimate(null)}
          onSent={(sent) => {
            setEmailEstimate(sent);
            void load();
          }}
          onToast={onToast}
          onOpenIntegrations={onOpenIntegrations}
        />
      ) : null}
    </div>
  );
};
