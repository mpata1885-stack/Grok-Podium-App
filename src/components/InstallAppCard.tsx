import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import {
  canPromptInstall,
  isStandaloneDisplay,
  promptInstall,
  subscribeInstallAvailability,
} from '../pwaInstall';

export const InstallAppCard: React.FC = () => {
  const [available, setAvailable] = useState(() => canPromptInstall());
  const [installed, setInstalled] = useState(() => isStandaloneDisplay());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sync = () => {
      setInstalled(isStandaloneDisplay());
      setAvailable(canPromptInstall());
    };
    sync();
    return subscribeInstallAvailability(sync);
  }, []);

  if (installed || !available) {
    return null;
  }

  return (
    <section className="bg-white border border-blue-200 rounded-lg p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-blue-950">Install DispatchFlow</h2>
          </div>
          <p className="text-xs text-slate-600">
            Add DispatchFlow HVAC to this computer as a desktop app with its own window and taskbar icon.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void promptInstall().finally(() => setBusy(false));
          }}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{busy ? 'Installing…' : 'Install app'}</span>
        </button>
      </div>
    </section>
  );
};
