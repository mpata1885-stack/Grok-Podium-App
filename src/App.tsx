import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  BadgeDollarSign,
  BookOpen,
  Calendar,
  CalendarRange,
  ChevronDown,
  ClipboardList,
  Droplets,
  Inbox,
  Leaf,
  Loader2,
  Link2,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  copyLeadPhotosToJob,
  createInstallJob,
  createPlumbingLead,
  createSalesLead,
  createTechnician,
  DEFAULT_COMPANY_NAME,
  ensureWorkspaceAndRoster,
  fetchEstimate,
  fetchSessionUser,
  fetchWorkspaceSnapshot,
  WORKSPACE_REFRESH_EVENT,
  removeInstallJob,
  removePlumbingLead,
  removeSalesLead,
  removeTechnician,
  SHARED_WORKSPACE_ID,
  updateInstallJob,
  updatePlumbingLead,
  updateSalesLead,
  updateTechnician,
  updateWorkspaceProfile,
  type AppUser,
} from './dataClient';
import {
  INSTALL_JOB_PRESETS,
  InstallJob,
  PlumbingLead,
  SalesLead,
  SalesLeadEstimate,
  Technician,
  Workspace,
} from './types/hvac';
import { addDays, findBestInstallRecommendation, hasEstimateDeposit, toDateString } from './utils/scheduling';
import { jobHasMassSaveDiscount } from './utils/massSave';
import { extractEstimateNumberFromUrl } from './utils/leadParser';
import {
  DEFAULT_SHOP_HQ_ADDRESS,
  GOOGLE_MAPS_TERMS_URL,
  GOOGLE_PRIVACY_POLICY_URL,
  isCoordsCacheExpired,
  MapConsentMode,
  readMapConsentMode,
  refreshPlaceById,
  resolveAddressText,
  searchNearbySampleSites,
  writeMapConsentMode,
} from './hooks/useMapsServices';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewDashboard } from './components/OverviewDashboard';
import { InstallBoardView } from './components/InstallBoardView';
import { SoldEstimatesView } from './components/SoldEstimatesView';
import { SalesCrmView } from './components/SalesCrmView';
import { ThirdPartyLeadsView } from './components/ThirdPartyLeadsView';
import { PlumbingView } from './components/PlumbingView';
import { MassSaveView } from './components/MassSaveView';
import { isJasonsCompletedSale, JasonsSalesView } from './components/JasonsSalesView';
import { JasonsScheduleView } from './components/JasonsScheduleView';
import { SettingsView, ThemeMode } from './components/SettingsView';
import { PodiumIntakeView } from './components/ServiceTitanIntakeView';
import { DispatchChatView } from './components/DispatchChatView';
import { DrawerMode, JobDrawerModal } from './components/JobDrawerModal';
import { StreetViewModal, StreetViewTarget } from './components/StreetViewModal';
import { LeadPhotosModal, PhotoModalTarget } from './components/LeadPhotosModal';
import { PodiumIntegrationPanel } from './components/PodiumIntegrationPanel';
import { EstimateBuilder } from './components/EstimateBuilder';
import { EstimatesListView } from './components/EstimatesListView';
import { PricebookView } from './components/PricebookView';
import { PublicEstimatePage } from './components/PublicEstimatePage';
import { AppLogo } from './components/AppLogo';
import type { HvacEstimate } from './types/estimates';
import {
  inAppEstimateListPath,
  inAppEstimatePath,
  isInAppEstimatesPath,
  readInAppEstimateId,
  readPublicEstimateToken,
} from './utils/estimateUrls';
import { navFromPath, pathForNav } from './utils/appRoutes';
import {
  ESTIMATES_NAV_IDS,
  INSTALLS_NAV_IDS,
  MORE_NAV_IDS,
  isEstimatesGroupOpen,
  isInstallsGroupOpen,
  isMoreGroupOpen,
  type SidebarNavSection,
} from './utils/sidebarNav';
import { countOpenSalesCrmLeads, countOpenThirdPartyLeads } from './utils/thirdPartyLeads';
import {
  buildInstallJobFromJasonImport,
  JASON_PAST_SALES_IMPORT_KEY,
  JASON_PAST_SALES_IMPORT_ROWS,
  normalizeJasonCustomerName,
} from './data/jasonPastSalesImport';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

type NavSection = SidebarNavSection;

type NavItem = { id: NavSection; label: string; icon: React.ReactNode; count?: number };
type NavGroup = { id: string; label?: string; collapsible?: boolean; items: NavItem[] };

const AppLogoMark: React.FC<{ size?: 'sm' | 'md' | 'lg' }> = ({ size = 'md' }) => {
  if (size === 'sm') {
    return (
      <div className="rounded-md bg-white p-0.5 shrink-0">
        <AppLogo variant="mark" className="h-8 w-8 object-contain" />
      </div>
    );
  }

  return (
    <div className="rounded-md bg-white px-1.5 py-1 shrink-0">
      <AppLogo className={size === 'lg' ? 'h-24 w-auto object-contain' : 'h-20 w-auto object-contain'} />
    </div>
  );
};

interface DispatchWorkspaceProps {
  user: AppUser;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onSignOut: () => Promise<void>;
  onSwitchAccount: () => Promise<void>;
}

const DispatchWorkspace: React.FC<DispatchWorkspaceProps> = ({
  user,
  theme,
  onChangeTheme,
}) => {
  const placesLib = useMapsLibrary('places');

  const [activeNav, setActiveNav] = useState<NavSection>(() =>
    typeof window !== 'undefined' ? navFromPath(window.location.pathname) : 'overview'
  );
  const [activeEstimate, setActiveEstimate] = useState<HvacEstimate | null>(null);
  const [openingEstimate, setOpeningEstimate] = useState(() =>
    Boolean(typeof window !== 'undefined' && readInAppEstimateId(window.location.pathname))
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('dispatchflow_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [estimatesNavOpen, setEstimatesNavOpen] = useState(true);
  const [installsNavOpen, setInstallsNavOpen] = useState(true);
  const [moreNavOpen, setMoreNavOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(toDateString(new Date()));
  const [mapConsentMode, setMapConsentMode] = useState<MapConsentMode>(() => readMapConsentMode());

  const handleChangeMapConsent = useCallback((nextMode: MapConsentMode) => {
    setMapConsentMode(nextMode);
    writeMapConsentMode(nextMode);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('dispatchflow_sidebar_collapsed', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [installJobs, setInstallJobs] = useState<InstallJob[]>([]);
  const [installJobsLoaded, setInstallJobsLoaded] = useState(false);
  const [salesLeads, setSalesLeads] = useState<SalesLead[]>([]);
  const [plumbingLeads, setPlumbingLeads] = useState<PlumbingLead[]>([]);
  const [initializing, setInitializing] = useState(true);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [populatingSamples, setPopulatingSamples] = useState(false);
  const autoHqResolvedRef = useRef(false);
  const jasonImportAttemptedRef = useRef(false);

  const [drawerMode, setDrawerMode] = useState<DrawerMode | null>(null);
  const [streetViewTarget, setStreetViewTarget] = useState<StreetViewTarget | null>(null);
  const [photoModalTarget, setPhotoModalTarget] = useState<PhotoModalTarget | null>(null);
  const [podiumPanelOpen, setPodiumPanelOpen] = useState(false);
  const [intakeTargetJobId, setIntakeTargetJobId] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);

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
    setActiveEstimate(null);
    if (podium === 'connected') {
      showToast('Podium connected. Webhook registration completed.');
    } else if (podium === 'connected_webhook_pending') {
      showToast('Podium connected. Webhook registration needs attention.');
    } else if (podium === 'error') {
      const reason = params.get('reason') || 'OAuth did not complete.';
      showToast(`Podium connection failed: ${reason}`);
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
    setActiveEstimate(null);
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

  const writeAppLocation = useCallback((nextPath: string, mode: 'push' | 'replace' = 'push') => {
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const next = `${nextPath}${window.location.search}${window.location.hash}`;
    if (current === next) return;
    if (mode === 'replace') {
      window.history.replaceState({}, '', next);
      return;
    }
    window.history.pushState({}, '', next);
  }, []);

  const writeEstimateLocation = useCallback((estimateId: string, mode: 'push' | 'replace' = 'push') => {
    writeAppLocation(estimateId ? inAppEstimatePath(estimateId) : inAppEstimateListPath(), mode);
  }, [writeAppLocation]);

  const writeNavLocation = useCallback((id: NavSection, mode: 'push' | 'replace' = 'push') => {
    writeAppLocation(pathForNav(id), mode);
  }, [writeAppLocation]);

  const openEstimate = useCallback(
    (estimate: HvacEstimate) => {
      setActiveNav('estimates');
      setActiveEstimate(estimate);
      setOpeningEstimate(false);
      writeEstimateLocation(estimate.id);
    },
    [writeEstimateLocation]
  );

  const closeEstimate = useCallback(() => {
    setActiveEstimate(null);
    setOpeningEstimate(false);
    if (isInAppEstimatesPath(window.location.pathname) || readInAppEstimateId(window.location.pathname)) {
      writeEstimateLocation('');
    }
  }, [writeEstimateLocation]);

  const syncEstimateFromLocation = useCallback(async () => {
    const pathname = window.location.pathname;
    if (!isInAppEstimatesPath(pathname)) {
      setOpeningEstimate(false);
      setActiveEstimate(null);
      return;
    }
    const estimateId = readInAppEstimateId(pathname);
    setActiveNav('estimates');
    if (!estimateId) {
      setActiveEstimate(null);
      setOpeningEstimate(false);
      return;
    }
    setOpeningEstimate(true);
    try {
      const estimate = await fetchEstimate(estimateId);
      setActiveEstimate(estimate);
    } catch {
      setActiveEstimate(null);
      showToast('That estimate could not be found.');
      writeEstimateLocation('', 'replace');
    } finally {
      setOpeningEstimate(false);
    }
  }, [showToast, writeEstimateLocation]);

  const syncNavFromLocation = useCallback(() => {
    const nextNav = navFromPath(window.location.pathname);
    setActiveNav(nextNav);
    if (nextNav === 'estimates') {
      void syncEstimateFromLocation();
      return;
    }
    setOpeningEstimate(false);
    setActiveEstimate(null);
  }, [syncEstimateFromLocation]);

  useEffect(() => {
    if (!isInAppEstimatesPath(window.location.pathname)) return;
    void syncEstimateFromLocation();
  }, [syncEstimateFromLocation]);

  useEffect(() => {
    const onPopState = () => {
      syncNavFromLocation();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [syncNavFromLocation]);

  // Bootstrap shared Monomoy Mechanical workspace from the independent server store
  useEffect(() => {
    let active = true;
    setWorkspaceError(null);
    setInitializing(true);
    setInstallJobsLoaded(false);

    const applySnapshot = async (bootstrap: boolean) => {
      try {
        if (bootstrap) {
          const { migratedJobsCount } = await ensureWorkspaceAndRoster(user.uid);
          if (!active) return;
          if (migratedJobsCount > 0) {
            showToast(
              `Merged ${migratedJobsCount} existing estimate${migratedJobsCount === 1 ? '' : 's'} into the shared Monomoy Mechanical workspace.`
            );
          }
        }
        const snap = await fetchWorkspaceSnapshot();
        if (!active) return;
        setWorkspace(snap.workspace);
        setTechnicians(snap.technicians);
        setInstallJobs(snap.installJobs);
        setSalesLeads(snap.salesLeads);
        setPlumbingLeads(snap.plumbingLeads);
        setInstallJobsLoaded(true);
        setInitializing(false);
        setWorkspaceError(null);
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Workspace load error:', err);
        setWorkspaceError(
          `Unable to load shared Monomoy Mechanical data (${msg}). Click Retry.`
        );
        setInitializing(false);
      }
    };

    void applySnapshot(true);
    const timer = window.setInterval(() => {
      void applySnapshot(false);
    }, 2500);
    const onWorkspaceRefresh = () => {
      void applySnapshot(false);
    };
    window.addEventListener(WORKSPACE_REFRESH_EVENT, onWorkspaceRefresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(WORKSPACE_REFRESH_EVENT, onWorkspaceRefresh);
    };
  }, [user.uid, showToast, retryKey]);

  // Resolve default Cape Cod Shop HQ (or refresh HQ coords if >30-day cache expired) only when map is active
  useEffect(() => {
    if (!workspace || !placesLib || autoHqResolvedRef.current || mapConsentMode === 'unset') return;
    const hqExpired = isCoordsCacheExpired(workspace.hqCoordsCachedAt);
    const needsHqResolution =
      !workspace.hasHq ||
      !workspace.hqAddress.trim() ||
      (workspace.hqLat === 0 && workspace.hqLng === 0) ||
      hqExpired;

    if (!needsHqResolution) return;
    autoHqResolvedRef.current = true;

    const targetAddress = workspace.hqAddress.trim() || DEFAULT_SHOP_HQ_ADDRESS;

    void (async () => {
      const resolved =
        (workspace.hqPlaceId ? await refreshPlaceById(placesLib, workspace.hqPlaceId) : null) ||
        (await resolveAddressText(placesLib, targetAddress)) ||
        (targetAddress === DEFAULT_SHOP_HQ_ADDRESS
          ? await resolveAddressText(placesLib, '21 Fruean Ave, South Yarmouth, MA 02664')
          : null);

      if (!resolved) {
        autoHqResolvedRef.current = false;
        return;
      }

      try {
        await updateWorkspaceProfile(SHARED_WORKSPACE_ID, {
          hqAddress: targetAddress,
          hqLat: resolved.lat,
          hqLng: resolved.lng,
          ...(resolved.placeId ? { hqPlaceId: resolved.placeId } : {}),
          hqCoordsCachedAt: resolved.cachedAt || new Date().toISOString(),
          hasHq: true,
        });
      } catch (err) {
        console.error('Failed auto-configuring default Shop HQ:', err);
        autoHqResolvedRef.current = false;
      }
    })();
  }, [workspace, placesLib, mapConsentMode]);

  // Self-retiring one-time sync for Jason's historical unpaid / pending-review sales
  useEffect(() => {
    if (
      !JASON_PAST_SALES_IMPORT_KEY ||
      JASON_PAST_SALES_IMPORT_ROWS.length === 0 ||
      !workspace ||
      !installJobsLoaded ||
      jasonImportAttemptedRef.current
    ) {
      return;
    }

    if (workspace.jasonPastSalesImportKey === JASON_PAST_SALES_IMPORT_KEY) {
      jasonImportAttemptedRef.current = true;
      return;
    }

    jasonImportAttemptedRef.current = true;

    void (async () => {
      try {
        const existingNames = new Set(
          installJobs
            .filter(isJasonsCompletedSale)
            .map((job) => normalizeJasonCustomerName(job.customerName))
            .filter(Boolean)
        );

        let importedCount = 0;
        let skippedCount = 0;

        for (const row of JASON_PAST_SALES_IMPORT_ROWS) {
          const normalized = normalizeJasonCustomerName(row.customerName);
          if (!normalized || existingNames.has(normalized)) {
            skippedCount += 1;
            continue;
          }
          await createInstallJob(user.uid, buildInstallJobFromJasonImport(row));
          importedCount += 1;
        }

        await updateWorkspaceProfile(SHARED_WORKSPACE_ID, {
          jasonPastSalesImportKey: JASON_PAST_SALES_IMPORT_KEY,
        });

        const skipText =
          skippedCount > 0
            ? ` (skipped ${skippedCount} existing customer${skippedCount === 1 ? '' : 's'})`
            : '';
        showToast(
          `Imported ${importedCount} Jason's Sales record${importedCount === 1 ? '' : 's'}${skipText}.`
        );
      } catch (err) {
        console.error("Failed one-time Jason's Sales import:", err);
        jasonImportAttemptedRef.current = false;
        showToast("Could not complete Jason's Sales import. Refresh to retry.");
      }
    })();
  }, [workspace, installJobsLoaded, installJobs, user.uid, showToast]);

  const installTechs = useMemo(
    () => technicians.filter((t) => t.role === 'install'),
    [technicians]
  );
  const installHelpers = useMemo(
    () => technicians.filter((t) => t.role === 'helper'),
    [technicians]
  );
  const emergencyTechs = useMemo(
    () => technicians.filter((t) => t.role === 'emergency'),
    [technicians]
  );

  // Populate realistic sample Cape Cod install jobs using 100% live Google Maps Places API sites
  const handlePopulateSampleJobs = async () => {
    if (!placesLib || !workspace?.hasHq) {
      showToast('Set your Cape Cod Shop HQ address first.');
      return;
    }

    setPopulatingSamples(true);
    try {
      const sites = await searchNearbySampleSites(
        placesLib,
        { lat: workspace.hqLat, lng: workspace.hqLng },
        workspace.hqAddress
      );

      if (sites.length < 4) {
        showToast('Could not fetch enough Cape Cod addresses from Google Places.');
        return;
      }

      const today = selectedDate;
      const createdInstalls: InstallJob[] = [];

      const sampleInstallDefs = [
        {
          preset: INSTALL_JOB_PRESETS[1],
          urgency: 'urgent' as const,
          startDate: today,
          scheduled: true,
          depositDate: today,
          depositAmount: 4500,
          isFinanced: false,
          soldBy: 'Jason',
          electrical: 'Yes' as const,
          gotUtilities: 'Yes' as const,
          saleAmount: 14800,
          notes: 'Full tear-out, new gas furnace, and sheet metal trunk line.',
        },
        {
          preset: INSTALL_JOB_PRESETS[2],
          urgency: 'high' as const,
          startDate: today,
          scheduled: true,
          depositDate: today,
          depositAmount: 3500,
          isFinanced: false,
          soldBy: 'Matt',
          electrical: 'NA' as const,
          gotUtilities: 'Yes' as const,
          saleAmount: 11200,
          notes: 'Oil boiler swap with updated circulator pump and flue pipe.',
        },
        {
          preset: INSTALL_JOB_PRESETS[5],
          urgency: 'standard' as const,
          startDate: addDays(today, 2),
          scheduled: true,
          depositDate: '',
          depositAmount: 0,
          isFinanced: true,
          soldBy: 'Chris',
          electrical: 'Yes' as const,
          gotUtilities: 'Yes' as const,
          saleAmount: 16500,
          notes: 'Multi-zone hydronic gas boiler and manifold repipe.',
        },
        {
          preset: INSTALL_JOB_PRESETS[3],
          urgency: 'emergency' as const,
          startDate: '',
          scheduled: false,
          depositDate: today,
          depositAmount: 5000,
          isFinanced: false,
          soldBy: 'Dave',
          electrical: '?' as const,
          gotUtilities: 'No' as const,
          saleAmount: 15900,
          notes: 'Emergency no-heat oil-to-gas replacement — prioritize Emergency Install Tech crew.',
        },
      ];

      for (let i = 0; i < sampleInstallDefs.length; i++) {
        const def = sampleInstallDefs[i];
        const site = sites[i % sites.length];
        let assignedTechIds: string[] = [];
        let resolvedStart = def.startDate;

        if (def.scheduled) {
          const rec = findBestInstallRecommendation(
            [...installTechs, ...installHelpers, ...emergencyTechs],
            [...installJobs, ...createdInstalls],
            def.preset.requiredSkills,
            def.preset.defaultCrewSize,
            def.preset.defaultDays,
            def.startDate,
            undefined,
            def.urgency
          );
          if (rec) {
            assignedTechIds = rec.techIds;
            resolvedStart = rec.startDate;
          }
        }

        const payload: Omit<InstallJob, 'id' | 'ownerId'> = {
          customerName: `Cape Cod Install Site #${i + 1}`,
          customerPhone: `(508) 555-20${10 + i}`,
          address: site.address,
          lat: site.lat,
          lng: site.lng,
          ...(site.placeId ? { placeId: site.placeId } : {}),
          ...(site.cachedAt ? { coordsCachedAt: site.cachedAt } : {}),
          jobType: def.preset.jobType,
          requiredSkills: [...def.preset.requiredSkills],
          crewSize: def.preset.defaultCrewSize,
          durationDays: def.preset.defaultDays,
          urgency: def.urgency,
          status: def.scheduled && assignedTechIds.length > 0 ? 'scheduled' : 'unscheduled',
          startDate: def.scheduled && assignedTechIds.length > 0 ? resolvedStart : '',
          assignedTechIds,
          notes: def.notes,
          soldBy: def.soldBy,
          saleAmount: def.saleAmount,
          depositDate: def.depositDate,
          depositAmount: def.depositAmount,
          isFinanced: def.isFinanced,
          electrical: def.electrical,
          gotUtilities: def.gotUtilities,
        };

        const id = await createInstallJob(user.uid, payload);
        createdInstalls.push({ ...payload, id, ownerId: user.uid });
      }

      showToast('Populated sample Cape Cod install jobs.');
    } finally {
      setPopulatingSamples(false);
    }
  };

  const massSaveCount = useMemo(
    () => installJobs.filter((j) => jobHasMassSaveDiscount(j)).length,
    [installJobs]
  );

  const handleUpdateLead = useCallback(
    async (leadId: string, updates: Partial<Omit<SalesLead, 'id' | 'ownerId'>>) => {
      await updateSalesLead(SHARED_WORKSPACE_ID, leadId, updates);
      const quietKeys = new Set([
        'notes',
        'called',
        'texted',
        'voicemail',
        'emailed',
        'followUpDate',
        'leadTag',
        'isHot',
        'status',
        'hasMassSaveRebate',
        'massSaveRebateAmount',
        'photoCount',
      ]);
      const isQuietInlineUpdate = Object.keys(updates).every((k) => quietKeys.has(k));
      if (!isQuietInlineUpdate) {
        showToast('Sales lead updated.');
      }
    },
    [showToast]
  );

  const handleDeleteLead = useCallback(
    async (leadId: string) => {
      await removeSalesLead(SHARED_WORKSPACE_ID, leadId);
      showToast('Sales lead deleted.');
    },
    [showToast]
  );

  const handleCreatePlumbingLead = useCallback(
    async (data: Omit<PlumbingLead, 'id' | 'ownerId'>) => {
      await createPlumbingLead(user.uid, data);
      showToast(`Saved ${data.customerName} to Plumbing.`);
    },
    [user.uid, showToast]
  );

  const handleUpdatePlumbingLead = useCallback(
    async (
      leadId: string,
      updates: Partial<Omit<PlumbingLead, 'id' | 'ownerId'>>
    ) => {
      await updatePlumbingLead(SHARED_WORKSPACE_ID, leadId, updates);
      const quietKeys = new Set(['notes', 'neededByDate', 'status', 'isUrgent']);
      const isQuietInlineUpdate = Object.keys(updates).every((k) =>
        quietKeys.has(k)
      );
      if (!isQuietInlineUpdate) {
        showToast('Plumbing job updated.');
      }
    },
    [showToast]
  );

  const handleDeletePlumbingLead = useCallback(
    async (leadId: string) => {
      await removePlumbingLead(SHARED_WORKSPACE_ID, leadId);
      showToast('Plumbing job deleted.');
    },
    [showToast]
  );

  const handleConvertLeadToSoldEstimate = useCallback(
    async (lead: SalesLead, estimate?: SalesLeadEstimate) => {
      const normalizedLeadName = lead.customerName.trim().toLowerCase();
      // Only skip creating a placeholder if marking Sold WITHOUT a specific estimate and an untitled blank pending row already exists
      const existingBlankPendingJob = !estimate
        ? installJobs.find(
            (j) =>
              j.status !== 'cancelled' &&
              j.status !== 'completed' &&
              j.customerName.trim().toLowerCase() === normalizedLeadName &&
              j.jobType === 'Pending Estimate Import' &&
              !j.acceptedEquipment?.trim() &&
              !j.estimateNumber?.trim() &&
              (!j.saleAmount || j.saleAmount === 0)
          )
        : null;

      if (!existingBlankPendingJob) {
        let finalAddress = lead.address.trim() || 'Cape Cod, MA';
        let finalLat = lead.lat || 0;
        let finalLng = lead.lng || 0;
        if (finalLat === 0 && finalLng === 0 && placesLib && lead.address.trim()) {
          const resolved = await resolveAddressText(
            placesLib,
            lead.address.trim(),
            workspace?.hasHq
              ? { lat: workspace.hqLat, lng: workspace.hqLng }
              : undefined
          );
          if (resolved) {
            finalAddress = resolved.address;
            finalLat = resolved.lat;
            finalLng = resolved.lng;
          }
        }

        const resolvedEstimateNumber = estimate
          ? (estimate.estimateNumber || '').trim() ||
            extractEstimateNumberFromUrl(estimate.serviceTitanUrl || '')
          : '';
        const estimateMentionsMassSave = Boolean(
          estimate && /\bmass\s*-?\s*save\b/i.test(estimate.title || '')
        );
        const resolvedHasMassSave = Boolean(lead.hasMassSaveRebate) || estimateMentionsMassSave;
        const resolvedMassSaveAmount = estimateMentionsMassSave
          ? 0
          : lead.hasMassSaveRebate
            ? lead.massSaveRebateAmount || 0
            : 0;

        const newJobId = await createInstallJob(user.uid, {
          customerName: lead.customerName,
          customerPhone: lead.customerPhone,
          address: finalAddress,
          lat: finalLat,
          lng: finalLng,
          jobType: 'Pending Estimate Import',
          requiredSkills: [],
          crewSize: 2,
          durationDays: 0,
          urgency: 'standard',
          status: 'unscheduled',
          startDate: '',
          assignedTechIds: [],
          notes: '',
          estimateNumber: resolvedEstimateNumber,
          soldBy: lead.salesRep || '',
          soldDate: toDateString(new Date()),
          saleAmount: estimate ? estimate.amount || 0 : 0,
          serviceTitanUrl: estimate?.serviceTitanUrl || lead.estimatePageUrl || '',
          acceptedEquipment: estimate ? estimate.title || '' : '',
          hasMassSaveRebate: resolvedHasMassSave,
          massSaveRebateAmount: resolvedMassSaveAmount,
        });

        if (lead.id && (lead.photoCount || 0) > 0) {
          void copyLeadPhotosToJob(user.uid, lead.id, newJobId);
        }
      }

      if (lead.id) {
        const latestLead = salesLeads.find((l) => l.id === lead.id);
        const existingSoldIds = Array.from(
          new Set([
            ...(Array.isArray(latestLead?.soldEstimateIds) ? latestLead.soldEstimateIds : []),
            ...(Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : []),
          ])
        );
        const nextSoldIds =
          estimate?.id && !existingSoldIds.includes(estimate.id)
            ? [...existingSoldIds, estimate.id]
            : existingSoldIds;
        const needsStatusUpdate = (latestLead?.status || lead.status) !== 'won';
        const needsSoldIdsUpdate =
          nextSoldIds.length !==
          (Array.isArray(latestLead?.soldEstimateIds) ? latestLead.soldEstimateIds.length : 0);
        if (needsStatusUpdate || needsSoldIdsUpdate) {
          await updateSalesLead(SHARED_WORKSPACE_ID, lead.id, {
            ...(needsStatusUpdate ? { status: 'won' } : {}),
            ...(needsSoldIdsUpdate ? { soldEstimateIds: nextSoldIds } : {}),
          });
        }
      }
      showToast(
        estimate
          ? `Sold "${estimate.title}" for ${lead.customerName} — added to Pending Estimate Import on Install Schedule.`
          : existingBlankPendingJob
            ? `Marked ${lead.customerName} as Sold (already waiting in Pending Estimate Import on Install Schedule).`
            : `Marked ${lead.customerName} as Sold — added to Pending Estimate Import on Install Schedule.`
      );
    },
    [installJobs, salesLeads, placesLib, workspace, user.uid, showToast]
  );

  const handleUnsellLeadEstimate = useCallback(
    async (lead: SalesLead, estimate: SalesLeadEstimate) => {
      const normalizedLeadName = lead.customerName.trim().toLowerCase();
      const targetEstNum = (
        estimate.estimateNumber ||
        extractEstimateNumberFromUrl(estimate.serviceTitanUrl || '') ||
        ''
      )
        .trim()
        .toLowerCase();
      const targetTitle = (estimate.title || '').trim().toLowerCase();
      const targetUrl = (estimate.serviceTitanUrl || '').trim().toLowerCase();
      const targetAmount = typeof estimate.amount === 'number' ? estimate.amount : 0;

      // Remove matching Pending Estimate Import card if it hasn't been imported/scheduled yet
      const pendingCandidates = installJobs.filter(
        (j) =>
          j.status !== 'cancelled' &&
          j.status !== 'completed' &&
          !j.startDate.trim() &&
          j.jobType === 'Pending Estimate Import' &&
          j.customerName.trim().toLowerCase() === normalizedLeadName
      );

      let matchingPending: InstallJob | undefined;
      if (targetEstNum) {
        matchingPending = pendingCandidates.find(
          (j) => (j.estimateNumber || '').trim().toLowerCase() === targetEstNum
        );
      }
      if (!matchingPending && targetTitle && targetAmount > 0) {
        matchingPending = pendingCandidates.find(
          (j) =>
            (j.acceptedEquipment || '').trim().toLowerCase() === targetTitle &&
            typeof j.saleAmount === 'number' &&
            Math.abs(j.saleAmount - targetAmount) < 1
        );
      }
      if (!matchingPending && targetTitle) {
        matchingPending = pendingCandidates.find(
          (j) => (j.acceptedEquipment || '').trim().toLowerCase() === targetTitle
        );
      }
      if (!matchingPending && targetUrl) {
        matchingPending = pendingCandidates.find(
          (j) => (j.serviceTitanUrl || '').trim().toLowerCase() === targetUrl
        );
      }

      if (matchingPending) {
        await removeInstallJob(SHARED_WORKSPACE_ID, matchingPending.id);
      }

      if (lead.id) {
        const latestLead = salesLeads.find((l) => l.id === lead.id);
        const existingSoldIds = Array.from(
          new Set([
            ...(Array.isArray(latestLead?.soldEstimateIds) ? latestLead.soldEstimateIds : []),
            ...(Array.isArray(lead.soldEstimateIds) ? lead.soldEstimateIds : []),
          ])
        );
        const nextSoldIds = existingSoldIds.filter((id) => id !== estimate.id);
        const shouldReopen =
          nextSoldIds.length === 0 && (latestLead?.status || lead.status) === 'won';

        await updateSalesLead(SHARED_WORKSPACE_ID, lead.id, {
          soldEstimateIds: nextSoldIds,
          ...(shouldReopen ? { status: 'open' } : {}),
        });
      }

      showToast(
        matchingPending
          ? `Unsold "${estimate.title}" for ${lead.customerName} and removed it from Pending Estimate Import.`
          : `Unsold "${estimate.title}" for ${lead.customerName}.`
      );
    },
    [installJobs, salesLeads, showToast]
  );

  const navGroups: NavGroup[] = [
    {
      id: 'estimates',
      label: 'Estimates',
      collapsible: true,
      items: [
        {
          id: 'sales',
          label: 'Sales CRM',
          icon: <TrendingUp className="w-4 h-4" />,
          count: countOpenSalesCrmLeads(salesLeads),
        },
        {
          id: 'third_party',
          label: '3rd Party',
          icon: <Inbox className="w-4 h-4" />,
          count: countOpenThirdPartyLeads(salesLeads),
        },
        {
          id: 'jasons_sales',
          label: "Jason's Sales",
          icon: <BadgeDollarSign className="w-4 h-4" />,
          count: installJobs.filter((job) => isJasonsCompletedSale(job) && !job.jasonPaidInFull).length,
        },
        {
          id: 'jasons_schedule',
          label: "Jason's Schedule",
          icon: <Calendar className="w-4 h-4" />,
        },
      ],
    },
    {
      id: 'installs',
      label: 'Installs',
      collapsible: true,
      items: [
        {
          id: 'installs',
          label: 'Dispatch',
          icon: <CalendarRange className="w-4 h-4" />,
          count: installJobs.filter(
            (j) =>
              j.status !== 'completed' &&
              j.status !== 'cancelled' &&
              (Boolean(j.startDate.trim()) || hasEstimateDeposit(j))
          ).length,
        },
        {
          id: 'install_schedule',
          label: 'Install Schedule',
          icon: <ClipboardList className="w-4 h-4" />,
          count: installJobs.filter(
            (j) => j.status !== 'completed' && j.status !== 'scheduled' && j.status !== 'cancelled'
          ).length,
        },
      ],
    },
    {
      id: 'workspace',
      items: [
        {
          id: 'plumbing',
          label: 'Plumbing',
          icon: <Droplets className="w-4 h-4" />,
          count: plumbingLeads.filter((l) => l.status !== 'completed').length,
        },
        {
          id: 'chat',
          label: 'Mary Jane',
          icon: <MessageSquare className="w-4 h-4" />,
        },
      ],
    },
    {
      id: 'more',
      label: 'More',
      collapsible: true,
      items: [
        {
          id: 'estimates',
          label: 'Estimates',
          icon: <ClipboardList className="w-4 h-4" />,
        },
        {
          id: 'pricebook',
          label: 'Pricebook',
          icon: <BookOpen className="w-4 h-4" />,
        },
        {
          id: 'mass_save',
          label: 'Mass Save',
          icon: <Leaf className="w-4 h-4" />,
          count: massSaveCount,
        },
        {
          id: 'settings',
          label: 'Settings',
          icon: <Settings className="w-4 h-4" />,
        },
        {
          id: 'podium',
          label: 'Podium / Integrations',
          icon: <Link2 className="w-4 h-4" />,
        },
      ],
    },
  ];
  const isEstimatesSection = activeNav === 'estimates' || activeNav === 'pricebook' || activeNav === 'podium';
  const estimatesSectionActive = ESTIMATES_NAV_IDS.includes(activeNav);
  const installsSectionActive = INSTALLS_NAV_IDS.includes(activeNav);
  const moreSectionActive = MORE_NAV_IDS.includes(activeNav);
  const estimatesGroupOpen = isEstimatesGroupOpen(estimatesNavOpen, activeNav);
  const installsGroupOpen = isInstallsGroupOpen(installsNavOpen, activeNav);
  const moreGroupOpen = isMoreGroupOpen(moreNavOpen, activeNav);

  useEffect(() => {
    if (estimatesSectionActive) setEstimatesNavOpen(true);
  }, [estimatesSectionActive]);

  useEffect(() => {
    if (installsSectionActive) setInstallsNavOpen(true);
  }, [installsSectionActive]);

  useEffect(() => {
    if (moreSectionActive) setMoreNavOpen(true);
  }, [moreSectionActive]);

  const isNavGroupOpen = (group: NavGroup) => {
    if (!group.collapsible) return true;
    if (group.id === 'estimates') return estimatesGroupOpen;
    if (group.id === 'installs') return installsGroupOpen;
    if (group.id === 'more') return moreGroupOpen;
    return true;
  };

  const toggleNavGroup = (group: NavGroup) => {
    if (group.id === 'estimates') {
      if (estimatesSectionActive) return;
      setEstimatesNavOpen((open) => !open);
      return;
    }
    if (group.id === 'installs') {
      if (installsSectionActive) return;
      setInstallsNavOpen((open) => !open);
      return;
    }
    if (group.id === 'more') {
      if (moreSectionActive) return;
      setMoreNavOpen((open) => !open);
    }
  };

  const openNav = (id: NavSection) => {
    setActiveNav(id);
    setMobileMenuOpen(false);
    if (id !== 'estimates') {
      setActiveEstimate(null);
      setOpeningEstimate(false);
      writeNavLocation(id);
      return;
    }
    if (activeEstimate) {
      writeEstimateLocation(activeEstimate.id);
      return;
    }
    setOpeningEstimate(false);
    writeEstimateLocation('');
  };

  const sectionHeading: Record<NavSection, string> = {
    estimates: activeEstimate ? `${activeEstimate.estimateNumber} Builder` : 'Good / Better / Best Estimates',
    pricebook: 'HVAC Pricebook',
    podium: 'Podium / Integrations',
    overview: 'Cape Cod Install Overview & Live Map',
    installs: 'Dispatch — Multi-Day Crew Schedule',
    install_schedule: 'Install Schedule & Deposits',
    sales: 'Sales CRM — Leads & Unsold Estimates',
    third_party: '3rd Party — Angi & Scorpion Leads',
    plumbing: 'Plumbing — Podium Intake & Jobs',
    mass_save: 'Mass Save Discounts & Rebates',
    jasons_sales: "Jason's Sales",
    jasons_schedule: "Jason's Schedule",
    intake: 'Podium Sold-Estimate Intake',
    chat: 'Mary Jane',
    settings: 'Settings, Theme & Crew Roster',
  };

  return (
    <div className="h-full min-h-0 flex bg-[#E8F6FC]">
      {/* Desktop Fixed Sidebar — Expands to Full Menu or Collapses to Compact Icon Rail */}
      <aside
        className={`hidden md:flex md:flex-col bg-gradient-to-b from-blue-900 via-blue-900 to-blue-950 text-blue-50 border-r border-blue-950/60 shrink-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        {/* Dual-tone Monomoy Mechanical blue hairline */}
        <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
          <div className="w-1/2 bg-blue-400" />
          <div className="w-1/2 bg-blue-600" />
        </div>

        <div
          className={`flex items-center border-b border-blue-800/80 ${
            sidebarCollapsed ? 'h-14 justify-center px-2' : 'justify-between px-3 py-3 gap-2'
          }`}
        >
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => openNav('overview')}
              title="Go to Install Overview"
              aria-label="Go to Install Overview"
              className="cursor-pointer rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400/70"
            >
              <AppLogoMark size="sm" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => openNav('overview')}
                title="Go to Install Overview"
                aria-label="Go to Install Overview"
                className="flex items-center min-w-0 cursor-pointer rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400/70"
              >
                <AppLogoMark size="md" />
              </button>
              <button
                type="button"
                onClick={toggleSidebar}
                title="Collapse side menu"
                aria-label="Collapse side menu"
                className="p-1.5 text-blue-200/80 hover:text-white hover:bg-blue-800/70 rounded-md transition-colors cursor-pointer shrink-0"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        <nav className={`flex-1 overflow-y-auto ${sidebarCollapsed ? 'p-2 space-y-1.5' : 'p-3 space-y-3'}`}>
          {navGroups.map((group) => {
            const groupOpen = sidebarCollapsed || isNavGroupOpen(group);
            return (
              <div key={group.id} className={sidebarCollapsed ? 'space-y-1.5' : 'space-y-1'}>
                {!sidebarCollapsed && group.label && (
                  group.collapsible ? (
                    <button
                      type="button"
                      onClick={() => toggleNavGroup(group)}
                      aria-expanded={groupOpen}
                      aria-controls={`sidebar-${group.id}-nav`}
                      className="w-full flex items-center justify-between px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-blue-300/70 hover:text-blue-100 cursor-pointer"
                    >
                      <span>{group.label}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform duration-200 ${groupOpen ? '' : '-rotate-90'}`}
                      />
                    </button>
                  ) : (
                    <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-blue-300/70">
                      {group.label}
                    </div>
                  )
                )}
                <div
                  id={group.collapsible ? `sidebar-${group.id}-nav` : undefined}
                  inert={group.collapsible && !sidebarCollapsed && !groupOpen ? true : undefined}
                  aria-hidden={group.collapsible && !sidebarCollapsed && !groupOpen ? true : undefined}
                  className={
                    group.collapsible && !sidebarCollapsed
                      ? `grid transition-[grid-template-rows] duration-200 ease-out ${
                          groupOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                        }`
                      : undefined
                  }
                >
                  <div className={group.collapsible && !sidebarCollapsed ? 'overflow-hidden space-y-1' : sidebarCollapsed ? 'space-y-1.5' : 'space-y-1'}>
                    {group.items.map((item) => {
                      const active = activeNav === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => openNav(item.id)}
                          title={
                            sidebarCollapsed
                              ? item.count !== undefined
                                ? `${item.label} (${item.count})`
                                : item.label
                              : undefined
                          }
                          aria-label={item.label}
                          className={`w-full flex items-center rounded-md transition-colors cursor-pointer relative ${
                            sidebarCollapsed
                              ? 'justify-center p-2.5'
                              : 'justify-between px-3 py-2 text-xs font-semibold'
                          } ${
                            active
                              ? 'bg-blue-600 text-white shadow-xs ring-1 ring-inset ring-blue-300/35'
                              : 'text-blue-100/85 hover:bg-blue-800/75 hover:text-white'
                          }`}
                        >
                          {sidebarCollapsed ? (
                            <>
                              <span className={active ? 'text-blue-100' : 'text-blue-200/90'}>
                                {item.icon}
                              </span>
                              {item.count !== undefined && item.count > 0 && (
                                <span
                                  className={`absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-mono font-bold leading-[15px] text-center ${
                                    active
                                      ? 'bg-white text-blue-900'
                                      : 'bg-blue-800 text-blue-200 ring-1 ring-blue-700'
                                  }`}
                                >
                                  {item.count > 99 ? '99+' : item.count}
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <span className="flex items-center gap-2.5 whitespace-nowrap">
                                <span className={active ? 'text-blue-200' : 'text-blue-300/85'}>
                                  {item.icon}
                                </span>
                                <span>{item.label}</span>
                              </span>
                              {item.count !== undefined && (
                                <span
                                  className={`font-mono tabular-nums text-[11px] ${
                                    active ? 'text-blue-100 font-semibold' : 'text-blue-300/80'
                                  }`}
                                >
                                  {item.count}
                                </span>
                              )}
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </nav>

        {/* Crew Summary & Account Footer */}
        <div
          className={`border-t border-blue-800/80 bg-blue-950/40 ${
            sidebarCollapsed ? 'p-2 flex flex-col items-center gap-1.5' : 'p-3 space-y-2.5'
          }`}
        >
          {sidebarCollapsed ? (
            <>
              <button
                type="button"
                onClick={toggleSidebar}
                title="Expand side menu"
                aria-label="Expand side menu"
                className="p-2 text-blue-200/80 hover:text-white hover:bg-blue-800/70 rounded-md transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
              <div
                title={user.email || 'Signed in'}
                className="p-2 text-blue-200/80"
              >
                <span className="text-[10px] font-semibold">GB</span>
              </div>
            </>
          ) : (
            <>
              <div className="px-2 text-[11px] text-blue-200/85 font-mono tabular-nums">
                {installTechs.length} Leads · {installHelpers.length} Helpers · {emergencyTechs.length} Emergency
              </div>
              <div className="px-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {user.displayName || 'Dispatcher'}
                  </div>
                  <div className="text-[11px] text-blue-200/75 truncate">{user.email}</div>
                </div>
                <span className="text-[10px] font-semibold text-blue-200/80">Admin</span>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-blue-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 bg-gradient-to-b from-blue-900 to-blue-950 text-blue-50 h-full border-r border-blue-800 flex flex-col z-10">
            <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
              <div className="w-1/2 bg-blue-400" />
              <div className="w-1/2 bg-blue-600" />
            </div>
            <div className="px-4 py-3 flex items-center justify-between border-b border-blue-800/80">
              <button
                type="button"
                onClick={() => openNav('overview')}
                title="Go to Install Overview"
                aria-label="Go to Install Overview"
                className="flex items-center min-w-0 cursor-pointer rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400/70"
              >
                <AppLogoMark size="md" />
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-blue-200 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-3">
              {navGroups.map((group) => {
                const groupOpen = isNavGroupOpen(group);
                return (
                  <div key={group.id} className="space-y-1">
                    {group.label ? (
                      group.collapsible ? (
                        <button
                          type="button"
                          onClick={() => toggleNavGroup(group)}
                          aria-expanded={groupOpen}
                          aria-controls={`mobile-${group.id}-nav`}
                          className="w-full flex items-center justify-between px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-blue-300/70 hover:text-blue-100 cursor-pointer"
                        >
                          <span>{group.label}</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-200 ${groupOpen ? '' : '-rotate-90'}`}
                          />
                        </button>
                      ) : (
                        <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-blue-300/70">
                          {group.label}
                        </div>
                      )
                    ) : null}
                    <div
                      id={group.collapsible ? `mobile-${group.id}-nav` : undefined}
                      inert={group.collapsible && !groupOpen ? true : undefined}
                      aria-hidden={group.collapsible && !groupOpen ? true : undefined}
                      className={
                        group.collapsible
                          ? `grid transition-[grid-template-rows] duration-200 ease-out ${
                              groupOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                            }`
                          : undefined
                      }
                    >
                      <div className={group.collapsible ? 'overflow-hidden space-y-1' : 'space-y-1'}>
                        {group.items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              openNav(item.id);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-md cursor-pointer ${
                              activeNav === item.id
                                ? 'bg-blue-600 text-white'
                                : 'text-blue-100/85 hover:bg-blue-800/75 hover:text-white'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              {item.icon}
                              <span>{item.label}</span>
                            </span>
                            {item.count !== undefined && (
                              <span className="font-mono text-xs text-blue-200/80">{item.count}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </nav>
            <div className="p-4 border-t border-blue-800/80 space-y-2">
              {user.email && (
                <div className="text-[11px] text-blue-200/85 truncate px-1">{user.email}</div>
              )}
              <div className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-blue-50 bg-blue-800/60 border border-blue-700 rounded-md">
                Signed in with Grok Build
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean Single-Row Top Header Bar with subtle dual-tone HVAC accent trim */}
        <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
          <div className="w-1/2 bg-blue-500" />
          <div className="w-1/2 bg-blue-600" />
        </div>
        <header className="min-h-14 bg-white border-b border-blue-200/80 px-3 sm:px-4 lg:px-6 py-2 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden p-1.5 text-blue-800 hover:bg-blue-50 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? 'Expand side menu' : 'Collapse side menu'}
              aria-label={sidebarCollapsed ? 'Expand side menu' : 'Collapse side menu'}
              className="hidden md:inline-flex items-center justify-center p-1.5 text-blue-800 hover:bg-blue-50 border border-blue-200/80 rounded-md transition-colors cursor-pointer shrink-0"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => openNav('overview')}
              title="Go to Install Overview"
              aria-label="Go to Install Overview"
              className="md:hidden cursor-pointer rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400/70"
            >
              <AppLogoMark size="sm" />
            </button>
            <h1 className="text-sm sm:text-base font-bold text-blue-950 truncate">
              {sectionHeading[activeNav]}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {user.email && (
              <div
                title={`Signed in as ${user.email}`}
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-md max-w-[220px]"
              >
                <span className="truncate">{user.email}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setMoreNavOpen(true);
                setPodiumPanelOpen(true);
              }}
              aria-label="Podium"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Podium</span>
            </button>
            {activeNav !== 'intake' && (
              <button
                type="button"
                onClick={() => {
                  setIntakeTargetJobId('');
                  openNav('intake');
                }}
                aria-label="Import Estimate"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Inbox className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Import Estimate</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setDrawerMode({})}
              aria-label="New Install Job"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white bg-brand-orange-600 hover:bg-brand-orange-700 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden md:inline">New Install Job</span>
            </button>
          </div>
        </header>

        {/* Active View Canvas */}
        <main
          className={`flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto ${
            activeNav === 'jasons_schedule'
              ? 'overflow-hidden flex flex-col min-h-0'
              : 'overflow-y-auto'
          }`}
        >
          {workspaceError && (
            <div
              role="alert"
              className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900"
            >
              <span className="font-medium">{workspaceError}</span>
              <button
                type="button"
                onClick={() => setRetryKey((k) => k + 1)}
                className="px-3 py-1.5 font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                Retry Sync
              </button>
            </div>
          )}
          {isEstimatesSection ? (
            <>
              {activeNav === 'estimates' && openingEstimate ? (
                <div className="h-40 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                  Opening estimate...
                </div>
              ) : null}
              {activeNav === 'estimates' && !openingEstimate && !activeEstimate ? (
                <EstimatesListView
                  onOpen={openEstimate}
                  onToast={showToast}
                  onOpenIntegrations={() => openNav('podium')}
                />
              ) : null}
              {activeNav === 'estimates' && !openingEstimate && activeEstimate ? (
                <EstimateBuilder
                  estimate={activeEstimate}
                  onBack={closeEstimate}
                  onSaved={setActiveEstimate}
                  onToast={showToast}
                  onOpenIntegrations={() => openNav('podium')}
                />
              ) : null}
              {activeNav === 'pricebook' ? <PricebookView onToast={showToast} /> : null}
              {activeNav === 'podium' ? (
                <PodiumIntegrationPanel open variant="page" onClose={() => undefined} onToast={showToast} />
              ) : null}
            </>
          ) : initializing ? (
            <div className="h-64 flex items-center justify-center gap-2.5 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
              <span>Loading crew roster and install schedules...</span>
            </div>
          ) : (
            <>
              {activeNav === 'overview' && (
                <OverviewDashboard
                  workspace={workspace}
                  technicians={technicians}
                  installJobs={installJobs}
                  salesLeads={salesLeads}
                  plumbingLeads={plumbingLeads}
                  selectedDate={selectedDate}
                  onDateChange={setSelectedDate}
                  onPopulateSampleJobs={handlePopulateSampleJobs}
                  populatingSamples={populatingSamples}
                  onOpenSoldEstimates={() => openNav('install_schedule')}
                  onOpenCrew={() => openNav('settings')}
                  onEditInstall={(job) => setDrawerMode({ job })}
                  onOpenStreetView={setStreetViewTarget}
                  onOpenPhotos={setPhotoModalTarget}
                  mapConsentMode={mapConsentMode}
                  onChangeMapConsent={handleChangeMapConsent}
                  onPersistJobCoords={async (jobId, coords) => {
                    await updateInstallJob(SHARED_WORKSPACE_ID, jobId, {
                      address: coords.address,
                      lat: coords.lat,
                      lng: coords.lng,
                      ...(coords.placeId ? { placeId: coords.placeId } : {}),
                      coordsCachedAt: coords.coordsCachedAt,
                    });
                  }}
                />
              )}

              {activeNav === 'installs' && (
                <InstallBoardView
                  technicians={technicians}
                  installJobs={installJobs}
                  salesLeads={salesLeads}
                  plumbingLeads={plumbingLeads}
                  onOpenNewInstall={(defaultDate) => setDrawerMode({ defaultDate })}
                  onOpenSoldEstimates={() => openNav('install_schedule')}
                  onEditInstall={(job) => setDrawerMode({ job })}
                  onQuickAssignInstall={async (job, startDate, assignedTechIds) => {
                    await updateInstallJob(SHARED_WORKSPACE_ID, job.id, {
                      startDate,
                      assignedTechIds,
                      status: 'scheduled',
                    });
                    showToast(`Scheduled ${job.customerName} starting ${startDate}.`);
                  }}
                  onOpenStreetView={setStreetViewTarget}
                />
              )}

              {activeNav === 'install_schedule' && (
                <SoldEstimatesView
                  technicians={technicians}
                  installJobs={installJobs}
                  salesLeads={salesLeads}
                  plumbingLeads={plumbingLeads}
                  onUpdateLead={handleUpdateLead}
                  onUpdatePlumbingLead={handleUpdatePlumbingLead}
                  onEditInstall={(job) => setDrawerMode({ job })}
                  onImportEstimateForJob={(job) => {
                    setIntakeTargetJobId(job.id);
                    openNav('intake');
                  }}
                  onQuickAssignInstall={async (job, startDate, assignedTechIds) => {
                    await updateInstallJob(SHARED_WORKSPACE_ID, job.id, {
                      startDate,
                      assignedTechIds,
                      status: 'scheduled',
                    });
                    showToast(`Scheduled ${job.customerName} starting ${startDate}.`);
                  }}
                  onMarkCompleted={async (job) => {
                    await updateInstallJob(SHARED_WORKSPACE_ID, job.id, { status: 'completed' });
                    showToast(`Moved ${job.customerName} to Completed Installs.`);
                  }}
                  onRestoreJob={async (job) => {
                    const nextStatus = job.startDate.trim() ? 'scheduled' : 'unscheduled';
                    await updateInstallJob(SHARED_WORKSPACE_ID, job.id, { status: nextStatus });
                    showToast(`Restored ${job.customerName} to active pipeline.`);
                  }}
                  onUpdateJob={async (jobId, updates) => {
                    try {
                      await updateInstallJob(SHARED_WORKSPACE_ID, jobId, updates);
                    } catch (err) {
                      showToast(
                        `Could not save change: ${err instanceof Error ? err.message : 'Unknown error'}`
                      );
                    }
                  }}
                  onOpenStreetView={setStreetViewTarget}
                />
              )}

              {activeNav === 'third_party' && (
                <ThirdPartyLeadsView
                  salesLeads={salesLeads}
                  onUpdateLead={handleUpdateLead}
                  onToast={showToast}
                />
              )}

              {activeNav === 'sales' && (
                <SalesCrmView
                  workspace={workspace}
                  salesLeads={salesLeads}
                  installJobs={installJobs}
                  plumbingLeads={plumbingLeads}
                  onUpdateJob={async (jobId, updates) => {
                    await updateInstallJob(SHARED_WORKSPACE_ID, jobId, updates);
                  }}
                  onUpdatePlumbingLead={handleUpdatePlumbingLead}
                  getIdToken={() => user.getIdToken()}
                  onCreateLead={async (data) => {
                    await createSalesLead(user.uid, data);
                    showToast(`Saved ${data.customerName} to Sales CRM.`);
                  }}
                  onUpdateLead={handleUpdateLead}
                  onDeleteLead={handleDeleteLead}
                  onConvertLeadToSoldEstimate={handleConvertLeadToSoldEstimate}
                  onUnsellLeadEstimate={handleUnsellLeadEstimate}
                  onOpenStreetView={setStreetViewTarget}
                  onOpenPhotos={setPhotoModalTarget}
                />
              )}

              {activeNav === 'plumbing' && (
                <PlumbingView
                  workspace={workspace}
                  plumbingLeads={plumbingLeads}
                  salesLeads={salesLeads}
                  installJobs={installJobs}
                  getIdToken={() => user.getIdToken()}
                  onCreateLead={handleCreatePlumbingLead}
                  onUpdateLead={handleUpdatePlumbingLead}
                  onDeleteLead={handleDeletePlumbingLead}
                  onOpenStreetView={setStreetViewTarget}
                />
              )}

              {activeNav === 'mass_save' && (
                <MassSaveView
                  installJobs={installJobs}
                  onEditInstall={(job) => setDrawerMode({ job })}
                  onOpenStreetView={setStreetViewTarget}
                  onOpenPhotos={setPhotoModalTarget}
                />
              )}

              {activeNav === 'jasons_sales' && (
                <JasonsSalesView
                  installJobs={installJobs}
                  onUpdateJob={async (jobId, updates) => {
                    try {
                      await updateInstallJob(SHARED_WORKSPACE_ID, jobId, updates);
                    } catch (err) {
                      showToast(
                        `Could not save change: ${err instanceof Error ? err.message : 'Unknown error'}`
                      );
                    }
                  }}
                  onEditInstall={(job) => setDrawerMode({ job })}
                />
              )}

              {activeNav === 'jasons_schedule' && <JasonsScheduleView />}

              {activeNav === 'intake' && (
                <PodiumIntakeView
                  workspace={workspace}
                  installJobs={installJobs}
                  initialTargetJobId={intakeTargetJobId}
                  getIdToken={() => user.getIdToken()}
                  onQueueInstallJob={async (data) => {
                    await createInstallJob(user.uid, data);
                    setIntakeTargetJobId('');
                    showToast(
                      hasEstimateDeposit(data)
                        ? `Saved ${data.customerName} to With Deposits & Install Queue.`
                        : `Saved ${data.customerName} to Sold Estimates (No Deposit).`
                    );
                  }}
                  onUpdateExistingInstallJob={async (jobId, data) => {
                    await updateInstallJob(SHARED_WORKSPACE_ID, jobId, data);
                    setIntakeTargetJobId('');
                    showToast(
                      hasEstimateDeposit(data)
                        ? `Updated ${data.customerName} on Sold Estimates (With Deposits) & Install Queue.`
                        : `Updated ${data.customerName} on Sold Estimates.`
                    );
                  }}
                  onGoToInstallBoard={() => {
                    setIntakeTargetJobId('');
                    openNav('installs');
                  }}
                  onGoToSoldEstimates={() => {
                    setIntakeTargetJobId('');
                    openNav('install_schedule');
                  }}
                  onEditInstall={(job) => setDrawerMode({ job })}
                />
              )}

              {activeNav === 'chat' && (
                <DispatchChatView
                  workspace={workspace}
                  technicians={technicians}
                  installJobs={installJobs}
                  getIdToken={() => user.getIdToken()}
                />
              )}

              {activeNav === 'settings' && (
                <SettingsView
                  theme={theme}
                  onChangeTheme={onChangeTheme}
                  mapConsentMode={mapConsentMode}
                  onChangeMapConsent={(nextMode) => {
                    handleChangeMapConsent(nextMode);
                    if (nextMode === 'unset') {
                      showToast('Map consent reset and location sharing stopped.');
                    } else if (nextMode === 'map_only') {
                      showToast('Browser location sharing stopped.');
                    }
                  }}
                  workspace={workspace}
                  technicians={technicians}
                  onUpdateWorkspace={async (updates) => {
                    await updateWorkspaceProfile(SHARED_WORKSPACE_ID, updates);
                    showToast('Company workspace settings saved.');
                  }}
                  onCreateTech={async (input) => {
                    await createTechnician(user.uid, input);
                    showToast(`Added ${input.name} to crew roster.`);
                  }}
                  onUpdateTech={async (techId, updates) => {
                    await updateTechnician(SHARED_WORKSPACE_ID, techId, updates);
                    showToast('Technician profile updated.');
                  }}
                  onDeleteTech={async (techId) => {
                    await removeTechnician(SHARED_WORKSPACE_ID, techId);
                    showToast('Technician removed from roster.');
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Create / Edit Install Job Slide-Over Drawer */}
      <JobDrawerModal
        mode={drawerMode}
        technicians={technicians}
        installJobs={installJobs}
        onClose={() => setDrawerMode(null)}
        onSaveInstall={async (data, existingId) => {
          if (existingId) {
            await updateInstallJob(SHARED_WORKSPACE_ID, existingId, data);
            showToast(`Updated install job for ${data.customerName}.`);
          } else {
            await createInstallJob(user.uid, data);
            showToast(`Created install job for ${data.customerName}.`);
          }
        }}
        onDeleteInstall={async (jobId) => {
          await removeInstallJob(SHARED_WORKSPACE_ID, jobId);
          showToast('Install job deleted.');
        }}
        onMarkCompleted={async (jobId, customerName) => {
          await updateInstallJob(SHARED_WORKSPACE_ID, jobId, { status: 'completed' });
          showToast(`Moved ${customerName} to Completed Installs.`);
        }}
        onReopenInstall={async (jobId, customerName, hasSchedule) => {
          await updateInstallJob(SHARED_WORKSPACE_ID, jobId, {
            status: hasSchedule ? 'scheduled' : 'unscheduled',
          });
          showToast(`Reopened install job for ${customerName}.`);
        }}
        onOpenStreetView={setStreetViewTarget}
      />

      {/* Interactive Google Street View Modal for Customer Addresses */}
      <StreetViewModal
        target={streetViewTarget}
        onClose={() => setStreetViewTarget(null)}
      />

      {/* Quick Photo Upload & Gallery Modal (Accessible From Any Page) */}
      <LeadPhotosModal
        target={photoModalTarget}
        onClose={() => setPhotoModalTarget(null)}
      />

      <PodiumIntegrationPanel
        open={podiumPanelOpen}
        onClose={() => setPodiumPanelOpen(false)}
        onToast={showToast}
      />

      {/* Transient Confirmation Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-blue-900 text-white text-xs font-medium px-4 py-2.5 rounded-md shadow-lg border border-blue-700"
        >
          {toast}
        </div>
      )}
    </div>
  );
};

export default function App() {
  const publicEstimateToken = readPublicEstimateToken(window.location.pathname);
  const [user, setUser] = useState<AppUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return window.localStorage.getItem('monomoy_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('monomoy_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSessionUser()
      .then((sessionUser) => {
        if (!active) return;
        setUser(sessionUser);
        setAuthError(null);
        setAuthReady(true);
      })
      .catch((err) => {
        if (!active) return;
        setUser(null);
        setAuthError(err instanceof Error ? err.message : 'Unable to verify the signed-in Grok Build session.');
        setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSignOut = async () => {
    // Private Grok Build apps keep the platform session; there is no in-app Google sign-out.
  };

  const handleSwitchAccount = async () => {
    // Identity is provided by Grok Build sign-in for this private app.
  };

  if (publicEstimateToken) {
    return (
      <ErrorBoundary>
        <PublicEstimatePage shareToken={publicEstimateToken} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="h-screen flex flex-col overflow-hidden bg-[#E8F6FC]">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {!MAPS_API_KEY && (
        <div className="bg-slate-50 border-b border-slate-200 text-slate-700 px-4 py-2 text-xs text-center">
          Google Maps is not configured yet. Scheduling, CRM, and dispatch still work; map, Places, and Street View stay unavailable until a Maps key is added.
        </div>
      )}

      {!authReady ? (
        <div className="flex-1 min-h-0 flex items-center justify-center bg-[#E8F6FC]">
          <div className="flex items-center gap-2.5 text-sm text-blue-900">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Connecting to Monomoy Mechanical...</span>
          </div>
        </div>
      ) : !user ? (
        <div className="flex-1 min-h-0 bg-[#E8F6FC] flex flex-col justify-center px-6 py-12">
          <div className="max-w-lg w-full mx-auto bg-white border border-blue-200 rounded-lg overflow-hidden shadow-sm p-8 space-y-3">
            <h1 className="text-lg font-bold text-blue-950">Monomoy Mechanical</h1>
            <p className="text-sm text-slate-600">
              This private DispatchFlow HVAC app uses Grok Build sign-in. Open it from your Grok Build account to continue.
            </p>
            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {authError}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0">
          <APIProvider
            apiKey={MAPS_API_KEY || 'maps-key-not-configured'}
            libraries={['places', 'routes', 'marker', 'streetView']}
            language="en"
            region="US"
          >
            <DispatchWorkspace
              key={user.uid}
              user={user}
              theme={theme}
              onChangeTheme={setTheme}
              onSignOut={handleSignOut}
              onSwitchAccount={handleSwitchAccount}
            />
          </APIProvider>
        </div>
      )}
      </div>
    </ErrorBoundary>
  );
}
