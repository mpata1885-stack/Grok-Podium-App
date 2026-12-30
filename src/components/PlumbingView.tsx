import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Calendar,
  Check,
  Compass,
  Droplets,
  ExternalLink,
  Inbox,
  Loader2,
  MapPin,
  Phone,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  PLUMBING_LEAD_STATUS_META,
  PlumbingLead,
  PlumbingLeadStatus,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import {
  extractTownFromAddress,
  formatShortDate,
  toDateString,
} from '../utils/scheduling';
import { podiumConversationUrl, resolvePodiumUrl } from '../utils/podium';
import { buildCustomerDirectory } from '../utils/customerDirectory';
import { ImportPlumbingLeadModal } from './ImportPlumbingLeadModal';
import { PlumbingLeadModal } from './PlumbingLeadModal';
import { StreetViewTarget } from './StreetViewModal';
import { CopyNameButton } from './CopyNameButton';
import { PageCustomerLookup } from './PageCustomerLookup';
import { InstallJob, SalesLead } from '../types/hvac';

interface PlumbingViewProps {
  workspace: Workspace | null;
  plumbingLeads: PlumbingLead[];
  salesLeads?: SalesLead[];
  installJobs?: InstallJob[];
  getIdToken: () => Promise<string>;
  onCreateLead: (data: Omit<PlumbingLead, 'id' | 'ownerId'>) => Promise<void>;
  onUpdateLead: (
    leadId: string,
    updates: Partial<Omit<PlumbingLead, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onDeleteLead: (leadId: string) => Promise<void>;
  onOpenStreetView: (target: StreetViewTarget) => void;
}

type StatusFilter = 'active' | 'all' | PlumbingLeadStatus;
type SortKey = 'added_desc' | 'added_asc' | 'needed_asc' | 'name_asc';

function formatCardDate(dateStr: string): string {
  if (!dateStr) return '—';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateStr;
  return `${formatShortDate(dateStr)}, ${match[1]}`;
}

interface InlinePlumbingNotesProps {
  leadId: string;
  initialNotes: string;
  isUrgent?: boolean;
  onSaveNotes: (leadId: string, nextNotes: string) => Promise<void>;
}

const InlinePlumbingNotes: React.FC<InlinePlumbingNotesProps> = ({
  leadId,
  initialNotes,
  isUrgent = false,
  onSaveNotes,
}) => {
  const [draft, setDraft] = useState(initialNotes);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    setDraft(initialNotes);
  }, [initialNotes]);

  const commitIfChanged = async () => {
    const trimmedNext = draft.trim();
    const trimmedPrev = initialNotes.trim();
    if (trimmedNext === trimmedPrev) return;
    setSaving(true);
    try {
      await onSaveNotes(leadId, trimmedNext);
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1600);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <textarea
        rows={1}
        aria-label="Plumbing notes"
        maxLength={VALIDATION_LIMITS.leadNotesMax}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commitIfChanged()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
        placeholder="Notes..."
        className={`w-full min-h-[30px] px-2.5 py-1.5 pr-12 text-xs leading-snug text-slate-800 rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-blue-600/15 focus:border-blue-500 transition-colors border ${
          isUrgent
            ? 'bg-white/90 hover:bg-white focus:bg-white border-red-200 hover:border-red-300'
            : 'bg-slate-50/70 hover:bg-white focus:bg-white border-slate-200/90 hover:border-slate-300'
        }`}
      />
      {(saving || savedFlash) && (
        <span className="pointer-events-none absolute right-2 top-1.5 inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700">
          {saving ? (
            <Loader2 className="w-3 h-3 animate-spin text-slate-400" />
          ) : (
            <>
              <Check className="w-3 h-3" />
              Saved
            </>
          )}
        </span>
      )}
    </div>
  );
};

export const PlumbingView: React.FC<PlumbingViewProps> = ({
  workspace,
  plumbingLeads,
  salesLeads = [],
  installJobs = [],
  getIdToken,
  onCreateLead,
  onUpdateLead,
  onDeleteLead,
  onOpenStreetView,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const customerDirectory = useMemo(
    () => buildCustomerDirectory({ salesLeads, installJobs, plumbingLeads }),
    [salesLeads, installJobs, plumbingLeads]
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [sortBy, setSortBy] = useState<SortKey>('added_desc');

  const [importOpen, setImportOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [focusPodiumLink, setFocusPodiumLink] = useState(false);
  const [editingLead, setEditingLead] = useState<PlumbingLead | null>(null);

  const openNewJobFromPodium = () => {
    setEditingLead(null);
    setFocusPodiumLink(true);
    setModalOpen(true);
  };

  const todayStr = useMemo(() => toDateString(new Date()), []);

  const stats = useMemo(() => {
    const active = plumbingLeads.filter((l) => l.status !== 'completed');
    const openCount = plumbingLeads.filter((l) => l.status === 'open').length;
    const scheduledCount = plumbingLeads.filter((l) => l.status === 'scheduled').length;
    const completedCount = plumbingLeads.filter((l) => l.status === 'completed').length;
    const overdueCount = active.filter(
      (l) => Boolean(l.neededByDate) && l.neededByDate < todayStr
    ).length;
    return {
      activeCount: active.length,
      openCount,
      scheduledCount,
      completedCount,
      overdueCount,
    };
  }, [plumbingLeads, todayStr]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = plumbingLeads.filter((lead) => {
      if (statusFilter === 'active') {
        if (lead.status === 'completed') return false;
      } else if (statusFilter !== 'all' && lead.status !== statusFilter) {
        return false;
      }

      if (!q) return true;
      const town = extractTownFromAddress(lead.address).toLowerCase();
      return (
        lead.customerName.toLowerCase().includes(q) ||
        town.includes(q) ||
        lead.address.toLowerCase().includes(q) ||
        lead.customerPhone.toLowerCase().includes(q) ||
        lead.customerEmail.toLowerCase().includes(q) ||
        lead.jobSummary.toLowerCase().includes(q) ||
        lead.notes.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'added_desc') {
        return (b.createdDate || '').localeCompare(a.createdDate || '') ||
          a.customerName.localeCompare(b.customerName);
      }
      if (sortBy === 'added_asc') {
        return (a.createdDate || '9999-99-99').localeCompare(b.createdDate || '9999-99-99') ||
          a.customerName.localeCompare(b.customerName);
      }
      if (sortBy === 'needed_asc') {
        const aNeed = a.neededByDate || '9999-99-99';
        const bNeed = b.neededByDate || '9999-99-99';
        return aNeed.localeCompare(bNeed) ||
          (b.createdDate || '').localeCompare(a.createdDate || '');
      }
      return a.customerName.localeCompare(b.customerName);
    });
    return sorted;
  }, [plumbingLeads, searchQuery, statusFilter, sortBy]);

  const handleModalSave = async (
    data: Omit<PlumbingLead, 'id' | 'ownerId'>,
    existingId?: string
  ) => {
    if (existingId) {
      await onUpdateLead(existingId, data);
    } else {
      await onCreateLead(data);
    }
  };

  const handleInlineNotesSave = async (leadId: string, nextNotes: string) => {
    await onUpdateLead(leadId, { notes: nextNotes });
  };

  const handleInlineNeededByChange = async (leadId: string, nextDate: string) => {
    await onUpdateLead(leadId, { neededByDate: nextDate });
  };

  const handleInlineStatusChange = async (
    leadId: string,
    nextStatus: PlumbingLeadStatus
  ) => {
    await onUpdateLead(leadId, { status: nextStatus });
  };

  const handleToggleUrgent = async (leadId: string, currentUrgent: boolean) => {
    await onUpdateLead(leadId, { isUrgent: !currentUrgent });
  };

  const filterTabs: Array<{ id: StatusFilter; label: string; count: number }> = [
    { id: 'active', label: 'Active', count: stats.activeCount },
    { id: 'open', label: 'Open', count: stats.openCount },
    { id: 'scheduled', label: 'Scheduled', count: stats.scheduledCount },
    { id: 'completed', label: 'Completed', count: stats.completedCount },
    { id: 'all', label: 'All', count: plumbingLeads.length },
  ];

  return (
    <div className="space-y-4">
      {/* Top Action & Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <div className="flex-1 min-w-[220px]">
              <PageCustomerLookup
                directory={customerDirectory}
                pageLabel="Plumbing"
                query={searchQuery}
                onQueryChange={setSearchQuery}
                placeholder="Type a customer name to pull plumbing contact info and Open Podium..."
                onSave={async (payload, entry) => {
                  for (const plumbingId of entry.plumbingIds) {
                    await onUpdateLead(plumbingId, {
                      address: payload.address,
                      customerPhone: payload.customerPhone,
                      customerEmail: payload.customerEmail,
                      serviceTitanUrl: payload.podiumUrl,
                      podiumUrl: payload.podiumUrl,
                    });
                  }
                }}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                aria-label="Sort plumbing leads"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/15 focus:border-blue-500"
              >
                <option value="added_desc">Date Added: Newest</option>
                <option value="added_asc">Date Added: Oldest</option>
                <option value="needed_asc">Need Job By: Soonest</option>
                <option value="name_asc">Name: A–Z</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditingLead(null);
                setFocusPodiumLink(false);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Manually
            </button>
            <button
              type="button"
              onClick={openNewJobFromPodium}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors"
            >
              <Inbox className="w-3.5 h-3.5" />
              Import from Podium
            </button>
          </div>
        </div>

        {/* Status Filter Strip + Overdue Callout */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterTabs.map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] font-bold ${
                      active ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {stats.overdueCount > 0 && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
              <Calendar className="w-3.5 h-3.5" />
              {stats.overdueCount} past need-by date
            </div>
          )}
        </div>
      </div>

      {/* Lead Cards List */}
      {filteredLeads.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center">
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center mx-auto mb-3">
            <Droplets className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">
            {plumbingLeads.length === 0
              ? 'No plumbing jobs yet'
              : 'No matching plumbing jobs'}
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            {plumbingLeads.length === 0
              ? 'Copy and paste customer info straight from Podium to add your first plumbing lead.'
              : 'Try adjusting your search or status filter.'}
          </p>
          {plumbingLeads.length === 0 && (
            <button
              type="button"
              onClick={openNewJobFromPodium}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors"
            >
              <Inbox className="w-3.5 h-3.5" />
              Import from Podium
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredLeads.map((lead) => {
            const town = extractTownFromAddress(lead.address);
            const safeStUrl = resolvePodiumUrl(
              podiumConversationUrl(lead.podiumConversationUid),
              lead.podiumUrl,
              lead.serviceTitanUrl
            );
            const isOverdue =
              lead.status !== 'completed' &&
              Boolean(lead.neededByDate) &&
              lead.neededByDate < todayStr;
            const isUrgent = Boolean(lead.isUrgent);
            const statusMeta = PLUMBING_LEAD_STATUS_META[lead.status];

            return (
              <div
                key={lead.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setEditingLead(lead);
                  setModalOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setEditingLead(lead);
                    setModalOpen(true);
                  }
                }}
                className={`group rounded-xl border p-3.5 transition-all cursor-pointer shadow-xs hover:shadow-sm ${
                  isUrgent
                    ? 'bg-red-50 border-red-300 hover:border-red-400'
                    : lead.status === 'completed'
                      ? 'bg-slate-50/80 border-slate-200/90 hover:border-slate-300'
                      : isOverdue
                        ? 'bg-white border-rose-200 hover:border-rose-300'
                        : 'bg-white border-slate-200 hover:border-blue-300'
                }`}
              >
                {/* Top Row: Name, Town, Phone, Date Added, Need By Picker, Open Podium, Status */}
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  {/* Left: Identity & Contact */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {lead.customerName}
                      </span>
                      <CopyNameButton name={lead.customerName} />
                    </div>

                    <div className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{town}</span>
                      {lead.address.trim() && (
                        <button
                          type="button"
                          title="Open Street View"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenStreetView({
                              label: lead.customerName,
                              address: lead.address,
                              lat: lead.lat,
                              lng: lead.lng,
                            });
                          }}
                          className="ml-0.5 p-0.5 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                        >
                          <Compass className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {lead.customerPhone ? (
                      <a
                        href={`tel:${lead.customerPhone.replace(/[^\d+]/g, '')}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-blue-700 transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{lead.customerPhone}</span>
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                        <Phone className="w-3.5 h-3.5 shrink-0" />
                        No phone
                      </span>
                    )}

                    <span className="text-xs text-slate-500">
                      Added {formatCardDate(lead.createdDate)}
                    </span>
                  </div>

                  {/* Right: Urgent Toggle + Need Job By Date Picker + Open Podium + Status */}
                  <div
                    className="flex flex-wrap items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      aria-pressed={isUrgent}
                      onClick={() => void handleToggleUrgent(lead.id, isUrgent)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        isUrgent
                          ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Urgent
                    </button>

                    <label
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                        isOverdue
                          ? 'bg-rose-50 border-rose-200 text-rose-700'
                          : lead.neededByDate
                            ? 'bg-amber-50/70 border-amber-200 text-amber-800'
                            : isUrgent
                              ? 'bg-white/90 border-red-200 text-slate-700'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      <Calendar className="w-3 h-3 shrink-0" />
                      <span>Need by</span>
                      <input
                        type="date"
                        aria-label={`Need job by date for ${lead.customerName}`}
                        value={lead.neededByDate || ''}
                        onChange={(e) =>
                          void handleInlineNeededByChange(lead.id, e.target.value)
                        }
                        className="bg-transparent text-[11px] font-semibold text-slate-800 focus:outline-none cursor-pointer"
                      />
                      {lead.neededByDate && (
                        <button
                          type="button"
                          title="Clear need-by date"
                          onClick={() => void handleInlineNeededByChange(lead.id, '')}
                          className="text-slate-400 hover:text-slate-700"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </label>

                    <a
                      href={safeStUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Podium
                    </a>

                    <select
                      aria-label={`Status for ${lead.customerName}`}
                      value={lead.status}
                      onChange={(e) =>
                        void handleInlineStatusChange(
                          lead.id,
                          e.target.value as PlumbingLeadStatus
                        )
                      }
                      className={`px-2 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-600/15 ${statusMeta.bgClass} ${statusMeta.borderClass} ${statusMeta.textClass}`}
                    >
                      <option value="open">Open</option>
                      <option value="scheduled">Scheduled</option>
                      <option value="completed">Completed</option>
                    </select>
                  </div>
                </div>

                {/* Job Summary preview (if present) */}
                {lead.jobSummary && (
                  <p className="mt-2 text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    <span className="font-semibold text-slate-700">Summary: </span>
                    {lead.jobSummary}
                  </p>
                )}

                {/* Inline Notes */}
                <div className="mt-2">
                  <InlinePlumbingNotes
                    leadId={lead.id}
                    initialNotes={lead.notes}
                    isUrgent={isUrgent}
                    onSaveNotes={handleInlineNotesSave}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ImportPlumbingLeadModal
        open={importOpen}
        workspace={workspace}
        getIdToken={getIdToken}
        onClose={() => setImportOpen(false)}
        onSaveLead={onCreateLead}
      />

      <PlumbingLeadModal
        open={modalOpen}
        lead={editingLead}
        getIdToken={getIdToken}
        focusPodiumLink={focusPodiumLink}
        onClose={() => {
          setModalOpen(false);
          setEditingLead(null);
          setFocusPodiumLink(false);
        }}
        onSave={handleModalSave}
        onDelete={onDeleteLead}
        onOpenStreetView={onOpenStreetView}
      />
    </div>
  );
};
