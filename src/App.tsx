import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  doc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  BadgeDollarSign,
  CalendarRange,
  ClipboardList,
  Droplets,
  Inbox,
  LayoutDashboard,
  Leaf,
  Loader2,
  LogOut,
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
  auth,
  copyLeadPhotosToJob,
  createInstallJob,
  createPlumbingLead,
  createSalesLead,
  createTechnician,
  db,
  DEFAULT_COMPANY_NAME,
  ensureWorkspaceAndRoster,
  googleProvider,
  handleFirestoreError,
  OperationType,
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
  workspaceCollection,
} from './firebase';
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
import { PlumbingView } from './components/PlumbingView';
import { MassSaveView } from './components/MassSaveView';
import { isJasonsCompletedSale, JasonsSalesView } from './components/JasonsSalesView';
import { SettingsView, ThemeMode } from './components/SettingsView';
import { ServiceTitanIntakeView } from './components/ServiceTitanIntakeView';
import { DispatchChatView } from './components/DispatchChatView';
import { DrawerMode, JobDrawerModal } from './components/JobDrawerModal';
import { StreetViewModal, StreetViewTarget } from './components/StreetViewModal';
import { LeadPhotosModal, PhotoModalTarget } from './components/LeadPhotosModal';
import {
  buildInstallJobFromJasonImport,
  JASON_PAST_SALES_IMPORT_KEY,
  JASON_PAST_SALES_IMPORT_ROWS,
  normalizeJasonCustomerName,
} from './data/jasonPastSalesImport';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';
const APP_LOGO_URL = '/assets/aistudio/Gemini_Generated_Image_ihibpjihibpjihib_39d0fe7d.jpg';

type NavSection =
  | 'overview'
  | 'installs'
  | 'estimates'
  | 'sales'
  | 'plumbing'
  | 'mass_save'
  | 'jasons_sales'
  | 'intake'
  | 'chat'
  | 'settings';

const AppLogoMark: React.FC<{ size?: 'sm' | 'md' | 'lg' }> = ({ size = 'md' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const sizeClass =
    size === 'lg'
      ? 'w-14 h-14 rounded-xl'
      : size === 'sm'
        ? 'w-8 h-8 rounded-lg'
        : 'w-9 h-9 rounded-lg';

  return (
    <div
      className={`${sizeClass} overflow-hidden border border-slate-300/90 bg-[#E6E5E3] shrink-0 flex items-center justify-center shadow-xs`}
    >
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
};

interface DispatchWorkspaceProps {
  user: User;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onSignOut: () => Promise<void>;
  onSwitchAccount: () => Promise<void>;
}

const DispatchWorkspace: React.FC<DispatchWorkspaceProps> = ({
  user,
  theme,
  onChangeTheme,
  onSignOut,
  onSwitchAccount,
}) => {
  const placesLib = useMapsLibrary('places');

  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('dispatchflow_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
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
  const [intakeTargetJobId, setIntakeTargetJobId] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  // Bootstrap shared Monomoy Mechanical workspace + auto-migrate any legacy per-user estimates
  useEffect(() => {
    let active = true;
    const unsubs: Array<() => void> = [];
    setWorkspaceError(null);
    setInitializing(true);
    setInstallJobsLoaded(false);

    const reportListenerError = (err: unknown, op: OperationType, path: string) => {
      if (!active) return;
      const msg = err instanceof Error ? err.message : String(err);
      setWorkspaceError(
        `Unable to load shared Monomoy Mechanical data (${msg}). Click Retry or sign out and back in.`
      );
      setInitializing(false);
      try {
        handleFirestoreError(err, op, path);
      } catch {
        // Logged via handleFirestoreError; UI error banner surfaced via workspaceError state
      }
    };

    const init = async () => {
      try {
        const { migratedJobsCount } = await ensureWorkspaceAndRoster(user.uid);
        if (!active) return;

        if (migratedJobsCount > 0) {
          showToast(
            `Merged ${migratedJobsCount} existing estimate${migratedJobsCount === 1 ? '' : 's'} into the shared Monomoy Mechanical workspace.`
          );
        }
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Workspace bootstrap warning:', err);
        setWorkspaceError(
          `Shared workspace setup hit a permission or connection issue (${msg}). Attempting live sync...`
        );
      }

      if (!active) return;

      const wsPath = `workspaces/${SHARED_WORKSPACE_ID}`;
      unsubs.push(
        onSnapshot(
          doc(db, 'workspaces', SHARED_WORKSPACE_ID),
          (snap) => {
            if (!active) return;
            setWorkspaceError(null);
            if (snap.exists()) {
              const d = snap.data();
              setWorkspace({
                id: snap.id,
                ownerId: String(d.ownerId || user.uid),
                companyName: String(d.companyName || DEFAULT_COMPANY_NAME),
                hqAddress: String(d.hqAddress || ''),
                hqLat: Number(d.hqLat || 0),
                hqLng: Number(d.hqLng || 0),
                hqPlaceId: d.hqPlaceId ? String(d.hqPlaceId) : undefined,
                hqCoordsCachedAt: d.hqCoordsCachedAt ? String(d.hqCoordsCachedAt) : undefined,
                hasHq: Boolean(d.hasHq),
                seeded: Boolean(d.seeded),
                jasonPastSalesImportKey: d.jasonPastSalesImportKey
                  ? String(d.jasonPastSalesImportKey)
                  : undefined,
              });
            }
          },
          (err) => reportListenerError(err, OperationType.GET, wsPath)
        )
      );

      const techPath = `workspaces/${SHARED_WORKSPACE_ID}/technicians`;
      unsubs.push(
        onSnapshot(
          query(
            workspaceCollection(SHARED_WORKSPACE_ID, 'technicians'),
            where('workspaceId', '==', SHARED_WORKSPACE_ID)
          ),
          (snap) => {
            if (!active) return;
            const list: Technician[] = snap.docs.map((docSnap) => {
              const d = docSnap.data();
              const rawRole = String(d.role || 'install');
              return {
                id: docSnap.id,
                ownerId: String(d.ownerId || user.uid),
                name: String(d.name || ''),
                role:
                  rawRole === 'emergency' || rawRole === 'service'
                    ? 'emergency'
                    : rawRole === 'helper'
                      ? 'helper'
                      : 'install',
                vanLabel: String(d.vanLabel || ''),
                phone: String(d.phone || ''),
                color: String(d.color || '#1D4ED8'),
                status: d.status || 'available',
                skills: Array.isArray(d.skills) ? d.skills : [],
                baseAddress: String(d.baseAddress || ''),
                baseLat: Number(d.baseLat || 0),
                baseLng: Number(d.baseLng || 0),
                hasBaseLocation: Boolean(d.hasBaseLocation),
                daysOff: Array.isArray(d.daysOff) ? d.daysOff : [],
              };
            });
            list.sort((a, b) => a.vanLabel.localeCompare(b.vanLabel));
            setTechnicians(list);
            setInitializing(false);
          },
          (err) => reportListenerError(err, OperationType.LIST, techPath)
        )
      );

      const installPath = `workspaces/${SHARED_WORKSPACE_ID}/installJobs`;
      unsubs.push(
        onSnapshot(
          query(
            workspaceCollection(SHARED_WORKSPACE_ID, 'installJobs'),
            where('workspaceId', '==', SHARED_WORKSPACE_ID)
          ),
          (snap) => {
            if (!active) return;
            setWorkspaceError(null);
            const list: InstallJob[] = snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                ownerId: String(d.ownerId || user.uid),
                customerName: String(d.customerName || ''),
                customerPhone: String(d.customerPhone || ''),
                address: String(d.address || ''),
                lat: Number(d.lat || 0),
                lng: Number(d.lng || 0),
                placeId: d.placeId ? String(d.placeId) : undefined,
                coordsCachedAt: d.coordsCachedAt ? String(d.coordsCachedAt) : undefined,
                jobType: String(d.jobType || ''),
                requiredSkills: Array.isArray(d.requiredSkills) ? d.requiredSkills : [],
                crewSize: Number(d.crewSize || 2),
                durationDays:
                  typeof d.durationDays === 'number' &&
                  Number.isFinite(d.durationDays) &&
                  d.durationDays >= 0
                    ? d.durationDays
                    : 0,
                urgency: d.urgency || 'standard',
                status: d.status || 'unscheduled',
                startDate: String(d.startDate || ''),
                startTime:
                  d.startTime === '8AM' || d.startTime === '1PM' ? d.startTime : '',
                assignedTechIds: Array.isArray(d.assignedTechIds) ? d.assignedTechIds : [],
                notes: String(d.notes || ''),
                estimateNumber: d.estimateNumber ? String(d.estimateNumber) : undefined,
                soldBy: d.soldBy ? String(d.soldBy) : undefined,
                soldDate: d.soldDate ? String(d.soldDate) : undefined,
                saleAmount: typeof d.saleAmount === 'number' ? d.saleAmount : undefined,
                serviceTitanUrl: d.serviceTitanUrl ? String(d.serviceTitanUrl) : undefined,
                acceptedEquipment: d.acceptedEquipment ? String(d.acceptedEquipment) : undefined,
                depositDate: d.depositDate ? String(d.depositDate) : undefined,
                depositAmount: typeof d.depositAmount === 'number' ? d.depositAmount : undefined,
                isFinanced: Boolean(d.isFinanced),
                electrical:
                  d.electrical === 'Yes' ||
                  d.electrical === 'No' ||
                  d.electrical === 'NA' ||
                  d.electrical === '?'
                    ? d.electrical
                    : '',
                gotUtilities:
                  d.gotUtilities === 'Yes' ||
                  d.gotUtilities === 'No' ||
                  d.gotUtilities === 'NA'
                    ? d.gotUtilities
                    : '',
                preferredTimingNotes: d.preferredTimingNotes
                  ? String(d.preferredTimingNotes)
                  : undefined,
                neededByDate: d.neededByDate ? String(d.neededByDate) : undefined,
                hasMassSaveRebate: Boolean(d.hasMassSaveRebate),
                massSaveRebateAmount:
                  typeof d.massSaveRebateAmount === 'number'
                    ? d.massSaveRebateAmount
                    : undefined,
                photoCount: typeof d.photoCount === 'number' ? d.photoCount : 0,
                gaveSchedule: Boolean(d.gaveSchedule),
                electricChecked: Boolean(d.electricChecked),
                jasonHotWaterOrGenerator: Boolean(d.jasonHotWaterOrGenerator),
                jasonEquipmentType:
                  d.jasonEquipmentType === 'Hot Water Heater' ||
                  d.jasonEquipmentType === 'Generator'
                    ? d.jasonEquipmentType
                    : '',
                jasonPaidInFull: Boolean(d.jasonPaidInFull),
                jasonCommissionPaid: Boolean(d.jasonCommissionPaid),
                jasonNeedsReview: Boolean(d.jasonNeedsReview),
                jasonLowerMargin: Boolean(d.jasonLowerMargin),
                jasonSalesNotes: d.jasonSalesNotes ? String(d.jasonSalesNotes) : '',
              };
            });
            setInstallJobs(list);
            setInstallJobsLoaded(true);
            setInitializing(false);
          },
          (err) => reportListenerError(err, OperationType.LIST, installPath)
        )
      );

      const leadsPath = `workspaces/${SHARED_WORKSPACE_ID}/salesLeads`;
      unsubs.push(
        onSnapshot(
          query(
            workspaceCollection(SHARED_WORKSPACE_ID, 'salesLeads'),
            where('workspaceId', '==', SHARED_WORKSPACE_ID)
          ),
          (snap) => {
            if (!active) return;
            const list: SalesLead[] = snap.docs.map((docSnap) => {
              const d = docSnap.data();
              const rawEstimates: SalesLeadEstimate[] = Array.isArray(d.estimates)
                ? d.estimates
                    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
                    .map((item, idx) => ({
                      id: String(item.id || `est_${docSnap.id}_${idx}`),
                      title: String(item.title || ''),
                      amount: typeof item.amount === 'number' ? item.amount : Number(item.amount || 0),
                      serviceTitanUrl: String(item.serviceTitanUrl || ''),
                      estimateNumber: item.estimateNumber ? String(item.estimateNumber) : undefined,
                    }))
                : [];

              const rawStatus = String(d.status || 'open');
              const status =
                rawStatus === 'follow_up' || rawStatus === 'won' || rawStatus === 'lost'
                  ? rawStatus
                  : 'open';

              const hasExplicitTagField = typeof d.leadTag === 'string';
              const rawTag = String(d.leadTag || '');
              const leadTag =
                rawTag === 'no_reply' ||
                rawTag === 'no_estimate' ||
                rawTag === 'needs_time' ||
                rawTag === 'has_questions'
                  ? rawTag
                  : hasExplicitTagField && rawTag === ''
                    ? ''
                    : rawEstimates.length === 0
                      ? 'no_estimate'
                      : 'no_reply';

              return {
                id: docSnap.id,
                ownerId: String(d.ownerId || user.uid),
                customerName: String(d.customerName || ''),
                createdDate: String(d.createdDate || ''),
                notes: String(d.notes || ''),
                address: String(d.address || ''),
                lat: typeof d.lat === 'number' ? d.lat : 0,
                lng: typeof d.lng === 'number' ? d.lng : 0,
                customerPhone: String(d.customerPhone || ''),
                estimatePageUrl: String(d.estimatePageUrl || ''),
                estimates: rawEstimates,
                status,
                salesRep: d.salesRep ? String(d.salesRep) : undefined,
                called: Boolean(d.called),
                texted: Boolean(d.texted),
                voicemail: Boolean(d.voicemail),
                emailed: Boolean(d.emailed),
                followUpDate: d.followUpDate ? String(d.followUpDate) : '',
                leadTag,
                isHot: Boolean(d.isHot),
                hasMassSaveRebate: Boolean(d.hasMassSaveRebate),
                massSaveRebateAmount:
                  typeof d.massSaveRebateAmount === 'number'
                    ? d.massSaveRebateAmount
                    : 0,
                photoCount: typeof d.photoCount === 'number' ? d.photoCount : 0,
                soldEstimateIds: Array.isArray(d.soldEstimateIds)
                  ? d.soldEstimateIds.filter((v): v is string => typeof v === 'string')
                  : [],
              };
            });
            setSalesLeads(list);
          },
          (err) => reportListenerError(err, OperationType.LIST, leadsPath)
        )
      );

      const plumbingPath = `workspaces/${SHARED_WORKSPACE_ID}/plumbingLeads`;
      unsubs.push(
        onSnapshot(
          query(
            workspaceCollection(SHARED_WORKSPACE_ID, 'plumbingLeads'),
            where('workspaceId', '==', SHARED_WORKSPACE_ID)
          ),
          (snap) => {
            if (!active) return;
            const list: PlumbingLead[] = snap.docs.map((docSnap) => {
              const d = docSnap.data();
              const rawStatus = String(d.status || 'open');
              const status =
                rawStatus === 'scheduled' || rawStatus === 'completed'
                  ? rawStatus
                  : 'open';
              return {
                id: docSnap.id,
                ownerId: String(d.ownerId || user.uid),
                customerName: String(d.customerName || ''),
                customerEmail: String(d.customerEmail || ''),
                customerPhone: String(d.customerPhone || ''),
                address: String(d.address || ''),
                lat: typeof d.lat === 'number' ? d.lat : 0,
                lng: typeof d.lng === 'number' ? d.lng : 0,
                serviceTitanUrl: String(d.serviceTitanUrl || ''),
                jobSummary: String(d.jobSummary || ''),
                notes: String(d.notes || ''),
                createdDate: String(d.createdDate || ''),
                neededByDate: String(d.neededByDate || ''),
                status,
                isUrgent: Boolean(d.isUrgent),
              };
            });
            setPlumbingLeads(list);
          },
          (err) => reportListenerError(err, OperationType.LIST, plumbingPath)
        )
      );
    };

    void init();
    return () => {
      active = false;
      unsubs.forEach((u) => u());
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

  const navItems: { id: NavSection; label: string; icon: React.ReactNode; count?: number }[] = [
    {
      id: 'overview',
      label: 'Install Overview',
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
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
      id: 'estimates',
      label: 'Install Schedule',
      icon: <ClipboardList className="w-4 h-4" />,
      count: installJobs.filter((j) => j.status !== 'cancelled').length,
    },
    {
      id: 'sales',
      label: 'Sales CRM',
      icon: <TrendingUp className="w-4 h-4" />,
      count: salesLeads.filter((l) => l.status === 'open' || l.status === 'follow_up').length,
    },
    {
      id: 'plumbing',
      label: 'Plumbing',
      icon: <Droplets className="w-4 h-4" />,
      count: plumbingLeads.filter((l) => l.status !== 'completed').length,
    },
    {
      id: 'mass_save',
      label: 'Mass Save',
      icon: <Leaf className="w-4 h-4" />,
      count: massSaveCount,
    },
    {
      id: 'jasons_sales',
      label: "Jason's Sales",
      icon: <BadgeDollarSign className="w-4 h-4" />,
      count: installJobs.filter(isJasonsCompletedSale).length,
    },
    {
      id: 'chat',
      label: 'Dispatch Assistant',
      icon: <MessageSquare className="w-4 h-4" />,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  const sectionHeading: Record<NavSection, string> = {
    overview: 'Cape Cod Install Overview & Live Map',
    installs: 'Dispatch — Multi-Day Crew Schedule',
    estimates: 'Install Schedule & Deposits',
    sales: 'Sales CRM — Leads & Unsold Estimates',
    plumbing: 'Plumbing — ServiceTitan Intake & Jobs',
    mass_save: 'Mass Save Discounts & Rebates',
    jasons_sales: "Jason's Sales",
    intake: 'ServiceTitan Sold-Estimate Intake',
    chat: 'HVAC Dispatch Assistant Chat',
    settings: 'Settings, Theme & Crew Roster',
  };

  return (
    <div className="min-h-screen flex bg-[#EEF4FA]">
      {/* Desktop Fixed Sidebar — Expands to Full Menu or Collapses to Compact Icon Rail */}
      <aside
        className={`hidden md:flex md:flex-col bg-gradient-to-b from-blue-900 via-blue-900 to-blue-950 text-blue-50 border-r border-blue-950/60 shrink-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        {/* Dual-tone HVAC Cooling Blue + Heating Orange hairline echoing the enamel logo */}
        <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
          <div className="w-1/2 bg-sky-400" />
          <div className="w-1/2 bg-brand-orange-500" />
        </div>

        <div
          className={`h-14 flex items-center border-b border-blue-800/80 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4 gap-2'
          }`}
        >
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={toggleSidebar}
              title="Expand side menu"
              aria-label="Expand side menu"
              className="cursor-pointer rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-400/70"
            >
              <AppLogoMark size="sm" />
            </button>
          ) : (
            <>
              <div className="flex items-center gap-2.5 min-w-0">
                <AppLogoMark size="md" />
                <span className="text-sm font-bold tracking-tight text-white truncate">
                  {workspace?.companyName || DEFAULT_COMPANY_NAME}
                </span>
              </div>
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

        <nav className={`flex-1 ${sidebarCollapsed ? 'p-2 space-y-1.5' : 'p-3 space-y-1'}`}>
          {navItems.map((item) => {
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveNav(item.id)}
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
                    ? 'bg-blue-600 text-white shadow-xs ring-1 ring-inset ring-sky-300/35'
                    : 'text-blue-100/85 hover:bg-blue-800/75 hover:text-white'
                }`}
              >
                {sidebarCollapsed ? (
                  <>
                    <span className={active ? 'text-sky-100' : 'text-blue-200/90'}>
                      {item.icon}
                    </span>
                    {item.count !== undefined && item.count > 0 && (
                      <span
                        className={`absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-mono font-bold leading-[15px] text-center ${
                          active
                            ? 'bg-white text-blue-900'
                            : 'bg-blue-800 text-sky-200 ring-1 ring-blue-700'
                        }`}
                      >
                        {item.count > 99 ? '99+' : item.count}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="flex items-center gap-2.5 whitespace-nowrap">
                      <span className={active ? 'text-sky-200' : 'text-blue-300/85'}>
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.count !== undefined && (
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          active ? 'text-sky-100 font-semibold' : 'text-blue-300/80'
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
              <button
                type="button"
                onClick={() => void onSignOut()}
                title={`Sign out (${user.email || 'Account'})`}
                aria-label="Sign out"
                className="p-2 text-blue-200/80 hover:text-white hover:bg-blue-800/70 rounded-md transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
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
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="p-1.5 text-blue-200/80 hover:text-white hover:bg-blue-800/70 rounded-md cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                </button>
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
              <div className="w-1/2 bg-sky-400" />
              <div className="w-1/2 bg-brand-orange-500" />
            </div>
            <div className="h-14 px-4 flex items-center justify-between border-b border-blue-800/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <AppLogoMark size="sm" />
                <span className="text-sm font-bold text-white truncate">
                  {workspace?.companyName || DEFAULT_COMPANY_NAME}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-blue-200 hover:text-white cursor-pointer"
              >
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
            </nav>
            <div className="p-4 border-t border-blue-800/80 space-y-2">
              {user.email && (
                <div className="text-[11px] text-blue-200/85 truncate px-1">{user.email}</div>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void onSwitchAccount();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-600 rounded-md cursor-pointer"
              >
                Switch Google Account
              </button>
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-blue-50 bg-blue-800/60 hover:bg-blue-800 border border-blue-700 rounded-md cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Single-Row Top Header Bar with subtle dual-tone HVAC accent trim */}
        <div className="h-[3px] w-full flex shrink-0" aria-hidden="true">
          <div className="w-1/2 bg-blue-500" />
          <div className="w-1/2 bg-brand-orange-500" />
        </div>
        <header className="h-14 bg-white border-b border-blue-200/80 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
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
            <div className="md:hidden">
              <AppLogoMark size="sm" />
            </div>
            <h1 className="text-base font-bold text-blue-950 truncate">
              {sectionHeading[activeNav]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {user.email && (
              <button
                type="button"
                onClick={() => void onSwitchAccount()}
                title={`Signed in as ${user.email} — click to switch Google account`}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:text-blue-900 bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-md max-w-[220px] transition-colors cursor-pointer"
              >
                <span className="truncate">{user.email}</span>
                <span className="text-blue-700 font-semibold shrink-0">Switch</span>
              </button>
            )}
            {activeNav !== 'intake' && (
              <button
                type="button"
                onClick={() => {
                  setIntakeTargetJobId('');
                  setActiveNav('intake');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Inbox className="w-3.5 h-3.5" />
                <span>Import Estimate</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setDrawerMode({})}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-orange-600 hover:bg-brand-orange-700 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Install Job</span>
            </button>
          </div>
        </header>

        {/* Active View Canvas */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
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
          {initializing ? (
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
                  selectedDate={selectedDate}
                  onDateChange={setSelectedDate}
                  onPopulateSampleJobs={handlePopulateSampleJobs}
                  populatingSamples={populatingSamples}
                  onOpenSoldEstimates={() => setActiveNav('estimates')}
                  onOpenCrew={() => setActiveNav('settings')}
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
                  onOpenNewInstall={(defaultDate) => setDrawerMode({ defaultDate })}
                  onOpenSoldEstimates={() => setActiveNav('estimates')}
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

              {activeNav === 'estimates' && (
                <SoldEstimatesView
                  technicians={technicians}
                  installJobs={installJobs}
                  onEditInstall={(job) => setDrawerMode({ job })}
                  onImportEstimateForJob={(job) => {
                    setIntakeTargetJobId(job.id);
                    setActiveNav('intake');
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

              {activeNav === 'sales' && (
                <SalesCrmView
                  workspace={workspace}
                  salesLeads={salesLeads}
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

              {activeNav === 'intake' && (
                <ServiceTitanIntakeView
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
                    setActiveNav('installs');
                  }}
                  onGoToSoldEstimates={() => {
                    setIntakeTargetJobId('');
                    setActiveNav('estimates');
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
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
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
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to sign in with Google right now.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleSwitchAccount = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      // Ignore popup closed by user; otherwise log
      console.warn('Account switch cancelled or failed:', err);
    }
  };

  return (
    <ErrorBoundary>
      {/* Persistent Top-Level Google Maps Platform Quota Notice (GHP Demo Key Defense) */}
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

      {!authReady ? (
        <div className="min-h-screen flex items-center justify-center bg-[#EEF4FA]">
          <div className="flex items-center gap-2.5 text-sm text-blue-900">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Connecting to Monomoy Mechanical...</span>
          </div>
        </div>
      ) : !user ? (
        /* Clean Utilitarian Install Scheduler Sign-In View */
        <div className="min-h-screen bg-[#EEF4FA] flex flex-col justify-center px-6 py-12">
          <div className="max-w-lg w-full mx-auto bg-white border border-blue-200 rounded-lg overflow-hidden shadow-sm">
            <div className="h-1 w-full flex" aria-hidden="true">
              <div className="w-1/2 bg-sky-400" />
              <div className="w-1/2 bg-brand-orange-500" />
            </div>
            <div className="px-8 py-6 bg-gradient-to-r from-blue-900 to-blue-700 text-white flex items-center gap-3.5">
              <AppLogoMark size="lg" />
              <div>
                <h1 className="text-lg font-bold text-white">Monomoy Mechanical</h1>
                <p className="text-xs text-blue-100">
                  Cape Cod HVAC Install Crew Scheduler
                </p>
              </div>
            </div>
            <div className="p-8 space-y-6">
              <div className="space-y-2.5 text-sm text-slate-600 leading-relaxed">
                <p className="font-medium text-slate-900">
                  Built for your 13 Cape Cod field technicians (8 lead installers, 3 install helpers, and 2 emergency install techs).
                </p>
                <ul className="space-y-1.5 text-xs text-slate-600">
                  <li>
                    · Schedule multi-day and half-day HVAC installs by job type, required skills, crew size, and urgency.
                  </li>
                  <li>
                    · Track sold estimates from ServiceTitan across deposits, financing, electrical, and utility readiness.
                  </li>
                  <li>
                    · View Cape Cod job sites and driving routes from your shop HQ synced securely in the cloud.
                  </li>
                </ul>
              </div>

              {authError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  {authError}
                </div>
              )}

              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleSignIn()}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Sign in with Google to Open Install Scheduler</span>
              </button>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                This workspace integrates Google Maps features subject to the{' '}
                <a
                  href={GOOGLE_MAPS_TERMS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-slate-700"
                >
                  Google Maps Additional Terms of Service
                </a>{' '}
                and{' '}
                <a
                  href={GOOGLE_PRIVACY_POLICY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-slate-700"
                >
                  Google Privacy Policy
                </a>
                .
              </p>
            </div>
          </div>
        </div>
      ) : (
        <APIProvider
          apiKey={MAPS_API_KEY}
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
      )}
    </ErrorBoundary>
  );
}
