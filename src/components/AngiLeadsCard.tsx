import React, { useCallback, useEffect, useState } from 'react';
import { Inbox, Loader2, RefreshCw } from 'lucide-react';
import {
  checkThirdPartyLeadsNow,
  fetchThirdPartyLeadImportStatus,
  requestWorkspaceRefresh,
  type ThirdPartyLeadImportStatus,
} from '../dataClient';

interface AngiLeadsCardProps {
  onToast?: (message: string) => void;
}

function formatNewYork(value: string | null): string {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

export const AngiLeadsCard: React.FC<AngiLeadsCardProps> = ({ onToast }) => {
  const [status, setStatus] = useState<ThirdPartyLeadImportStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await fetchThirdPartyLeadImportStatus());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load 3rd party lead import status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const statusLabel = !status
    ? 'Loading'
    : status.needsReconnect
      ? 'Needs reconnect'
      : status.mailReadGranted
        ? 'Connected'
        : status.connected
          ? 'Needs reconnect'
          : 'Not connected';

  const statusTone = status?.mailReadGranted && !status.needsReconnect
    ? 'bg-blue-50 text-blue-800 border-blue-200'
    : 'bg-amber-50 text-amber-900 border-amber-200';

  const angi = status?.sources?.angi;
  const scorpion = status?.sources?.scorpion;

  return (
    <div className="w-full rounded-xl border border-blue-200 bg-white shadow-xl overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-2">
          <Inbox className="w-4 h-4 text-blue-700" />
          <h2 className="text-sm font-bold text-blue-950">3rd Party Leads</h2>
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Reads Angi and Scorpion lead emails from the connected Microsoft 365 mailbox and adds them to 3rd Party.
          Mailbox access is read-only.
        </p>
        <p className="mt-2 text-xs text-slate-700">
          Scorpion sends leads to cliberty@ and info@. Add mpatalano@monomoymechanical.com as a Scorpion notification
          recipient so every Scorpion lead is imported; forwarded Scorpion emails are imported too.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        {loading && !status ? (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
            Loading 3rd party lead status...
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {error}
          </div>
        ) : null}
        {status ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusTone}`}>
                {statusLabel}
              </span>
              <button
                type="button"
                disabled={busy || status.needsReconnect || !status.mailReadGranted}
                onClick={() => {
                  setBusy(true);
                  void checkThirdPartyLeadsNow()
                    .then((next) => {
                      setStatus(next);
                      requestWorkspaceRefresh();
                      onToast?.(
                        next.importedCount
                          ? `3rd party lead check finished. ${next.importedCount} lead${next.importedCount === 1 ? '' : 's'} imported.`
                          : '3rd party lead check finished.'
                      );
                    })
                    .catch((err) => {
                      const message = err instanceof Error ? err.message : 'Could not check 3rd party leads.';
                      setError(message);
                      onToast?.(message);
                    })
                    .finally(() => setBusy(false));
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Check now
              </button>
            </div>

            {status.needsReconnect ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 space-y-2">
                <p>Reconnect Microsoft 365 to import 3rd party leads.</p>
                <button
                  type="button"
                  onClick={() => window.location.assign('/api/microsoft/auth')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  Reconnect Microsoft 365 to import 3rd party leads
                </button>
              </div>
            ) : null}

            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
              {[
                { title: 'Angi', data: angi },
                { title: 'Scorpion', data: scorpion },
              ].map((source) => (
                <dl key={source.title} className="rounded-md border border-slate-200 px-3 py-2 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-800">{source.title}</div>
                  <div>
                    <dt className="font-semibold uppercase tracking-wide text-slate-500">Last checked</dt>
                    <dd className="mt-0.5 text-slate-800">{formatNewYork(source.data?.lastCheckedAt || null)}</dd>
                  </div>
                  <div>
                    <dt className="font-semibold uppercase tracking-wide text-slate-500">Imported</dt>
                    <dd className="mt-0.5 text-slate-800">{source.data?.importedCount ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="font-semibold uppercase tracking-wide text-slate-500">Last error</dt>
                    <dd className="mt-0.5 text-slate-800">{source.data?.lastError || 'None'}</dd>
                  </div>
                </dl>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
