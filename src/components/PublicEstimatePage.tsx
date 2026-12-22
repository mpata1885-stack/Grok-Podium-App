import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Mail, Phone, Printer, X } from 'lucide-react';
import { approvePublicEstimate, fetchPublicEstimate } from '../dataClient';
import type { EstimateLineItem, EstimateTier, EstimateTierKey } from '../types/estimates';
import {
  formatMoney,
  isLineIncluded,
  lineItemAmount,
  tierDiscountTotal,
  tierSubtotal,
  tierTotal,
} from '../utils/estimateMath';
import { DEFAULT_FINANCING_APPLY_URL, resolveFinancingApplyUrl } from '../utils/financing';

const APP_LOGO_URL = '/assets/aistudio/Gemini_Generated_Image_ihibpjihibpjihib_39d0fe7d.jpg';
const COMPANY_PHONE_DISPLAY = '(508) 987-4822';
const COMPANY_PHONE_TEL = 'tel:+15089874822';
const COMPANY_EMAIL = 'mpatalano@monomoymechanical.com';
const DESCRIPTION_PREVIEW_CHARS = 160;
const DESCRIPTION_PREVIEW_LINES = 4;

interface PublicEstimatePageProps {
  shareToken: string;
}

type PublicEstimate = Awaited<ReturnType<typeof fetchPublicEstimate>>;

export const PublicEstimatePage: React.FC<PublicEstimatePageProps> = ({ shareToken }) => {
  const [estimate, setEstimate] = useState<PublicEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewTier, setViewTier] = useState<EstimateTier | null>(null);
  const [signTier, setSignTier] = useState<EstimateTier | null>(null);
  const [signerName, setSignerName] = useState('');
  const [note, setNote] = useState('');
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);

  useEffect(() => {
    void fetchPublicEstimate(shareToken)
      .then((next) => {
        setEstimate(next);
        setSignerName(next.customerName || '');
        setNote(next.acceptedNote || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load this estimate.'));
  }, [shareToken]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setViewTier(null);
      setSignTier(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const expandOptionId = useMemo(() => readExpandOptionId(), [shareToken]);

  useEffect(() => {
    if (!estimate || !expandOptionId) return;
    const match = estimate.tiers.find((tier) => optionMatchesExpand(tier, expandOptionId));
    if (!match) return;
    const handle = window.setTimeout(() => {
      document.getElementById(`option-${match.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(handle);
  }, [estimate, expandOptionId]);

  if (error) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-lg p-6 text-sm text-red-800">{error}</div>
      </div>
    );
  }

  if (!estimate) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center gap-2 text-sm text-emerald-950">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading proposal...
      </div>
    );
  }

  const accepted = estimate.status === 'Accepted';
  const declined = estimate.status === 'Declined';
  const financingApplyUrl = resolveFinancingApplyUrl(estimate.financingApplyUrl || DEFAULT_FINANCING_APPLY_URL);
  const optionCount = estimate.tiers.length;
  const gridClass =
    optionCount <= 1
      ? 'grid-cols-1'
      : optionCount === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';

  const submitApproval = () => {
    if (!signTier) return;
    const name = signerName.trim();
    if (!name) {
      setApproveError('Enter your name to sign and accept this option.');
      return;
    }
    const signedNote = [`Signed by: ${name}`, note.trim()].filter(Boolean).join('\n');
    setApproving(true);
    setApproveError(null);
    void approvePublicEstimate(shareToken, signTier.key, signedNote)
      .then(() => fetchPublicEstimate(shareToken))
      .then((next) => {
        setEstimate(next);
        setSignTier(null);
      })
      .catch((err) => setApproveError(err instanceof Error ? err.message : 'Unable to approve this option.'))
      .finally(() => setApproving(false));
  };

  return (
    <div className="min-h-screen bg-[#f4f7f5] text-[#13201b]">
      <div className="lg:flex lg:min-h-screen">
        <aside className="print-hidden bg-white border-b border-slate-200 lg:border-b-0 lg:border-r lg:w-72 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen lg:flex lg:flex-col">
          <div className="px-4 py-3 lg:px-5 lg:py-6 flex items-center lg:items-start gap-3">
            <img
              src={APP_LOGO_URL}
              alt="Monomoy Mechanical"
              className="w-10 h-10 lg:w-12 lg:h-12 rounded-lg object-cover border border-slate-200"
            />
            <div className="min-w-0">
              <div className="text-[11px] lg:text-xs font-bold tracking-[0.16em] text-emerald-900 leading-tight">
                MONOMOY
              </div>
              <div className="text-[11px] lg:text-xs font-bold tracking-[0.16em] text-emerald-800 leading-tight">
                MECHANICAL
              </div>
            </div>
          </div>
          <div className="hidden lg:block lg:mt-auto px-5 py-6 border-t border-slate-100">
            <ContactBlock />
          </div>
        </aside>

        <div className="flex-1 min-w-0">
          <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
            <div className="text-sm font-semibold text-slate-800">Monomoy Mechanical, LLC</div>
            <button
              type="button"
              onClick={() => window.print()}
              className="print-hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-slate-200 rounded-md cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
          </header>

          <main className="px-4 sm:px-6 py-5 space-y-5 print-proposal">
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden print-break-inside-avoid">
              <div className="flex flex-col sm:flex-row">
                <div className="sm:w-28 bg-slate-100 border-b sm:border-b-0 sm:border-r border-slate-200 flex items-center justify-center py-5 sm:py-0">
                  <div className="text-center">
                    <div className="mx-auto mb-1 w-9 h-9 rounded-md bg-white border border-slate-200 flex items-center justify-center text-emerald-800">
                      <ProposalIcon />
                    </div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Proposal</div>
                  </div>
                </div>
                <div className="flex-1 p-5">
                  <h1 className="text-2xl font-bold text-slate-900">{estimate.estimateNumber} Estimate</h1>
                  <p className="text-sm text-slate-600 mt-1">Prepared for {estimate.customerName || 'Customer'}</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-3">
                    <MetaField label="Status">
                      <StatusPill status={estimate.status} accepted={accepted} />
                    </MetaField>
                    <MetaField label="Service address">
                      <div className="text-sm text-slate-800">{estimate.customerAddress || 'Address on file'}</div>
                    </MetaField>
                    <MetaField label="Date created">
                      <div className="text-sm text-slate-800">{formatLongDate(estimate.createdAt)}</div>
                    </MetaField>
                  </div>
                  {estimate.notes ? (
                    <p className="mt-4 text-xs text-slate-600 whitespace-pre-wrap">{estimate.notes}</p>
                  ) : null}
                </div>
              </div>
            </section>

            {accepted ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                Approved {estimate.acceptedTier ? optionLabel(estimate.acceptedTier) : ''} option
                {estimate.acceptedAt ? ` on ${new Date(estimate.acceptedAt).toLocaleString()}` : ''}.
              </div>
            ) : null}

            {declined ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                This estimate is no longer available to approve. Contact Monomoy Mechanical with any questions.
              </div>
            ) : null}

            <section>
              <h2 className="text-lg font-bold text-slate-900 mb-3">Review your estimates</h2>
              <div className={`grid gap-4 ${gridClass}`}>
                {estimate.tiers.map((tier) => (
                  <OptionCard
                    key={tier.key}
                    tier={tier}
                    recommended={estimate.recommendedTier === tier.key}
                    accepted={estimate.acceptedTier === tier.key}
                    locked={accepted || declined}
                    financingApplyUrl={financingApplyUrl}
                    initiallyExpanded={optionMatchesExpand(tier, expandOptionId)}
                    onView={() => setViewTier(tier)}
                    onSign={() => {
                      setApproveError(null);
                      setSignTier(tier);
                    }}
                  />
                ))}
              </div>
            </section>
          </main>

          <footer className="lg:hidden print-hidden px-4 sm:px-6 pb-6">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <ContactBlock />
            </div>
          </footer>
        </div>
      </div>

      {viewTier ? <BreakdownModal tier={viewTier} onClose={() => setViewTier(null)} /> : null}
      {signTier ? (
        <SignModal
          tier={signTier}
          signerName={signerName}
          note={note}
          approving={approving}
          error={approveError}
          onNameChange={setSignerName}
          onNoteChange={setNote}
          onClose={() => setSignTier(null)}
          onConfirm={submitApproval}
        />
      ) : null}
    </div>
  );
};

const ContactBlock: React.FC = () => (
  <div>
    <div className="text-[11px] font-bold tracking-[0.14em] text-slate-500 uppercase">Contact us</div>
    <a href={COMPANY_PHONE_TEL} className="mt-3 flex items-center gap-2 text-sm font-semibold text-emerald-900">
      <Phone className="w-4 h-4" />
      {COMPANY_PHONE_DISPLAY}
    </a>
    <a href={`mailto:${COMPANY_EMAIL}`} className="mt-2 flex items-start gap-2 text-[12px] leading-snug text-emerald-900">
      <Mail className="w-4 h-4 shrink-0 mt-0.5" />
      <span className="whitespace-nowrap">{COMPANY_EMAIL}</span>
    </a>
  </div>
);

const MetaField: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <div className="text-[11px] font-bold tracking-[0.08em] uppercase text-slate-500">{label}</div>
    <div className="mt-1">{children}</div>
  </div>
);

const StatusPill: React.FC<{ status: PublicEstimate['status']; accepted: boolean }> = ({ status, accepted }) => {
  if (accepted || status === 'Accepted') {
    return (
      <span className="inline-flex items-center whitespace-nowrap rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 text-xs font-semibold">
        Approved
      </span>
    );
  }
  if (status === 'Declined') {
    return (
      <span className="inline-flex items-center whitespace-nowrap rounded-full bg-slate-100 text-slate-700 px-2.5 py-0.5 text-xs font-semibold">
        Declined
      </span>
    );
  }
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-amber-100 text-amber-900 px-2.5 py-0.5 text-xs font-semibold">
      Ready to sign
    </span>
  );
};

const OptionCard: React.FC<{
  tier: EstimateTier;
  recommended: boolean;
  accepted: boolean;
  locked: boolean;
  financingApplyUrl: string;
  initiallyExpanded: boolean;
  onView: () => void;
  onSign: () => void;
}> = ({ tier, recommended, accepted, locked, financingApplyUrl, initiallyExpanded, onView, onSign }) => {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const included = useMemo(() => tier.lineItems.filter(isLineIncluded), [tier.lineItems]);
  const total = tierTotal(tier);
  const description = (tier.summary || '').trim();
  const longDescription =
    description.length > DESCRIPTION_PREVIEW_CHARS ||
    description.split(/\n/).length > DESCRIPTION_PREVIEW_LINES ||
    included.some((item) => Boolean(item.description?.trim())) ||
    included.length > 3;
  const visibleItems = expanded ? included : included.slice(0, 3);

  useEffect(() => {
    setExpanded(initiallyExpanded);
  }, [initiallyExpanded, tier.key]);

  return (
    <article
      id={`option-${tier.key}`}
      className="scroll-mt-4 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col print-break-inside-avoid"
    >
      <div className="h-1.5 bg-[#059669]" />
      <div className="px-4 pt-3">
        <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-center">
          <div className="text-[10px] font-semibold tracking-[0.12em] uppercase text-amber-800">Experience</div>
          <div className="text-amber-600 text-xs leading-none tracking-[0.18em]" aria-hidden="true">
            ★★★★★
          </div>
          <div className="text-[11px] font-bold tracking-[0.08em] uppercase text-amber-900">Five Star Service</div>
        </div>
      </div>
      <div className="p-4 flex-1 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">{optionHeading(tier)}</h3>
            {recommended ? (
              <span className="mt-1 inline-flex text-[10px] font-semibold uppercase tracking-wide text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">
                Recommended
              </span>
            ) : null}
          </div>
          <div className="shrink-0">
            <StatusPill status={accepted ? 'Accepted' : 'Sent'} accepted={accepted} />
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-700">We propose the following:</div>
          {description ? (
            <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
              <p
                className={`text-sm text-slate-600 whitespace-pre-wrap ${
                  expanded ? '' : 'line-clamp-4 print:line-clamp-none'
                }`}
              >
                {description}
              </p>
              {longDescription ? (
                <button
                  type="button"
                  onClick={() => setExpanded((value) => !value)}
                  className="print-hidden mt-2 text-xs font-semibold text-emerald-800 cursor-pointer"
                >
                  {expanded ? 'Show less' : 'Show more'}
                </button>
              ) : null}
            </div>
          ) : null}
          <ul className="mt-2 space-y-1.5">
            {visibleItems.map((item) => (
              <li key={item.id} className="text-xs text-slate-700">
                <span className="font-semibold">{item.name}</span>
                {item.description && expanded ? <div className="text-slate-500">{item.description}</div> : null}
              </li>
            ))}
          </ul>
          {longDescription && !description ? (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="print-hidden mt-2 text-xs font-semibold text-emerald-800 cursor-pointer"
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          ) : null}
        </div>

        <div className="mt-auto pt-2 text-center">
          <div className="text-[11px] font-bold tracking-[0.12em] uppercase text-slate-500">Total Price</div>
          <div className="mt-1 text-3xl font-bold text-slate-900 tabular-nums">{formatMoney(total)}</div>
        </div>
      </div>
      <div className="print-hidden grid grid-cols-2 border-t border-slate-200">
        <button
          type="button"
          onClick={onView}
          className="px-3 py-3 text-sm font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 cursor-pointer"
        >
          View
        </button>
        {accepted ? (
          <div className="px-3 py-3 text-sm font-semibold text-white bg-emerald-700 flex items-center justify-center gap-1.5">
            <Check className="w-4 h-4" />
            Approved
          </div>
        ) : (
          <button
            type="button"
            disabled={locked}
            onClick={onSign}
            className="px-3 py-3 text-sm font-semibold text-white bg-[#047857] hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            Sign & Accept
          </button>
        )}
      </div>
      <div className="print-hidden px-4 py-3 border-t border-slate-200 bg-white">
        <a
          href={financingApplyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-full items-center justify-center rounded-md border border-emerald-700 bg-white px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50"
        >
          Apply for Financing
        </a>
      </div>
    </article>
  );
};

const BreakdownModal: React.FC<{ tier: EstimateTier; onClose: () => void }> = ({ tier, onClose }) => {
  const items = tier.lineItems.filter(isLineIncluded);
  const subtotal = tierSubtotal(tier);
  const discount = tierDiscountTotal(tier);
  const total = tierTotal(tier);
  return (
    <ModalShell title={`${optionHeading(tier)} details`} onClose={onClose}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-slate-500 border-b border-slate-200">
              <th className="py-2 pr-2 font-semibold">Item</th>
              <th className="py-2 px-2 font-semibold text-right">Qty</th>
              <th className="py-2 px-2 font-semibold text-right">Unit price</th>
              <th className="py-2 pl-2 font-semibold text-right">Line total</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <BreakdownRow key={item.id} item={item} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 space-y-1 text-sm">
        <TotalRow label="Subtotal" value={formatMoney(subtotal)} />
        {discount > 0 ? <TotalRow label="Discounts" value={`-${formatMoney(discount)}`} /> : null}
        <TotalRow label="Tax" value={formatMoney(0)} />
        <TotalRow label="Total" value={formatMoney(total)} strong />
      </div>
    </ModalShell>
  );
};

const BreakdownRow: React.FC<{ item: EstimateLineItem }> = ({ item }) => (
  <tr className="border-b border-slate-100 align-top">
    <td className="py-2 pr-2">
      <div className="font-semibold text-slate-800">{item.name}</div>
      {item.description ? <div className="text-slate-500 mt-0.5">{item.description}</div> : null}
    </td>
    <td className="py-2 px-2 text-right tabular-nums">{item.quantity}</td>
    <td className="py-2 px-2 text-right tabular-nums">{formatMoney(item.unitPrice)}</td>
    <td className="py-2 pl-2 text-right tabular-nums font-semibold">{formatMoney(lineItemAmount(item))}</td>
  </tr>
);

const SignModal: React.FC<{
  tier: EstimateTier;
  signerName: string;
  note: string;
  approving: boolean;
  error: string | null;
  onNameChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}> = ({ tier, signerName, note, approving, error, onNameChange, onNoteChange, onClose, onConfirm }) => (
  <ModalShell title={`Sign & Accept ${optionHeading(tier)}`} onClose={onClose}>
    <p className="text-sm text-slate-600">
      Confirm that you want to approve this option for {formatMoney(tierTotal(tier))}. Type your name to sign.
    </p>
    <label className="block mt-4 text-xs font-semibold text-slate-700">
      Full name
      <input
        value={signerName}
        onChange={(event) => onNameChange(event.target.value)}
        className="mt-1 w-full text-sm border border-slate-300 rounded-md px-3 py-2"
        placeholder="Your name"
      />
    </label>
    <label className="block mt-3 text-xs font-semibold text-slate-700">
      Optional note
      <textarea
        value={note}
        onChange={(event) => onNoteChange(event.target.value)}
        rows={3}
        className="mt-1 w-full text-sm border border-slate-300 rounded-md px-3 py-2"
        placeholder="Questions, preferred install timing, or approval notes"
      />
    </label>
    {error ? <div className="mt-3 text-xs text-red-700">{error}</div> : null}
    <div className="mt-4 flex justify-end gap-2">
      <button
        type="button"
        onClick={onClose}
        className="px-3 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-md cursor-pointer"
      >
        Cancel
      </button>
      <button
        type="button"
        disabled={approving}
        onClick={onConfirm}
        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#047857] hover:bg-emerald-800 rounded-md disabled:opacity-60 cursor-pointer"
      >
        {approving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
        Sign & Accept
      </button>
    </div>
  </ModalShell>
);

const ModalShell: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({
  title,
  onClose,
  children,
}) => (
  <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 p-0 sm:p-6 print-hidden">
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="proposal-modal-title"
      className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl max-h-[90vh] overflow-y-auto"
    >
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
        <h2 id="proposal-modal-title" className="text-sm font-bold text-slate-900">
          {title}
        </h2>
        <button type="button" onClick={onClose} className="p-1 text-slate-500 cursor-pointer" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4">{children}</div>
    </div>
  </div>
);

const TotalRow: React.FC<{ label: string; value: string; strong?: boolean }> = ({ label, value, strong }) => (
  <div className={`flex justify-between ${strong ? 'font-bold text-slate-900 pt-1 border-t border-slate-200' : 'text-slate-700'}`}>
    <span>{label}</span>
    <span className="tabular-nums">{value}</span>
  </div>
);

const ProposalIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" />
    <path d="M14 3.5V8h4.5" />
    <path d="M8.5 12h7M8.5 15.5h5" />
  </svg>
);

function optionHeading(tier: EstimateTier): string {
  const title = (tier.title || 'Option').trim();
  const subtitle = (tier.subtitle || '').trim();
  if (subtitle && !title.toLowerCase().includes(subtitle.toLowerCase())) {
    return `${title} — ${subtitle}`;
  }
  return title;
}

function readExpandOptionId(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const fromQuery = (params.get('expand') || '').trim();
  const hash = decodeURIComponent(window.location.hash.replace(/^#/, '')).trim();
  const fromHash = hash.toLowerCase().startsWith('option-') ? hash.slice('option-'.length) : hash;
  return fromQuery || fromHash;
}

function optionMatchesExpand(tier: EstimateTier, expandId: string): boolean {
  const needle = expandId.trim().toLowerCase();
  if (!needle) return false;
  return [tier.key, `option-${tier.key}`, tier.title].some((value) => value.trim().toLowerCase() === needle);
}

function optionLabel(key: EstimateTierKey): string {
  return key.toUpperCase();
}

function formatLongDate(value: string): string {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return value || '';
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}
