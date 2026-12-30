import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  Unplug,
  X,
} from 'lucide-react';
import {
  disconnectPodium,
  fetchPodiumLocations,
  fetchPodiumStatus,
  registerPodiumWebhook,
  requestWorkspaceRefresh,
  setPodiumLeadIntake,
  switchPodiumLocation,
  syncPodiumNow,
  syncPodiumProducts,
  type PodiumLocationOption,
  type PodiumStatus,
} from '../dataClient';
import { Microsoft365Card } from './Microsoft365Card';
import { AngiLeadsCard } from './AngiLeadsCard';

interface PodiumIntegrationPanelProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
  variant?: 'modal' | 'page';
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to textarea fallback.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const CopyField: React.FC<{ label: string; value: string }> = ({ label, value }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <code className="flex-1 min-w-0 break-all rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] text-slate-800">
          {value || '—'}
        </code>
        <button
          type="button"
          onClick={() => {
            void copyText(value).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            });
          }}
          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer shrink-0"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </div>
  );
};

function formatWhen(value: string | null): string {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export const PodiumIntegrationPanel: React.FC<PodiumIntegrationPanelProps> = ({
  open,
  onClose,
  onToast,
  variant = 'modal',
}) => {
  const [status, setStatus] = useState<PodiumStatus | null>(null);
  const [locations, setLocations] = useState<PodiumLocationOption[]>([]);
  const [locationName, setLocationName] = useState('');
  const [blockedCurrentLocation, setBlockedCurrentLocation] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<'sync' | 'disconnect' | 'webhook' | 'products' | 'location' | 'intake' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchPodiumStatus();
      setStatus(next);
      setLocationName(next.locationName || '');
      setBlockedCurrentLocation(Boolean(next.blockedLocation));
      if (next.connected) {
        try {
          const listed = await fetchPodiumLocations();
          setLocations(listed.locations);
          setLocationName(listed.currentLocationName || next.locationName || '');
          setBlockedCurrentLocation(Boolean(listed.blockedCurrentLocation || next.blockedLocation));
        } catch {
          setLocations([]);
        }
      } else {
        setLocations([]);
        setBlockedCurrentLocation(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Podium status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadStatus();
  }, [open, loadStatus]);

  useEffect(() => {
    if (!open || !status?.syncInProgress) return;
    const handle = window.setInterval(() => {
      void loadStatus();
    }, 1500);
    return () => window.clearInterval(handle);
  }, [open, status?.syncInProgress, loadStatus]);

  if (!open) return null;

  const statusTone =
    status?.statusLabel === 'Connected'
      ? 'bg-blue-50 text-blue-800 border-blue-200'
      : status?.statusLabel === 'Ready to connect'
        ? 'bg-amber-50 text-amber-900 border-amber-200'
        : 'bg-slate-100 text-slate-700 border-slate-200';

  const panel = (
      <div
        role={variant === 'modal' ? 'dialog' : undefined}
        aria-modal={variant === 'modal' ? true : undefined}
        aria-labelledby="podium-panel-title"
        className={`w-full ${variant === 'page' ? '' : 'max-w-3xl'} rounded-xl border border-logo-sky/40 bg-white shadow-xl overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-logo-sky/30 bg-blue-50 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-blue-700" />
              <h2 id="podium-panel-title" className="text-sm font-bold text-blue-950">
                Podium Integration
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Connect Podium OAuth 2, register webhooks, sync the 50 most recent contacts, and refresh the HVAC Pricebook.
            </p>
          </div>
          {variant === 'modal' ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Close Podium panel"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>

        <div className="space-y-5 px-5 py-4">
          {loading && !status ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
              Loading Podium status...
            </div>
          ) : null}

          {error ? (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          ) : null}

          <label className="flex items-start gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={status?.bringPodiumLeadsIntoSalesCrm === true}
              disabled={busy !== null || !status}
              onChange={(event) => {
                const enabled = event.target.checked;
                setBusy('intake');
                void setPodiumLeadIntake(enabled)
                  .then(() => {
                    onToast(
                      enabled
                        ? 'Podium leads will be brought into Sales CRM.'
                        : 'Podium lead import is paused.'
                    );
                    requestWorkspaceRefresh();
                    return loadStatus();
                  })
                  .catch((err) => {
                    onToast(err instanceof Error ? err.message : 'Unable to update Podium lead intake.');
                  })
                  .finally(() => setBusy(null));
              }}
            />
            <span>
              <span className="block text-xs font-semibold text-slate-900">
                Bring Podium leads into Sales CRM
              </span>
              <span className="block text-[11px] text-slate-600">
                {status?.bringPodiumLeadsIntoSalesCrm
                  ? 'On: Podium contacts, conversations, and webhooks can create or update Sales CRM leads.'
                  : 'Off: Podium lead import is paused. Contact search for Estimate Builder stays read-only.'}
              </span>
            </span>
          </label>

          {status?.connected &&
          (blockedCurrentLocation ||
            status.blockedLocation ||
            status.locationUid === '01a29ede-b6db-77d0-9c26-f7d44b4b5380' ||
            (locationName || status.locationName || '').trim().toLowerCase() === 'test location a') ? (
            <div role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              Connected to blocked Test Location A — click Disconnect and reconnect your Monomoy Mechanical Podium account.
            </div>
          ) : null}

          {status ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusTone}`}>
                    {status.statusLabel}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Webhook: {status.webhookStatus}
                    {status.webhookUid ? ` · ${status.webhookUid}` : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {status.connected ? (
                    <>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          setBusy('sync');
                          void syncPodiumNow()
                            .then((result) => {
                              onToast(
                                `${result.message}: ${result.leadsCreated} new, ${result.leadsUpdated} updated.`
                              );
                              requestWorkspaceRefresh();
                              return loadStatus();
                            })
                            .catch((err) => {
                              onToast(err instanceof Error ? err.message : 'Podium sync failed.');
                            })
                            .finally(() => setBusy(null));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
                        title="Sync the 50 most recent Podium contacts"
                      >
                        {busy === 'sync' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        Sync 50 recent
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          setBusy('products');
                          void syncPodiumProducts()
                            .then((result) => {
                              onToast(result.message);
                              return loadStatus();
                            })
                            .catch((err) => {
                              onToast(err instanceof Error ? err.message : 'Pricebook sync failed.');
                            })
                            .finally(() => setBusy(null));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md disabled:opacity-60 cursor-pointer"
                      >
                        {busy === 'products' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        Sync Pricebook
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          setBusy('webhook');
                          void registerPodiumWebhook()
                            .then((result) => {
                              onToast(`Webhook registered for ${result.eventTypes.length} event types.`);
                              return loadStatus();
                            })
                            .catch((err) => {
                              onToast(err instanceof Error ? err.message : 'Webhook registration failed.');
                              return loadStatus();
                            })
                            .finally(() => setBusy(null));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-md disabled:opacity-60 cursor-pointer"
                      >
                        {busy === 'webhook' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        Retry Webhook
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          setBusy('disconnect');
                          void disconnectPodium()
                            .then(() => {
                              onToast('Podium disconnected.');
                              return loadStatus();
                            })
                            .catch((err) => {
                              onToast(err instanceof Error ? err.message : 'Could not disconnect Podium.');
                            })
                            .finally(() => setBusy(null));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md disabled:opacity-60 cursor-pointer"
                      >
                        {busy === 'disconnect' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unplug className="w-3.5 h-3.5" />}
                        Disconnect
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!status.configured}
                      onClick={() => {
                        window.location.assign('/api/podium/auth');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      Connect Podium
                    </button>
                  )}
                </div>
              </div>

              {!status.configured ? (
                <p className="text-xs text-slate-600">
                  Set <code>PODIUM_CLIENT_ID</code> and <code>PODIUM_CLIENT_SECRET</code> on the server to enable Connect.
                  The rest of DispatchFlow HVAC continues to run without those variables.
                </p>
              ) : null}

              {status.webhookError ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  Webhook registration: {status.webhookError}
                </p>
              ) : null}

              {status.connected && status.hasReadProducts === false ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  This connection does not include <code>read_products</code>. Reconnect Podium OAuth to grant Pricebook access.
                </p>
              ) : null}

              {status.connected && status.hasReadFsmCustomers === false ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  This connection does not include <code>read_fsm_customers</code>. Reconnect Podium OAuth to import contact property addresses.
                </p>
              ) : null}

              {status.pricebookLastSyncError ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  Pricebook sync: {status.pricebookLastSyncError}
                </p>
              ) : null}

              <div className="rounded-md border border-logo-sky/30 bg-blue-50 px-3 py-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Connected Podium location
                </div>
                <div className="text-sm font-semibold text-slate-900">
                  {locationName || status.locationName || 'Location name unavailable'}
                </div>
                <CopyField label="Location UID" value={status.locationUid} />
                {status.connected && locations.filter((location) => !location.archived).length > 1 ? (
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-600">
                      This Podium account has more than one location. Switch to sync contacts and webhooks for the
                      selected location.
                    </div>
                    <div className="flex flex-col gap-2">
                      {locations
                        .filter((location) => !location.archived)
                        .map((location) => {
                          const selected = location.uid === status.locationUid;
                          return (
                            <button
                              key={location.uid}
                              type="button"
                              disabled={busy !== null || selected}
                              onClick={() => {
                                setBusy('location');
                                void switchPodiumLocation(location.uid)
                                  .then((result) => {
                                    onToast(
                                      `Switched to ${result.locationName || result.locationUid}. Refreshing the 50 most recent contacts.`
                                    );
                                    requestWorkspaceRefresh();
                                    return loadStatus();
                                  })
                                  .catch((err) => {
                                    onToast(err instanceof Error ? err.message : 'Could not switch Podium location.');
                                  })
                                  .finally(() => setBusy(null));
                              }}
                              className={`w-full text-left rounded-md border px-3 py-2 text-xs cursor-pointer disabled:cursor-default ${
                                selected
                                  ? 'border-blue-300 bg-blue-50 text-blue-950'
                                  : 'border-slate-200 bg-white hover:bg-blue-50 text-slate-800'
                              }`}
                            >
                              <div className="font-semibold">
                                {location.name || 'Unnamed location'}
                                {selected ? ' · current' : ''}
                                {busy === 'location' && !selected ? ' · switching…' : ''}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-slate-600">{location.uid}</div>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Estimate contact fields
                </div>
                <ul className="space-y-1">
                  {(status.estimateContactFields && status.estimateContactFields.length > 0
                    ? status.estimateContactFields
                    : ['Estimate Link']
                  ).map((label) => (
                    <li key={label} className="text-sm font-semibold text-slate-900">
                      {label}
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-slate-600">
                  DispatchFlow writes these Podium contact custom fields on estimate events. Internal conversation
                  notes on send, accept, and unsell stay in place.
                </p>
              </div>

              <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
                <CopyField label="Redirect URI" value={status.redirectUri} />
                <CopyField label="Webhook URL" value={status.webhookUrl} />
                <CopyField label="Requested OAuth scopes" value={status.scopes.join(' ')} />
                <CopyField
                  label="Granted OAuth scopes"
                  value={
                    status.connected
                      ? (status.grantedScopes && status.grantedScopes.length > 0
                          ? status.grantedScopes
                          : status.scopes
                        ).join(' ')
                      : 'Not connected'
                  }
                />
              </div>

              <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-500">Last contact sync</div>
                  <div className="mt-0.5 font-medium text-slate-800">{formatWhen(status.lastSyncAt)}</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Scans every Podium contact, then adds and updates the 50 most recent.
                  </div>
                  {status.syncInProgress ? (
                    <div className="mt-1 text-[11px] text-blue-800">
                      Scanning Podium contacts… {status.syncContactsScanned ?? 0} found
                      {status.syncContactsProcessed
                        ? ` · keeping ${status.syncContactsProcessed} most recent`
                        : ''}
                    </div>
                  ) : status.lastSyncMessage ? (
                    <div className="mt-1 text-[11px] text-slate-700">{status.lastSyncMessage}</div>
                  ) : status.lastSyncContactsScanned ? (
                    <div className="mt-1 text-[11px] text-slate-700">
                      Synced {status.lastSyncContactsKept ?? 0} most recent contacts (scanned{' '}
                      {status.lastSyncContactsScanned} total)
                    </div>
                  ) : null}
                  {status.syncError ? (
                    <div className="mt-1 text-[11px] text-red-700">{status.syncError}</div>
                  ) : null}
                </div>
                <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-500">Webhook events</div>
                  <div className="mt-0.5 font-medium text-slate-800">{status.recentEventCount}</div>
                </div>
                <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-500">Webhook events in use</div>
                  <div className="mt-0.5 font-medium text-slate-800">{status.eventTypes.join(', ') || 'None'}</div>
                </div>
                <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-500">Pricebook items</div>
                  <div className="mt-0.5 font-medium text-slate-800">{status.pricebookCount ?? 0}</div>
                </div>
              </div>

              <section className="space-y-2">
                <h3 className="text-xs font-bold text-blue-950">Recent Podium webhook events</h3>
                {status.recentEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">No webhook events stored yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-blue-50 text-[11px] text-blue-800">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Event</th>
                          <th className="px-3 py-2 font-semibold">Received</th>
                          <th className="px-3 py-2 font-semibold">Lead</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {status.recentEvents.map((event) => (
                          <tr key={event.id}>
                            <td className="px-3 py-2 font-medium text-slate-800">{event.eventType}</td>
                            <td className="px-3 py-2 text-slate-600">{formatWhen(event.receivedAt)}</td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                              {event.leadId || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-bold text-blue-950">Synced Podium leads</h3>
                {status.syncedLeads.length === 0 ? (
                  <p className="text-xs text-slate-500">No Podium-sourced leads in Sales CRM yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
                    {status.syncedLeads.map((lead) => (
                      <li key={lead.id} className="px-3 py-2 text-xs">
                        <div className="font-semibold text-slate-900">{lead.customerName || 'Podium Lead'}</div>
                        <div className="text-slate-600">
                          {[lead.customerPhone, lead.customerEmail].filter(Boolean).join(' · ') || 'No phone or email'}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
  );

  if (variant === 'page') {
    return (
      <div className="space-y-4">
        {panel}
        <Microsoft365Card onToast={onToast} />
        <AngiLeadsCard onToast={onToast} />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 sm:p-8">
      {panel}
    </div>
  );
};
