import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2, Mail, Unplug } from 'lucide-react';
import {
  disconnectMicrosoft365,
  fetchMicrosoft365Status,
  type Microsoft365Status,
} from '../dataClient';

interface Microsoft365CardProps {
  onToast: (message: string) => void;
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
        <code className="flex-1 min-w-0 break-all rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-800">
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

export const Microsoft365Card: React.FC<Microsoft365CardProps> = ({ onToast }) => {
  const [status, setStatus] = useState<Microsoft365Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await fetchMicrosoft365Status());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Microsoft 365 status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const statusLabel = !status
    ? 'Loading'
    : !status.configured
      ? 'Needs Railway env vars'
      : status.connected
        ? `Connected as ${status.email || 'Microsoft 365'}`
        : 'Not connected';

  const statusTone = !status?.configured
    ? 'bg-slate-100 text-slate-700 border-slate-200'
    : status.connected
      ? 'bg-blue-50 text-blue-800 border-blue-200'
      : 'bg-amber-50 text-amber-900 border-amber-200';

  return (
    <div className="w-full rounded-xl border border-logo-sky/40 bg-white shadow-xl overflow-hidden">
      <div className="border-b border-logo-sky/30 bg-blue-50 px-5 py-4">
        <div className="flex items-center gap-2">
          <Mail className="w-4 h-4 text-blue-700" />
          <h2 className="text-sm font-bold text-blue-950">Microsoft 365 Email</h2>
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Connect Microsoft Graph OAuth 2 so estimates can be sent with Mail.Send and Angi and Scorpion lead emails can be imported with Mail.Read.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        {loading && !status ? (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
            Loading Microsoft 365 status...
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
              <div className="flex flex-wrap items-center gap-2">
                {status.connected ? (
                  <>
                    <button
                      type="button"
                      disabled={!status.configured || busy}
                      onClick={() => window.location.assign('/api/microsoft/auth')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      Reconnect
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void disconnectMicrosoft365()
                          .then(() => {
                            onToast('Microsoft 365 disconnected.');
                            return loadStatus();
                          })
                          .catch((err) => {
                            onToast(err instanceof Error ? err.message : 'Could not disconnect Microsoft 365.');
                          })
                          .finally(() => setBusy(false));
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md disabled:opacity-60 cursor-pointer"
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unplug className="w-3.5 h-3.5" />}
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={!status.configured}
                    onClick={() => window.location.assign('/api/microsoft/auth')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    Connect Microsoft 365
                  </button>
                )}
              </div>
            </div>

            {status.needsReconnectForMailRead ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 space-y-2">
                <p>
                  Reconnect Microsoft 365 to import 3rd party leads. Estimate email sending keeps working with the current
                  connection until you reconnect.
                </p>
                <button
                  type="button"
                  disabled={!status.configured}
                  onClick={() => window.location.assign('/api/microsoft/auth')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  Reconnect Microsoft 365 to import 3rd party leads
                </button>
              </div>
            ) : null}

            {!status.configured ? (
              <p className="text-xs text-slate-600">
                Set <code>MICROSOFT_CLIENT_ID</code>, <code>MICROSOFT_CLIENT_SECRET</code>, and{' '}
                <code>MICROSOFT_TENANT_ID</code> on Railway to enable Connect. Tenant ID can stay{' '}
                <code>common</code> for a multi-tenant app.
              </p>
            ) : null}

            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
              <CopyField
                label="Redirect URI"
                value={status.redirectUri || 'https://dispatchflow-hvac-production.up.railway.app/api/microsoft/callback'}
              />
              <CopyField label="Tenant ID" value={status.tenantId || 'common'} />
              <CopyField
                label="Required delegated Graph permissions"
                value="User.Read Mail.Send Mail.Read offline_access"
              />
              <CopyField
                label="Required Railway env vars"
                value="MICROSOFT_CLIENT_ID MICROSOFT_CLIENT_SECRET MICROSOFT_TENANT_ID"
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
