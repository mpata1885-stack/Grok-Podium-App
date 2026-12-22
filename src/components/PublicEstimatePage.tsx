import React, { useEffect, useState } from 'react';
import { Check, Loader2, Printer } from 'lucide-react';
import { approvePublicEstimate, fetchPublicEstimate } from '../dataClient';
import type { EstimateTier, EstimateTierKey } from '../types/estimates';
import { formatMoney, isLineIncluded, lineItemAmount, tierTotal } from '../utils/estimateMath';

const APP_LOGO_URL = '/assets/aistudio/Gemini_Generated_Image_ihibpjihibpjihib_39d0fe7d.jpg';

interface PublicEstimatePageProps {
  shareToken: string;
}

type PublicEstimate = Awaited<ReturnType<typeof fetchPublicEstimate>>;

export const PublicEstimatePage: React.FC<PublicEstimatePageProps> = ({ shareToken }) => {
  const [estimate, setEstimate] = useState<PublicEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedTier, setSelectedTier] = useState<EstimateTierKey>('better');
  const [note, setNote] = useState('');
  const [approving, setApproving] = useState(false);

  useEffect(() => {
    void fetchPublicEstimate(shareToken)
      .then((next) => {
        setEstimate(next);
        setSelectedTier(next.acceptedTier || next.recommendedTier || 'better');
        setNote(next.acceptedNote || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load this estimate.'));
  }, [shareToken]);

  if (error) {
    return (
      <div className="min-h-screen bg-[#EEF6F1] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-lg p-6 text-sm text-red-800">{error}</div>
      </div>
    );
  }

  if (!estimate) {
    return (
      <div className="min-h-screen bg-[#EEF6F1] flex items-center justify-center gap-2 text-sm text-blue-900">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading proposal...
      </div>
    );
  }

  const accepted = estimate.status === 'Accepted';

  return (
    <div className="min-h-screen bg-[#EEF6F1] text-[#13201b]">
      <div className="h-[3px] w-full flex print-hidden" aria-hidden="true">
        <div className="w-1/2 bg-blue-500" />
        <div className="w-1/2 bg-brand-orange-500" />
      </div>
      <header className="bg-white border-b border-blue-200 px-4 py-4 print-hidden">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img src={APP_LOGO_URL} alt="Monomoy Mechanical" className="w-10 h-10 rounded-lg object-cover" />
            <div>
              <div className="text-sm font-bold text-blue-950">Monomoy Mechanical</div>
              <div className="text-[11px] text-slate-500">Good / Better / Best HVAC proposal</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-md cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-4 sm:p-6 space-y-4 print-proposal">
        <section className="bg-white border border-blue-200 rounded-xl p-5 print-break-inside-avoid">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="hidden print:block text-lg font-bold text-blue-950 mb-1">Monomoy Mechanical</div>
              <h1 className="text-xl font-bold text-blue-950">{estimate.estimateNumber}</h1>
              <p className="text-sm text-slate-600 mt-1">Prepared for {estimate.customerName || 'Customer'}</p>
            </div>
            <div className="text-xs text-slate-600 sm:text-right">
              <div>Status: {estimate.status}</div>
              {estimate.expirationDate ? <div>Valid through {estimate.expirationDate}</div> : null}
              {estimate.salesRep ? <div>Sales rep: {estimate.salesRep}</div> : null}
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 text-xs text-slate-700">
            <div>{estimate.customerPhone || 'No phone on file'}</div>
            <div>{estimate.customerEmail || 'No email on file'}</div>
            <div className="sm:col-span-2">{estimate.customerAddress || 'No address on file'}</div>
          </div>
          {estimate.notes ? <p className="mt-3 text-xs text-slate-600 whitespace-pre-wrap">{estimate.notes}</p> : null}
        </section>

        <section className="grid gap-3 grid-cols-1 lg:grid-cols-3">
          {estimate.tiers.map((tier) => (
            <TierCard
              key={tier.key}
              tier={tier}
              recommended={estimate.recommendedTier === tier.key}
              selected={selectedTier === tier.key}
              accepted={estimate.acceptedTier === tier.key}
              disabled={accepted}
              onSelect={() => setSelectedTier(tier.key)}
            />
          ))}
        </section>

        <section className="bg-white border border-blue-200 rounded-xl p-5 space-y-3 print-hidden">
          {accepted ? (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              Approved {estimate.acceptedTier ? estimate.acceptedTier.toUpperCase() : ''} option
              {estimate.acceptedAt ? ` on ${new Date(estimate.acceptedAt).toLocaleString()}` : ''}.
            </div>
          ) : (
            <>
              <label className="block text-xs font-semibold text-slate-700">Optional note</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                placeholder="Questions, preferred install timing, or approval notes"
              />
              <button
                type="button"
                disabled={approving}
                onClick={() => {
                  setApproving(true);
                  void approvePublicEstimate(shareToken, selectedTier, note)
                    .then(() => fetchPublicEstimate(shareToken))
                    .then((next) => {
                      setEstimate(next);
                    })
                    .catch((err) => setError(err instanceof Error ? err.message : 'Unable to approve this option.'))
                    .finally(() => setApproving(false));
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
              >
                {approving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                Approve Option
              </button>
            </>
          )}
        </section>
      </main>
    </div>
  );
};

const TierCard: React.FC<{
  tier: EstimateTier;
  recommended: boolean;
  selected: boolean;
  accepted: boolean;
  disabled: boolean;
  onSelect: () => void;
}> = ({ tier, recommended, selected, accepted, disabled, onSelect }) => {
  return (
    <article
      className={`rounded-xl border bg-white p-4 space-y-3 print-break-inside-avoid ${
        selected || recommended ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-blue-950">{tier.title}</h2>
          <p className="text-xs text-slate-600">{tier.subtitle}</p>
        </div>
        {recommended ? (
          <span className="text-[10px] font-semibold uppercase tracking-wide text-white bg-blue-700 rounded-full px-2 py-1">
            Recommended
          </span>
        ) : null}
      </div>
      <p className="text-xs text-slate-600">{tier.summary}</p>
      <ul className="space-y-2">
        {tier.lineItems.filter(isLineIncluded).map((item) => (
          <li key={item.id} className="text-xs">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-slate-800">{item.name}</span>
              <span className="font-mono tabular-nums">{formatMoney(lineItemAmount(item))}</span>
            </div>
            {item.description ? <div className="text-slate-500">{item.description}</div> : null}
          </li>
        ))}
      </ul>
      <div className="border-t border-slate-200 pt-2 flex justify-between text-sm font-bold text-blue-950">
        <span>Total</span>
        <span className="font-mono tabular-nums">{formatMoney(tierTotal(tier))}</span>
      </div>
      {disabled && !accepted ? null : (
        <button
          type="button"
          disabled={disabled}
          onClick={onSelect}
          className={`w-full px-3 py-2 text-xs font-semibold rounded-md cursor-pointer print-hidden ${
            selected || accepted ? 'bg-blue-700 text-white' : 'bg-white text-blue-800 border border-blue-200'
          }`}
        >
          {accepted ? 'Approved option' : selected ? 'Selected option' : 'Select this option'}
        </button>
      )}
    </article>
  );
};
