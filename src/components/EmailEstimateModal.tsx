import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Mail, Plug } from 'lucide-react';
import {
  checkEstimatePodiumContact,
  fetchCompanyEmailDirectory,
  fetchMicrosoft365Status,
  sendEstimateEmail,
  updateEstimate,
  type CompanyEmailRecipient,
  type Microsoft365Status,
} from '../dataClient';
import type { HvacEstimate } from '../types/estimates';
import { mergeEmailRecipients } from '../utils/companyEmail';
import { formatMoney, tierTotal } from '../utils/estimateMath';
import { publicEstimateUrl } from '../utils/estimateUrls';

const DEFAULT_NOTE =
  'Thanks for having us out today! Here are the Good, Better, and Best options we discussed.';

interface EmailEstimateModalProps {
  estimate: HvacEstimate;
  onClose: () => void;
  onSent: (estimate: HvacEstimate) => void;
  onToast: (message: string) => void;
  onOpenIntegrations?: () => void;
}

function shareUrl(token: string): string {
  return publicEstimateUrl(window.location.origin, token);
}

function defaultSubject(estimateNumber: string): string {
  return `Your HVAC Estimate (${estimateNumber}) — Monomoy Mechanical`;
}

export const EmailEstimateModal: React.FC<EmailEstimateModalProps> = ({
  estimate,
  onClose,
  onSent,
  onToast,
  onOpenIntegrations,
}) => {
  const [status, setStatus] = useState<Microsoft365Status | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [to, setTo] = useState(estimate.customerEmail);
  const [cc, setCc] = useState('');
  const [companyRecipients, setCompanyRecipients] = useState<CompanyEmailRecipient[]>([]);
  const [selectedCompanyEmails, setSelectedCompanyEmails] = useState<string[]>([]);
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [loadingCompanyEmails, setLoadingCompanyEmails] = useState(true);
  const [companyEmailError, setCompanyEmailError] = useState<string | null>(null);
  const [subject, setSubject] = useState(defaultSubject(estimate.estimateNumber));
  const [personalNote, setPersonalNote] = useState(DEFAULT_NOTE);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const companyDropdownRef = useRef<HTMLDivElement>(null);

  const publicLink = useMemo(() => shareUrl(estimate.shareToken), [estimate.shareToken]);
  const selectedCompanySet = useMemo(
    () => new Set(selectedCompanyEmails.map((email) => email.toLowerCase())),
    [selectedCompanyEmails]
  );

  useEffect(() => {
    setTo(estimate.customerEmail);
    setSubject(defaultSubject(estimate.estimateNumber));
  }, [estimate.customerEmail, estimate.estimateNumber]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (companyDropdownOpen) {
        setCompanyDropdownOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [companyDropdownOpen, onClose]);

  useEffect(() => {
    if (!companyDropdownOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (companyDropdownRef.current && !companyDropdownRef.current.contains(event.target as Node)) {
        setCompanyDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [companyDropdownOpen]);

  useEffect(() => {
    let active = true;
    setLoadingStatus(true);
    void fetchMicrosoft365Status()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load Microsoft 365 status.');
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingCompanyEmails(true);
    setCompanyEmailError(null);
    void fetchCompanyEmailDirectory()
      .then((directory) => {
        if (!active) return;
        setCompanyRecipients(directory.recipients);
      })
      .catch((err) => {
        if (!active) return;
        setCompanyEmailError(err instanceof Error ? err.message : 'Unable to load company email addresses.');
      })
      .finally(() => {
        if (active) setLoadingCompanyEmails(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const connected = Boolean(status?.connected);
  const configured = Boolean(status?.configured);
  const selectedCompanyLabels = companyRecipients
    .filter((recipient) => selectedCompanySet.has(recipient.email.toLowerCase()))
    .map((recipient) => recipient.name || recipient.email);

  const toggleCompanyEmail = (email: string) => {
    const key = email.toLowerCase();
    setSelectedCompanyEmails((prev) =>
      prev.some((item) => item.toLowerCase() === key)
        ? prev.filter((item) => item.toLowerCase() !== key)
        : [...prev, email]
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 sm:p-8">
      <div className="w-full max-w-xl rounded-xl border border-blue-200 bg-white shadow-xl">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-bold text-blue-950">Email Estimate</h3>
          <p className="text-[11px] text-slate-500 mt-1">
            Send a branded Good / Better / Best proposal from Microsoft 365. A copy is saved in Outlook Sent Items.
          </p>
        </div>
        <div className="p-4 space-y-3 text-xs">
          {loadingStatus ? (
            <div className="flex items-center gap-2 text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
              Checking Microsoft 365 connection...
            </div>
          ) : (
            <div className={`rounded-md border px-3 py-2 ${connected ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
              <span>From: </span>
              <span className="font-semibold">
                {connected ? status?.email || 'Connected Microsoft 365 account' : 'Not connected'}
              </span>
            </div>
          )}
          {!loadingStatus && !connected ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 space-y-2 text-amber-950">
              <div>
                {configured
                  ? 'Microsoft 365 is not connected yet. Connect the mailbox that should send estimates.'
                  : 'Microsoft 365 needs Railway env vars before Connect will work: MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, MICROSOFT_TENANT_ID.'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!configured}
                  onClick={() => window.location.assign('/api/microsoft/auth')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  <Plug className="w-3.5 h-3.5" />
                  Connect Microsoft 365
                </button>
                {onOpenIntegrations ? (
                  <button
                    type="button"
                    onClick={onOpenIntegrations}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-md cursor-pointer"
                  >
                    Open Podium / Integrations
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">To</span>
            <input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="customer@email.com"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>
          <div className="block">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold text-slate-600">CC (optional)</span>
              <input
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="office@monomoymechanical.com"
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
              />
            </label>
            <div ref={companyDropdownRef} className="relative mt-1.5">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={companyDropdownOpen}
                aria-label="Company CC recipients"
                onClick={() => setCompanyDropdownOpen((prev) => !prev)}
                className={`w-full px-3 py-2 text-left text-xs bg-white border rounded-md flex items-center justify-between gap-2 cursor-pointer ${
                  companyDropdownOpen
                    ? 'border-blue-600 ring-2 ring-blue-600/20'
                    : 'border-slate-300 hover:border-slate-400'
                }`}
              >
                <span className={`truncate ${selectedCompanyLabels.length > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
                  {loadingCompanyEmails
                    ? 'Loading company emails...'
                    : selectedCompanyLabels.length > 0
                      ? selectedCompanyLabels.join(', ')
                      : 'Select company CC recipients...'}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                    companyDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {companyDropdownOpen ? (
                <div
                  role="listbox"
                  aria-multiselectable="true"
                  aria-label="Company CC email addresses"
                  className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-300 rounded-md shadow-lg overflow-hidden"
                >
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                    {loadingCompanyEmails ? (
                      <div className="flex items-center gap-2 px-3 py-2 text-slate-500">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                        Loading @monomoymechanical.com addresses...
                      </div>
                    ) : companyEmailError ? (
                      <div className="px-3 py-2 text-red-700">{companyEmailError}</div>
                    ) : companyRecipients.length === 0 ? (
                      <div className="px-3 py-2 text-slate-500">
                        No @monomoymechanical.com addresses were found from Podium, Microsoft 365, or stored company records.
                      </div>
                    ) : (
                      companyRecipients.map((recipient) => {
                        const checked = selectedCompanySet.has(recipient.email.toLowerCase());
                        return (
                          <button
                            key={recipient.email}
                            type="button"
                            role="option"
                            aria-selected={checked}
                            onClick={() => toggleCompanyEmail(recipient.email)}
                            className={`w-full text-left flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer ${
                              checked ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                checked ? 'bg-blue-700 border-blue-700 text-white' : 'bg-white border-slate-300'
                              }`}
                            >
                              {checked ? <Check className="w-3 h-3" /> : null}
                            </span>
                            <span className="min-w-0">
                              <span className="block font-semibold text-slate-900 truncate">{recipient.name}</span>
                              <span className="block text-[11px] text-slate-500 truncate">{recipient.email}</span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}
            </div>
            {selectedCompanyEmails.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {selectedCompanyEmails.map((email) => (
                  <button
                    key={email}
                    type="button"
                    onClick={() => toggleCompanyEmail(email)}
                    className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-900 cursor-pointer"
                  >
                    {email}
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Subject</span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Personal note</span>
            <textarea
              value={personalNote}
              onChange={(e) => setPersonalNote(e.target.value)}
              rows={3}
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </label>

          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 space-y-1">
            <div className="font-semibold text-slate-700">Good / Better / Best preview</div>
            {estimate.tiers.map((tier) => (
              <div key={tier.key} className="flex justify-between gap-2 text-slate-700">
                <span>
                  {tier.title}
                  {estimate.recommendedTier === tier.key ? ' · Recommended' : ''}
                </span>
                <span className="font-mono tabular-nums">{formatMoney(tierTotal(tier))}</span>
              </div>
            ))}
            <div className="pt-1 text-[11px] text-slate-500 break-all">Hosted link: {publicLink}</div>
          </div>

          {error ? (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {error}
            </div>
          ) : null}
          {success ? (
            <div role="status" className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-blue-900">
              {success}
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
            >
              {success ? 'Close' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={sending || !connected}
              onClick={() => {
                setSending(true);
                setError(null);
                setSuccess(null);
                const ccRecipients = mergeEmailRecipients(cc, selectedCompanyEmails);
                void (async () => {
                  if (estimate.podiumContactUid.trim()) {
                    const check = await checkEstimatePodiumContact({
                      customerName: estimate.customerName,
                      customerPhone: estimate.customerPhone,
                      podiumContactUid: estimate.podiumContactUid,
                    });
                    const confirmed = estimate.podiumContactMismatchConfirmedUid === estimate.podiumContactUid;
                    if (check.selected && !check.bothMatch && !confirmed) {
                      throw new Error(
                        `Podium contact ${check.contact?.name || check.contact?.uid || 'selected'} does not match this estimate's name and phone. Save the estimate and confirm the contact before emailing.`
                      );
                    }
                  }
                  return updateEstimate(estimate.id, {
                    customerEmail: to.trim() || estimate.customerEmail,
                    customerName: estimate.customerName,
                    customerPhone: estimate.customerPhone,
                    customerAddress: estimate.customerAddress,
                    podiumContactUid: estimate.podiumContactUid,
                    podiumUrl: estimate.podiumUrl,
                    salesRep: estimate.salesRep,
                    notes: estimate.notes,
                    systemSummary: estimate.systemSummary,
                    expirationDate: estimate.expirationDate,
                    recommendedTier: estimate.recommendedTier,
                    tiers: estimate.tiers,
                  });
                })()
                  .then((saved) =>
                    sendEstimateEmail(saved.id, {
                      to: to.trim(),
                      cc: ccRecipients.join(', '),
                      ccEmails: ccRecipients,
                      subject: subject.trim(),
                      personalNote: personalNote.trim(),
                    })
                  )
                  .then((result) => {
                    const from = result.from || status?.email || 'Microsoft 365';
                    const message = `Sent from ${from} — saved in Outlook Sent Items`;
                    setSuccess(message);
                    onToast(message);
                    onSent(result.estimate);
                  })
                  .catch((err) => {
                    const message = err instanceof Error ? err.message : 'Could not send the estimate email.';
                    setError(message);
                    onToast(message);
                  })
                  .finally(() => setSending(false));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
            >
              {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
              Send Email
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export function emailedBadgeLabel(estimate: Pick<HvacEstimate, 'emailedAt' | 'emailedTo'>): string {
  if (!estimate.emailedAt || !estimate.emailedTo) return '';
  const date = new Date(estimate.emailedAt);
  const when = Number.isNaN(date.getTime()) ? estimate.emailedAt : date.toLocaleString();
  return `Emailed ${when} to ${estimate.emailedTo}`;
}
