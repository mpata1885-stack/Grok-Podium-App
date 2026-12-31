import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Flame, Mail, Phone, Search } from 'lucide-react';
import {
  SALES_LEAD_STATUS_META,
  SALES_LEAD_TAG_OPTIONS,
  SalesLead,
  SalesLeadStatus,
  SalesLeadTag,
  VALIDATION_LIMITS,
} from '../types/hvac';
import { fetchScorpionComms, type ScorpionCommDisplay } from '../dataClient';
import { isAngiLead, isScorpionLead, isThirdPartyLead, thirdPartySourceLabel } from '../utils/thirdPartyLeads';

const MESSAGE_PREVIEW = 180;

function ScorpionCommCard({ item }: { item: ScorpionCommDisplay }) {
  const [expanded, setExpanded] = useState(false);
  const text = item.message || item.summary;
  const long = text.length > MESSAGE_PREVIEW;
  const shown = expanded || !long ? text : `${text.slice(0, MESSAGE_PREVIEW)}…`;
  return (
    <article className="rounded-xl border border-violet-200 bg-white px-3.5 py-2.5 space-y-1.5 shadow-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="text-[13px] font-bold text-slate-900">{item.name || 'Unknown'}</span>
        <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-violet-50 text-violet-900 border-violet-200">
          Scorpion
        </span>
        <span className="text-[11px] text-slate-600">{item.type}</span>
        <span className="text-[11px] text-slate-500">{formatReceivedAt(item.receivedAt)}</span>
        {item.status === 'existing' ? <span className="text-[11px] text-slate-500">Already in Podium</span> : null}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-slate-700">
        {item.phone ? (
          <a href={telHref(item.phone)} className="inline-flex items-center gap-1 text-blue-800">
            <Phone className="w-3 h-3" />
            {formatPhoneDisplay(item.phone)}
          </a>
        ) : null}
        {item.email ? (
          <a href={`mailto:${item.email}`} className="inline-flex items-center gap-1 text-blue-800">
            <Mail className="w-3 h-3" />
            {item.email}
          </a>
        ) : null}
        {item.address ? <span>{item.address}</span> : null}
      </div>
      {item.messages && item.messages.length > 0 ? (
        <div className="space-y-1">
          {item.messages.map((message) => (
            <div key={message.messageId} className="text-[12px] text-slate-800 whitespace-pre-wrap">
              <span className="text-[11px] text-slate-500">{formatReceivedAt(message.receivedAt)}</span>
              {message.channel ? <span className="text-[11px] text-slate-500"> · {message.channel}</span> : null}
              <div>{message.body}</div>
            </div>
          ))}
        </div>
      ) : text ? (
        <div className="text-[12px] text-slate-800 whitespace-pre-wrap">
          {shown}
          {long ? (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="ml-1 text-[11px] font-semibold text-blue-800 cursor-pointer"
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

interface ThirdPartyLeadsViewProps {
  salesLeads: SalesLead[];
  onUpdateLead: (leadId: string, updates: Partial<Omit<SalesLead, 'id' | 'ownerId'>>) => Promise<void>;
  onToast?: (message: string) => void;
}

type SourceTab = 'all' | 'angi' | 'scorpion';
type StatusFilter = 'active' | 'all' | SalesLeadStatus;
type OutreachKey = 'called' | 'texted' | 'voicemail' | 'emailed';

const OUTREACH_FIELDS: Array<{ key: OutreachKey; label: string }> = [
  { key: 'called', label: 'Called' },
  { key: 'texted', label: 'Texted' },
  { key: 'voicemail', label: 'Voicemail' },
  { key: 'emailed', label: 'Emailed' },
];

function formatReceivedAt(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function formatPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D+/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (national.length === 10) {
    return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
  }
  return phone;
}

function telHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : '';
}

function leadSortTime(lead: SalesLead): string {
  return lead.receivedAt || lead.createdDate || '';
}

export const ThirdPartyLeadsView: React.FC<ThirdPartyLeadsViewProps> = ({
  salesLeads,
  onUpdateLead,
  onToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceTab, setSourceTab] = useState<SourceTab>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [movingId, setMovingId] = useState<string | null>(null);
  const [scorpionComms, setScorpionComms] = useState<ScorpionCommDisplay[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchScorpionComms()
      .then((items) => {
        if (!cancelled) {
          setScorpionComms(
            items.filter(
              (item) =>
                (item.status === 'created' || item.status === 'existing') && item.type.trim().toLowerCase() !== 'call'
            )
          );
        }
      })
      .catch(() => {
        if (!cancelled) setScorpionComms([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleComms = useMemo(() => {
    if (sourceTab === 'angi') return [];
    const q = searchQuery.trim().toLowerCase();
    return scorpionComms.filter((item) => {
      if (!q) return true;
      return [item.name, item.phone, item.email, item.address, item.type, item.message, item.summary, ...(item.messages || []).map((message) => message.body)].join(' ').toLowerCase().includes(q);
    });
  }, [scorpionComms, searchQuery, sourceTab]);

  const thirdPartyLeads = useMemo(() => salesLeads.filter(isThirdPartyLead), [salesLeads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = thirdPartyLeads.filter((lead) => {
      if (sourceTab === 'angi' && !isAngiLead(lead)) return false;
      if (sourceTab === 'scorpion' && !isScorpionLead(lead)) return false;
      if (statusFilter === 'active') {
        if (lead.status !== 'open' && lead.status !== 'follow_up') return false;
      } else if (statusFilter !== 'all' && lead.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        lead.customerName,
        lead.notes,
        lead.comments,
        lead.address,
        lead.customerPhone,
        lead.customerEmail,
        lead.source,
        lead.scorpionLeadType,
        lead.serviceDescription,
        lead.jobType,
        lead.angiJobNumber,
        lead.requestedAppointment,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
    list.sort((a, b) => leadSortTime(b).localeCompare(leadSortTime(a)));
    return list;
  }, [thirdPartyLeads, searchQuery, sourceTab, statusFilter]);

  return (
    <div className="space-y-3">
      <div className="bg-white border border-blue-200/80 rounded-lg px-3 py-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <label className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search 3rd party leads..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/15 focus:border-blue-500"
            />
          </label>
          <div className="flex items-center gap-0.5 p-0.5 bg-blue-50/90 border border-blue-200/70 rounded-md overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'angi', label: 'Angi' },
                { id: 'scorpion', label: 'Scorpion' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceTab(tab.id)}
                className={`px-2 py-0.5 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  sourceTab === tab.id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-blue-900/75 hover:text-blue-950 hover:bg-white/70'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-50 border border-slate-200 rounded-md overflow-x-auto">
            {(
              [
                { id: 'active', label: 'Active' },
                { id: 'open', label: 'Open' },
                { id: 'follow_up', label: 'Follow-Up' },
                { id: 'won', label: 'Sold' },
                { id: 'lost', label: 'Lost' },
                { id: 'all', label: 'All statuses' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2 py-0.5 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-slate-800 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {visibleComms.length > 0 ? (
        <div className="bg-white border border-violet-200/80 rounded-lg overflow-hidden">
          <div className="px-3.5 py-2 bg-violet-50/80 border-b border-violet-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-violet-950">Scorpion Comms ({visibleComms.length})</h2>
            <span className="text-[11px] text-violet-900">Imported messages</span>
          </div>
          <div className="p-2.5 space-y-1.5 bg-slate-50/50">
            {visibleComms.map((item) => (
              <ScorpionCommCard key={item.scorpionId} item={item} />
            ))}
          </div>
        </div>
      ) : null}

      <div className="bg-white border border-blue-200/80 rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 bg-blue-50/80 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold text-blue-950">3rd Party Leads ({filteredLeads.length})</h2>
          <span className="text-[11px] text-blue-900">Newest first</span>
        </div>

        {filteredLeads.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">
              {thirdPartyLeads.length === 0
                ? 'No 3rd party leads imported yet.'
                : 'No leads match your current filter or search.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Angi and Scorpion leads come in through the email import endpoint.
            </p>
          </div>
        ) : (
          <div className="p-2.5 space-y-1.5 bg-slate-50/50">
            {filteredLeads.map((lead) => {
              const statusMeta = SALES_LEAD_STATUS_META[lead.status] || SALES_LEAD_STATUS_META.open;
              const isHot = Boolean(lead.isHot);
              const sourceLabel = thirdPartySourceLabel(lead);
              const openUrl = isScorpionLead(lead) ? lead.scorpionUrl : lead.angiUrl;
              const openLabel = isScorpionLead(lead) ? 'Open in Scorpion' : 'Open in Angi';
              const estimateUrl = lead.podiumPageUrl || lead.estimatePageUrl;

              return (
                <article
                  key={lead.id}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 space-y-2 shadow-xs"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-1.5">
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-[13px] font-bold text-slate-900">{lead.customerName}</span>
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                          isScorpionLead(lead)
                            ? 'bg-violet-50 text-violet-900 border-violet-200'
                            : 'bg-orange-50 text-orange-900 border-orange-200'
                        }`}
                      >
                        {sourceLabel}
                      </span>
                      {lead.angiJobNumber ? (
                        <span className="text-[11px] font-mono tabular-nums text-slate-600">
                          Job #{lead.angiJobNumber}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      {openUrl ? (
                        <a
                          href={openUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded whitespace-nowrap"
                        >
                          <span>{openLabel}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : null}
                      {estimateUrl ? (
                        <a
                          href={estimateUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded whitespace-nowrap"
                        >
                          Estimate
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void onUpdateLead(lead.id, { isHot: !isHot })}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border whitespace-nowrap cursor-pointer ${
                          isHot
                            ? 'bg-red-600 text-white border-red-700'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        <Flame className="w-3 h-3" />
                        Hot
                      </button>
                      <select
                        aria-label={`Lead reason for ${lead.customerName}`}
                        value={lead.leadTag || ''}
                        onChange={(e) => void onUpdateLead(lead.id, { leadTag: e.target.value as SalesLeadTag })}
                        className="px-1.5 py-0.5 text-[11px] font-medium bg-white border border-slate-300 rounded text-slate-700 cursor-pointer"
                      >
                        <option value="">Stage / Reason...</option>
                        {SALES_LEAD_TAG_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`Status for ${lead.customerName}`}
                        value={lead.status}
                        onChange={(e) => void onUpdateLead(lead.id, { status: e.target.value as SalesLeadStatus })}
                        className={`px-1.5 py-0.5 text-[11px] font-semibold rounded border cursor-pointer ${statusMeta.bgClass} ${statusMeta.borderClass} ${statusMeta.textClass}`}
                      >
                        {(Object.keys(SALES_LEAD_STATUS_META) as SalesLeadStatus[]).map((status) => (
                          <option key={status} value={status}>
                            {SALES_LEAD_STATUS_META[status].label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={movingId === lead.id}
                        onClick={() => {
                          setMovingId(lead.id);
                          void onUpdateLead(lead.id, { crmBoard: 'sales_crm' })
                            .then(() => onToast?.(`Moved ${lead.customerName} to Sales CRM.`))
                            .finally(() => setMovingId(null));
                        }}
                        className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        Move to Sales CRM
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-1.5 text-[11px] text-slate-700 sm:grid-cols-2">
                    {(lead.serviceDescription || lead.jobType) && (
                      <div>
                        <span className="font-semibold text-slate-500">Service: </span>
                        {lead.serviceDescription || lead.jobType}
                      </div>
                    )}
                    {lead.receivedAt && (
                      <div>
                        <span className="font-semibold text-slate-500">Received: </span>
                        {formatReceivedAt(lead.receivedAt)}
                      </div>
                    )}
                    {lead.requestedAppointment && (
                      <div>
                        <span className="font-semibold text-slate-500">Requested appointment: </span>
                        {lead.requestedAppointment}
                      </div>
                    )}
                    {lead.customerPhone && (
                      <div className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3 text-blue-700" />
                        <a href={telHref(lead.customerPhone)} className="font-mono tabular-nums text-blue-700 hover:underline">
                          {formatPhoneDisplay(lead.customerPhone)}
                        </a>
                      </div>
                    )}
                    {lead.customerEmail && (
                      <div className="inline-flex items-center gap-1 min-w-0">
                        <Mail className="w-3 h-3 text-blue-700 shrink-0" />
                        <a href={`mailto:${lead.customerEmail}`} className="truncate text-blue-700 hover:underline">
                          {lead.customerEmail}
                        </a>
                      </div>
                    )}
                    {lead.address && (
                      <div className="sm:col-span-2">
                        <span className="font-semibold text-slate-500">Address: </span>
                        {lead.address}
                      </div>
                    )}
                    {lead.comments && (
                      <div className="sm:col-span-2 whitespace-pre-wrap">
                        <span className="font-semibold text-slate-500">Message: </span>
                        {lead.comments}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col lg:flex-row lg:items-start gap-2.5 pt-1.5 border-t border-slate-200/70">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {OUTREACH_FIELDS.map(({ key, label }) => (
                        <label key={key} className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(lead[key])}
                            onChange={(e) => void onUpdateLead(lead.id, { [key]: e.target.checked })}
                            className="w-3 h-3 rounded border-slate-400 text-blue-700 cursor-pointer"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                    <textarea
                      rows={3}
                      aria-label={`Notes for ${lead.customerName}`}
                      maxLength={VALIDATION_LIMITS.leadNotesMax}
                      defaultValue={lead.notes}
                      onBlur={(e) => {
                        const next = e.target.value.trim();
                        if (next !== (lead.notes || '').trim()) {
                          void onUpdateLead(lead.id, { notes: next });
                        }
                      }}
                      placeholder="Notes..."
                      className="flex-1 min-h-[72px] px-2.5 py-1.5 text-xs leading-relaxed text-slate-800 border border-slate-200 rounded-md"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
