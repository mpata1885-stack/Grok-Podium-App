import React from 'react';
import {
  ExternalLink,
  LocateFixed,
  LocateOff,
  Moon,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { Technician, Workspace } from '../types/hvac';
import {
  COORDS_CACHE_MAX_DAYS,
  GOOGLE_MAPS_PLATFORM_TERMS_URL,
  GOOGLE_MAPS_PRICING_URL,
  GOOGLE_MAPS_TERMS_URL,
  GOOGLE_PRIVACY_POLICY_URL,
  MapConsentMode,
} from '../hooks/useMapsServices';
import { CrewManagerView } from './CrewManagerView';
import { AngiLeadsCard } from './AngiLeadsCard';
import { Microsoft365Card } from './Microsoft365Card';
import { InstallAppCard } from './InstallAppCard';

export type ThemeMode = 'light' | 'dark';

interface SettingsViewProps {
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  mapConsentMode: MapConsentMode;
  onChangeMapConsent: (mode: MapConsentMode) => void;
  workspace: Workspace | null;
  technicians: Technician[];
  onUpdateWorkspace: (
    updates: Partial<
      Pick<
        Workspace,
        'companyName' | 'hqAddress' | 'hqLat' | 'hqLng' | 'hqPlaceId' | 'hqCoordsCachedAt' | 'hasHq'
      >
    >
  ) => Promise<void>;
  onCreateTech: (input: Omit<Technician, 'id' | 'ownerId'>) => Promise<void>;
  onUpdateTech: (
    techId: string,
    updates: Partial<Omit<Technician, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onDeleteTech: (techId: string) => Promise<void>;
}

const FREE_TIER_ROWS = [
  {
    feature: 'Cape Cod Interactive Map (Dynamic Maps)',
    tier: 'Essentials',
    freeMonthlyCap: '10,000 loads / mo',
    safeguard: 'Loads only after consent; Hide Map anytime',
  },
  {
    feature: 'Address Autocomplete & Verification',
    tier: 'Essentials',
    freeMonthlyCap: '10,000 calls / mo',
    safeguard: 'Session-tokenized; Essentials fields only',
  },
  {
    feature: 'Driving Route from HQ (Routes API)',
    tier: 'Essentials',
    freeMonthlyCap: '10,000 routes / mo',
    safeguard: 'Runs only on button click + free Maps link',
  },
  {
    feature: 'Embedded Street View Panorama',
    tier: 'Pro',
    freeMonthlyCap: '5,000 loads / mo',
    safeguard: 'Loads only on click; reuses viewer instance',
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  onChangeTheme,
  mapConsentMode,
  onChangeMapConsent,
  workspace,
  technicians,
  onUpdateWorkspace,
  onCreateTech,
  onUpdateTech,
  onDeleteTech,
}) => {
  const leadsCount = technicians.filter((t) => t.role === 'install').length;
  const helpersCount = technicians.filter((t) => t.role === 'helper').length;
  const emergencyCount = technicians.filter((t) => t.role === 'emergency').length;

  const consentStatusLabel =
    mapConsentMode === 'map_with_location'
      ? 'Interactive Map Enabled · Browser Location Shared'
      : mapConsentMode === 'map_only'
        ? 'Interactive Map Enabled · Location Sharing Off'
        : 'Map Not Loaded · Location Sharing Off';

  return (
    <div className="space-y-6">
      <Microsoft365Card onToast={() => undefined} />
      <AngiLeadsCard />
      <InstallAppCard />

      {/* Appearance & Dark Mode */}
      <section className="bg-white border border-blue-200 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-blue-700" />
              <h2 className="text-sm font-semibold text-blue-950">Appearance &amp; Theme</h2>
            </div>
            <p className="text-xs text-slate-600">
              Choose Light Mode for bright daylight dispatching or Dark Mode for low-glare viewing.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Color theme"
            className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-lg shrink-0 self-start sm:self-auto"
          >
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'light'}
              onClick={() => onChangeTheme('light')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                theme === 'light'
                  ? 'bg-blue-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light Mode</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'dark'}
              onClick={() => onChangeTheme('dark')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                theme === 'dark'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark Mode</span>
            </button>
          </div>
        </div>
      </section>

      {/* Google Maps Privacy, Terms & Free-Tier Safeguards */}
      <section className="bg-white border border-blue-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
              <h2 className="text-sm font-semibold text-blue-950">
                Maps Privacy, Terms &amp; Free-Tier Safeguards
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              Control your browser location sharing, review free monthly Google Maps caps, and stay compliant with Terms of Service.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {mapConsentMode === 'map_with_location' && (
              <button
                type="button"
                onClick={() => onChangeMapConsent('map_only')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md whitespace-nowrap transition-colors cursor-pointer"
              >
                <LocateOff className="w-3.5 h-3.5" />
                <span>Stop Sharing Location</span>
              </button>
            )}
            {mapConsentMode !== 'unset' && (
              <button
                type="button"
                onClick={() => onChangeMapConsent('unset')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Map Consent</span>
              </button>
            )}
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Current Consent State */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              {mapConsentMode === 'map_with_location' ? (
                <LocateFixed className="w-4 h-4 text-blue-600 shrink-0" />
              ) : (
                <LocateOff className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span className="font-semibold text-slate-900">{consentStatusLabel}</span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              Coordinate cache window: {COORDS_CACHE_MAX_DAYS} days (Place IDs stored permanently)
            </span>
          </div>

          {/* Free Monthly Limits Breakdown */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2 pr-4">Map Feature</th>
                  <th className="py-2 pr-4">Tier</th>
                  <th className="py-2 pr-4">Free Monthly Cap</th>
                  <th className="py-2">Built-In Safeguard</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {FREE_TIER_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">{row.feature}</td>
                    <td className="py-2.5 pr-4 text-slate-600 whitespace-nowrap">{row.tier}</td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums font-semibold text-blue-700 whitespace-nowrap">
                      {row.freeMonthlyCap}
                    </td>
                    <td className="py-2.5 text-slate-600">{row.safeguard}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Billing & Key Security Checklist */}
          <div className="pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-600 leading-relaxed">
            <p>
              <strong className="text-slate-900">No surprise charges:</strong> With the default free AI Studio demo key, usage is hard-capped automatically and never bills a credit card. If you later connect your own Google Cloud project, restrict your browser API key to this app&apos;s URL via HTTP referrer restrictions and add a monthly billing budget alert in Google Cloud Console.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[11px]">
              <a
                href={GOOGLE_MAPS_TERMS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <span>Google Maps End User Terms</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={GOOGLE_PRIVACY_POLICY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <span>Google Privacy Policy</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={GOOGLE_MAPS_PLATFORM_TERMS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <span>Maps Platform Terms</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={GOOGLE_MAPS_PRICING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <span>Official Pricing &amp; Free Caps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Crew & Skills Management */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-bold text-blue-950">Crew &amp; Skills</h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {leadsCount} Leads · {helpersCount} Helpers · {emergencyCount} Emergency
          </span>
        </div>

        <CrewManagerView
          workspace={workspace}
          technicians={technicians}
          onUpdateWorkspace={onUpdateWorkspace}
          onCreateTech={onCreateTech}
          onUpdateTech={onUpdateTech}
          onDeleteTech={onDeleteTech}
        />
      </section>
    </div>
  );
};
