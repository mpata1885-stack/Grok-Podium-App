import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, ClipboardList, Link2, Menu, X } from 'lucide-react';
import type { AppUser } from './dataClient';
import { DEFAULT_COMPANY_NAME } from './dataClient';
import { EstimateBuilder } from './components/EstimateBuilder';
import { EstimatesListView } from './components/EstimatesListView';
import { PodiumIntegrationPanel } from './components/PodiumIntegrationPanel';
import { PricebookView } from './components/PricebookView';
import type { HvacEstimate } from './types/estimates';

const APP_LOGO_URL = '/assets/aistudio/Gemini_Generated_Image_ihibpjihibpjihib_39d0fe7d.jpg';

type NavSection = 'estimates' | 'pricebook' | 'podium';

interface EstimateWorkspaceProps {
  user: AppUser;
}

export const EstimateWorkspace: React.FC<EstimateWorkspaceProps> = ({ user }) => {
  const [activeNav, setActiveNav] = useState<NavSection>('estimates');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeEstimate, setActiveEstimate] = useState<HvacEstimate | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const podium = params.get('podium');
    if (!podium) return;
    setActiveNav('podium');
    if (podium === 'connected') {
      showToast('Podium connected. Webhook registration completed.');
    } else if (podium === 'connected_webhook_pending') {
      showToast('Podium connected. Webhook registration needs attention.');
    } else if (podium === 'error') {
      showToast(`Podium connection failed: ${params.get('reason') || 'OAuth did not complete.'}`);
    }
    params.delete('podium');
    params.delete('reason');
    const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', next);
  }, [showToast]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m365 = params.get('m365');
    if (!m365) return;
    setActiveNav('podium');
    if (m365 === 'connected') {
      showToast('Microsoft 365 connected. Estimates can now be emailed from Outlook.');
    } else if (m365 === 'error') {
      showToast(`Microsoft 365 connection failed: ${params.get('reason') || 'OAuth did not complete.'}`);
    }
    params.delete('m365');
    params.delete('reason');
    const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', next);
  }, [showToast]);

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
    { id: 'estimates', label: 'Estimates', icon: <ClipboardList className="w-4 h-4" /> },
    { id: 'pricebook', label: 'Pricebook', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'podium', label: 'Podium / Integrations', icon: <Link2 className="w-4 h-4" /> },
  ];

  const heading =
    activeNav === 'pricebook'
      ? 'HVAC Pricebook'
      : activeNav === 'podium'
        ? 'Podium / Integrations'
        : activeEstimate
          ? `${activeEstimate.estimateNumber} Builder`
          : 'Good / Better / Best Estimates';

  const logo = (
    <div className="w-9 h-9 rounded-lg overflow-hidden border border-slate-300/90 bg-[#E6E5E3] shrink-0 flex items-center justify-center">
      {imgFailed ? (
        <span className="text-xs font-bold tracking-tight text-blue-700">MM</span>
      ) : (
        <img
          src={APP_LOGO_URL}
          alt="Monomoy Mechanical logo"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover scale-[1.28]"
        />
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#EEF6F1]">
      <aside className="hidden md:flex md:flex-col w-60 bg-gradient-to-b from-blue-900 via-blue-900 to-blue-950 text-blue-50 border-r border-blue-950/60 shrink-0">
        <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
          <div className="w-1/2 bg-emerald-400" />
          <div className="w-1/2 bg-brand-orange-500" />
        </div>
        <div className="h-14 flex items-center px-4 gap-2.5 border-b border-blue-800/80">
          {logo}
          <span className="text-sm font-bold tracking-tight text-white truncate">{DEFAULT_COMPANY_NAME}</span>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveNav(item.id);
                if (item.id !== 'estimates') setActiveEstimate(null);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-md cursor-pointer ${
                activeNav === item.id
                  ? 'bg-blue-600 text-white shadow-xs ring-1 ring-inset ring-emerald-300/35'
                  : 'text-blue-100/85 hover:bg-blue-800/75 hover:text-white'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
        <div className="p-3 border-t border-blue-800/80">
          <div className="text-xs font-semibold text-white truncate">{user.displayName || 'Matt'}</div>
          <div className="text-[11px] text-blue-200/75 truncate">{user.email}</div>
        </div>
      </aside>

      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-blue-950/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-64 bg-gradient-to-b from-blue-900 to-blue-950 text-blue-50 h-full border-r border-blue-800 flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-blue-800/80">
              <div className="flex items-center gap-2.5 min-w-0">
                {logo}
                <span className="text-sm font-bold text-white truncate">{DEFAULT_COMPANY_NAME}</span>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-blue-200 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.id);
                    setActiveEstimate(null);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-semibold rounded-md cursor-pointer ${
                    activeNav === item.id ? 'bg-blue-600 text-white' : 'text-blue-100/85 hover:bg-blue-800/75'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </nav>
          </div>
        </div>
      ) : null}

      <div className="flex-1 flex flex-col min-w-0">
        <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
          <div className="w-1/2 bg-blue-500" />
          <div className="w-1/2 bg-brand-orange-500" />
        </div>
        <header className="min-h-14 bg-white border-b border-blue-200/80 px-3 sm:px-4 lg:px-6 py-2 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden p-1.5 text-blue-800 hover:bg-blue-50 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="md:hidden">{logo}</div>
            <h1 className="text-sm sm:text-base font-bold text-blue-950 truncate">{heading}</h1>
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {activeNav === 'estimates' && !activeEstimate ? (
            <EstimatesListView
              onOpen={setActiveEstimate}
              onToast={showToast}
              onOpenIntegrations={() => {
                setActiveEstimate(null);
                setActiveNav('podium');
              }}
            />
          ) : null}
          {activeNav === 'estimates' && activeEstimate ? (
            <EstimateBuilder
              estimate={activeEstimate}
              onBack={() => setActiveEstimate(null)}
              onSaved={setActiveEstimate}
              onToast={showToast}
              onOpenIntegrations={() => {
                setActiveEstimate(null);
                setActiveNav('podium');
              }}
            />
          ) : null}
          {activeNav === 'pricebook' ? <PricebookView onToast={showToast} /> : null}
          {activeNav === 'podium' ? (
            <PodiumIntegrationPanel open variant="page" onClose={() => undefined} onToast={showToast} />
          ) : null}
        </main>
      </div>

      {toast ? (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-blue-900 text-white text-xs font-medium px-4 py-2.5 rounded-md shadow-lg border border-blue-700"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
};
