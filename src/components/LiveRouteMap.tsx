import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Building2,
  ExternalLink,
  EyeOff,
  Loader2,
  LocateFixed,
  LocateOff,
  MapPin,
  Navigation,
  Route,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import {
  InstallJob,
  Technician,
  URGENCY_META,
  Workspace,
} from '../types/hvac';
import {
  buildGoogleMapsDirectionsUrl,
  CAPE_COD_BOUNDS,
  CAPE_COD_CENTER,
  checkAndNotifyMapsQuotaError,
  GOOGLE_MAPS_TERMS_URL,
  GOOGLE_PRIVACY_POLICY_URL,
  isCoordsCacheExpired,
  isWithinBounds,
  MapConsentMode,
  refreshPlaceById,
  resolveAddressText,
} from '../hooks/useMapsServices';
import {
  formatDistanceMiles,
  formatDriveMinutes,
  formatDurationDays,
  formatShortDate,
  getInstallJobDates,
  hasEstimateDeposit,
} from '../utils/scheduling';
import { CopyNameButton } from './CopyNameButton';

interface LiveRouteMapProps {
  workspace: Workspace | null;
  technicians: Technician[];
  installJobs: InstallJob[];
  selectedDate: string;
  mapConsentMode: MapConsentMode;
  onChangeMapConsent: (mode: MapConsentMode) => void;
  onSelectInstallJob?: (job: InstallJob) => void;
  onPersistJobCoords?: (
    jobId: string,
    coords: {
      address: string;
      lat: number;
      lng: number;
      placeId?: string;
      coordsCachedAt: string;
    }
  ) => Promise<void>;
}

type MapFilter = 'scheduled' | 'all' | 'today' | 'emergency' | 'ready';

interface SelectedRouteMetrics {
  jobId: string;
  distanceMeters: number;
  durationSeconds: number;
}

interface PositionedJob {
  job: InstallJob;
  lat: number;
  lng: number;
}

/**
 * Strictly on-demand single-job driving route layer.
 * Never fires background Routes API requests on mount or filter change—only computes a
 * single route when the user explicitly clicks "Calculate Route from HQ" on a job pin.
 */
const OnDemandRouteLayer: React.FC<{
  hqOrigin: { lat: number; lng: number } | null;
  routeTarget: PositionedJob | null;
  requestNonce: number;
  onLoadingChange: (loading: boolean) => void;
  onRouteComputed: (metrics: SelectedRouteMetrics | null) => void;
  onRouteError: (message: string) => void;
}> = ({
  hqOrigin,
  routeTarget,
  requestNonce,
  onLoadingChange,
  onRouteComputed,
  onRouteError,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  const hqOriginRef = useRef(hqOrigin);
  hqOriginRef.current = hqOrigin;
  const routeTargetRef = useRef(routeTarget);
  routeTargetRef.current = routeTarget;
  const onLoadingRef = useRef(onLoadingChange);
  onLoadingRef.current = onLoadingChange;
  const onComputedRef = useRef(onRouteComputed);
  onComputedRef.current = onRouteComputed;
  const onErrorRef = useRef(onRouteError);
  onErrorRef.current = onRouteError;

  const targetKey = routeTarget
    ? `${routeTarget.job.id}@${routeTarget.lat.toFixed(4)},${routeTarget.lng.toFixed(4)}`
    : 'none';
  const hqKey = hqOrigin ? `${hqOrigin.lat.toFixed(4)},${hqOrigin.lng.toFixed(4)}` : 'none';
  const hasMap = Boolean(map);
  const hasRoutesLib = Boolean(routesLib);

  useEffect(() => {
    const clearLines = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    const origin = hqOriginRef.current;
    const target = routeTargetRef.current;

    if (!map || !routesLib || !origin || !target || requestNonce === 0) {
      clearLines();
      onLoadingRef.current(false);
      if (!target) {
        onComputedRef.current(null);
      }
      return;
    }

    let cancelled = false;
    clearLines();
    onLoadingRef.current(true);
    onErrorRef.current('');

    const RouteClass = (
      routesLib as unknown as {
        Route?: {
          computeRoutes: (req: unknown) => Promise<{
            routes?: Array<{
              distanceMeters?: number;
              durationMillis?: number;
              createPolylines: () => google.maps.Polyline[];
            }>;
          }>;
        };
      }
    ).Route;

    if (!RouteClass?.computeRoutes) {
      onLoadingRef.current(false);
      onErrorRef.current('Google Routes is still loading. Please try again in a moment.');
      return;
    }

    const run = async () => {
      try {
        const { routes } = await RouteClass.computeRoutes({
          origin,
          destination: { lat: target.lat, lng: target.lng },
          travelMode: 'DRIVING',
          fields: ['path', 'distanceMeters', 'durationMillis'],
        });

        if (cancelled) return;
        const primary = routes?.[0];
        if (!primary) {
          onComputedRef.current(null);
          onErrorRef.current('No driving route returned for this address.');
          return;
        }

        const isEmergency = target.job.urgency === 'emergency';
        const polylines = primary.createPolylines();
        polylines.forEach((poly) => {
          poly.setOptions({
            strokeColor: isEmergency ? '#DC2626' : '#157A4A',
            strokeWeight: 5,
            strokeOpacity: 0.92,
            zIndex: 25,
          });
          poly.setMap(map);
        });
        polylinesRef.current.push(...polylines);

        onComputedRef.current({
          jobId: target.job.id,
          distanceMeters: Math.round(primary.distanceMeters ?? 0),
          durationSeconds: Math.round((primary.durationMillis ?? 0) / 1000),
        });
      } catch (err) {
        if (!cancelled) {
          checkAndNotifyMapsQuotaError(err);
          onComputedRef.current(null);
          onErrorRef.current('Unable to calculate route right now. Use Google Maps Directions below.');
        }
      } finally {
        if (!cancelled) {
          onLoadingRef.current(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      clearLines();
    };
  }, [map, routesLib, hasMap, hasRoutesLib, hqKey, targetKey, requestNonce]);

  return null;
};

const CapeCodViewportFitter: React.FC<{
  points: { lat: number; lng: number }[];
  triggerKey: string;
}> = ({ points, triggerKey }) => {
  const map = useMap();
  const pointsRef = useRef(points);
  pointsRef.current = points;

  useEffect(() => {
    if (!map) return;
    const capePoints = pointsRef.current.filter((pt) =>
      isWithinBounds(pt.lat, pt.lng, CAPE_COD_BOUNDS)
    );
    if (capePoints.length === 0) {
      map.setCenter(CAPE_COD_CENTER);
      map.setZoom(10);
      return;
    }
    if (capePoints.length === 1) {
      map.panTo(capePoints[0]);
      map.setZoom(11);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const pt of capePoints) {
      bounds.extend(pt);
    }
    map.fitBounds(bounds, 56);
  }, [map, triggerKey]);

  return null;
};

function getShortPinLabel(customerName: string): string {
  const cleaned = customerName.trim();
  if (!cleaned) return 'Job';
  const parts = cleaned.split(/\s+/);
  const candidate = parts.length > 1 ? parts[parts.length - 1] : parts[0];
  return candidate.length > 12 ? `${candidate.slice(0, 11)}…` : candidate;
}

export const LiveRouteMap: React.FC<LiveRouteMapProps> = ({
  workspace,
  technicians,
  installJobs,
  selectedDate,
  mapConsentMode,
  onChangeMapConsent,
  onSelectInstallJob,
  onPersistJobCoords,
}) => {
  const placesLib = useMapsLibrary('places');
  const [activeFilter, setActiveFilter] = useState<MapFilter>('scheduled');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [routeRequestedJobId, setRouteRequestedJobId] = useState<string | null>(null);
  const [routeRequestNonce, setRouteRequestNonce] = useState(0);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [selectedRouteMetrics, setSelectedRouteMetrics] = useState<SelectedRouteMetrics | null>(
    null
  );

  // Revocable browser location state (strictly opt-in)
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingUser, setLocatingUser] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');

  // On-demand single-job pin refresh state (for unpinned or >30-day cached jobs)
  const [pinningJob, setPinningJob] = useState(false);
  const [pinStatusMessage, setPinStatusMessage] = useState('');

  const techById = useMemo(() => {
    const record: Record<string, Technician> = {};
    for (const t of technicians) record[t.id] = t;
    return record;
  }, [technicians]);

  // Only invoke browser geolocation when user explicitly consented to 'map_with_location'
  useEffect(() => {
    if (mapConsentMode !== 'map_with_location') {
      setUserLocation(null);
      setLocatingUser(false);
      setLocationNotice('');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationNotice('Browser location sharing is not available on this device. Showing Cape Cod HQ view.');
      return;
    }

    let cancelled = false;
    setLocatingUser(true);
    setLocationNotice('');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (cancelled) return;
        setLocatingUser(false);
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (isWithinBounds(coords.lat, coords.lng, CAPE_COD_BOUNDS)) {
          setUserLocation(coords);
          setLocationNotice('');
        } else {
          setUserLocation(null);
          setLocationNotice(
            'Your current location is outside Cape Cod, MA. Map stays centered on Cape Cod installs.'
          );
        }
      },
      (err) => {
        if (cancelled) return;
        setLocatingUser(false);
        setUserLocation(null);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationNotice(
            'Location permission was declined in your browser. Showing Cape Cod jobs centered on Shop HQ.'
          );
        } else {
          setLocationNotice(
            'Unable to read your current location right now. Showing Cape Cod jobs centered on Shop HQ.'
          );
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 }
    );

    return () => {
      cancelled = true;
    };
  }, [mapConsentMode]);

  // Keep active install sites with verified, fresh (<=30 days) Cape Cod coordinates
  const { capeCodActiveInstalls, jobsNeedingPinRefresh } = useMemo(() => {
    const fresh: PositionedJob[] = [];
    const needingRefresh: InstallJob[] = [];

    for (const job of installJobs) {
      if (job.status === 'completed' || job.status === 'cancelled') continue;
      const expired = isCoordsCacheExpired(job.coordsCachedAt);
      const hasValidCapeCoords = isWithinBounds(job.lat, job.lng, CAPE_COD_BOUNDS);

      if (hasValidCapeCoords && !expired) {
        fresh.push({ job, lat: job.lat, lng: job.lng });
      } else if (job.address.trim().length >= 5) {
        needingRefresh.push(job);
      }
    }

    return { capeCodActiveInstalls: fresh, jobsNeedingPinRefresh: needingRefresh };
  }, [installJobs]);

  const scheduledInstallSites = useMemo(
    () => capeCodActiveInstalls.filter((item) => Boolean(item.job.startDate.trim())),
    [capeCodActiveInstalls]
  );

  const todayInstallSites = useMemo(
    () =>
      capeCodActiveInstalls.filter(
        (item) =>
          Boolean(item.job.startDate.trim()) &&
          getInstallJobDates(item.job).includes(selectedDate)
      ),
    [capeCodActiveInstalls, selectedDate]
  );

  const emergencyInstallSites = useMemo(
    () => capeCodActiveInstalls.filter((item) => item.job.urgency === 'emergency'),
    [capeCodActiveInstalls]
  );

  const readyToScheduleSites = useMemo(
    () =>
      capeCodActiveInstalls.filter(
        (item) =>
          (item.job.status === 'unscheduled' ||
            !item.job.startDate.trim() ||
            item.job.assignedTechIds.length === 0) &&
          hasEstimateDeposit(item.job)
      ),
    [capeCodActiveInstalls]
  );

  const visibleInstallSites = useMemo(() => {
    switch (activeFilter) {
      case 'scheduled':
        return scheduledInstallSites;
      case 'today':
        return todayInstallSites;
      case 'emergency':
        return emergencyInstallSites;
      case 'ready':
        return readyToScheduleSites;
      default:
        return capeCodActiveInstalls;
    }
  }, [
    activeFilter,
    scheduledInstallSites,
    capeCodActiveInstalls,
    todayInstallSites,
    emergencyInstallSites,
    readyToScheduleSites,
  ]);

  const selectedItem = useMemo(
    () =>
      selectedJobId
        ? capeCodActiveInstalls.find((item) => item.job.id === selectedJobId) ?? null
        : null,
    [selectedJobId, capeCodActiveInstalls]
  );

  const activeRouteTarget = useMemo(
    () =>
      selectedItem && routeRequestedJobId === selectedItem.job.id ? selectedItem : null,
    [selectedItem, routeRequestedJobId]
  );

  const hasCapeCodHq = Boolean(
    workspace?.hasHq && isWithinBounds(workspace.hqLat, workspace.hqLng, CAPE_COD_BOUNDS)
  );

  const hqOrigin = useMemo(
    () =>
      hasCapeCodHq && workspace
        ? { lat: workspace.hqLat, lng: workspace.hqLng }
        : null,
    [hasCapeCodHq, workspace]
  );

  const allCapePoints = useMemo(() => {
    const pts: { lat: number; lng: number }[] = [];
    if (hqOrigin) pts.push(hqOrigin);
    if (userLocation) pts.push(userLocation);
    for (const item of visibleInstallSites) {
      pts.push({ lat: item.lat, lng: item.lng });
    }
    return pts;
  }, [hqOrigin, userLocation, visibleInstallSites]);

  const todayIdSet = useMemo(
    () => new Set(todayInstallSites.map((item) => item.job.id)),
    [todayInstallSites]
  );

  const activeMetricsForSelected =
    selectedItem && selectedRouteMetrics?.jobId === selectedItem.job.id
      ? selectedRouteMetrics
      : null;

  const fitTriggerKey = `${mapConsentMode}:${activeFilter}:${visibleInstallSites
    .map((i) => i.job.id)
    .join(',')}:${hqOrigin ? `${hqOrigin.lat.toFixed(3)},${hqOrigin.lng.toFixed(3)}` : 'nohq'}:${
    userLocation ? `${userLocation.lat.toFixed(3)},${userLocation.lng.toFixed(3)}` : 'nouser'
  }`;

  const handleSelectPin = useCallback((jobId: string) => {
    setSelectedJobId(jobId);
    setRouteError('');
    setRouteRequestedJobId((prev) => (prev === jobId ? prev : null));
    setSelectedRouteMetrics((prev) => (prev?.jobId === jobId ? prev : null));
  }, []);

  const handleCalculateRouteFromHq = useCallback(() => {
    if (!selectedItem || !hqOrigin) return;
    setRouteError('');
    setRouteRequestedJobId(selectedItem.job.id);
    setRouteRequestNonce((n) => n + 1);
  }, [selectedItem, hqOrigin]);

  // On-demand single-job pin refresh (no background mount loops)
  const handlePinNextJob = useCallback(async () => {
    if (!placesLib || pinningJob || jobsNeedingPinRefresh.length === 0) return;
    const nextJob = jobsNeedingPinRefresh[0];
    setPinningJob(true);
    setPinStatusMessage('');
    try {
      const resolved = nextJob.placeId
        ? (await refreshPlaceById(placesLib, nextJob.placeId)) ||
          (await resolveAddressText(placesLib, nextJob.address))
        : await resolveAddressText(placesLib, nextJob.address);

      if (!resolved) {
        setPinStatusMessage(
          `Could not verify "${nextJob.customerName}" automatically. Open job details to pick the address from the dropdown.`
        );
        return;
      }

      if (onPersistJobCoords) {
        await onPersistJobCoords(nextJob.id, {
          address: resolved.address || nextJob.address,
          lat: resolved.lat,
          lng: resolved.lng,
          placeId: resolved.placeId || nextJob.placeId,
          coordsCachedAt: resolved.cachedAt || new Date().toISOString(),
        });
      }
      setPinStatusMessage(`Updated map pin for ${nextJob.customerName}.`);
    } finally {
      setPinningJob(false);
    }
  }, [placesLib, pinningJob, jobsNeedingPinRefresh, onPersistJobCoords]);

  const handleRevokeLocation = useCallback(() => {
    setUserLocation(null);
    setLocationNotice('');
    onChangeMapConsent('map_only');
  }, [onChangeMapConsent]);

  const handleHideMap = useCallback(() => {
    setSelectedJobId(null);
    setRouteRequestedJobId(null);
    setSelectedRouteMetrics(null);
    setUserLocation(null);
    setLocationNotice('');
    onChangeMapConsent('unset');
  }, [onChangeMapConsent]);

  const selectedDirectionsUrl = selectedItem
    ? buildGoogleMapsDirectionsUrl(
        selectedItem.job.address,
        workspace?.hqAddress || undefined,
        selectedItem.job.placeId
      )
    : null;

  return (
    <div className="flex flex-col bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* Map Header & Controls Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-white">
        <div className="flex items-center gap-2 min-w-0">
          <Navigation className="w-4 h-4 text-blue-600 shrink-0" />
          <h3 className="text-sm font-semibold text-slate-900 truncate">
            Cape Cod Scheduled Jobs &amp; Live Map
          </h3>
          <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
            · Cape Cod, MA
          </span>
        </div>

        {mapConsentMode !== 'unset' && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Segmented Control */}
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveFilter('scheduled')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeFilter === 'scheduled'
                    ? 'bg-white text-blue-800 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Scheduled ({scheduledInstallSites.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveFilter('today')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeFilter === 'today'
                    ? 'bg-white text-slate-900 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Today ({todayInstallSites.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveFilter('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeFilter === 'all'
                    ? 'bg-white text-slate-900 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Active ({capeCodActiveInstalls.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveFilter('emergency')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeFilter === 'emergency'
                    ? 'bg-white text-red-700 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-red-700'
                }`}
              >
                Emergency ({emergencyInstallSites.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveFilter('ready')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeFilter === 'ready'
                    ? 'bg-white text-slate-900 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ready ({readyToScheduleSites.length})
              </button>
            </div>

            {/* Revocable Location Sharing & Unload Map Controls */}
            <div className="flex items-center gap-1.5">
              {mapConsentMode === 'map_with_location' ? (
                <button
                  type="button"
                  onClick={handleRevokeLocation}
                  title="Stop sharing your device location with the map"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  {locatingUser ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LocateFixed className="w-3.5 h-3.5" />
                  )}
                  <span>{locatingUser ? 'Locating...' : 'Location On'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onChangeMapConsent('map_with_location')}
                  title="Optionally share your location on the Cape Cod map"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <LocateOff className="w-3.5 h-3.5 text-slate-500" />
                  <span>Share Location</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleHideMap}
                title="Hide map to save Google Maps loads"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Hide Map</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Explicit Consent Gate (Zero Dynamic Map / Routes API calls until accepted) */}
      {mapConsentMode === 'unset' ? (
        <div className="px-6 py-10 sm:py-14 bg-slate-50/80 flex flex-col items-center justify-center text-center">
          <div className="w-11 h-11 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center mb-3.5">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h4 className="text-base font-bold text-slate-900 max-w-md">
            Load Interactive Cape Cod Map
          </h4>
          <p className="text-xs text-slate-600 mt-1.5 max-w-lg leading-relaxed">
            <span className="font-mono tabular-nums font-semibold text-slate-800">
              {scheduledInstallSites.length}
            </span>{' '}
            scheduled install{scheduledInstallSites.length === 1 ? '' : 's'} and{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-800">
              {capeCodActiveInstalls.length}
            </span>{' '}
            active Cape Cod site{capeCodActiveInstalls.length === 1 ? '' : 's'} are ready to view.
            The map loads only when you choose so you stay well inside free monthly Google Maps limits.
          </p>

          <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 w-full max-w-lg">
            <button
              type="button"
              onClick={() => onChangeMapConsent('map_with_location')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap transition-colors cursor-pointer"
            >
              <LocateFixed className="w-4 h-4 shrink-0" />
              <span>Allow Location &amp; Load Cape Cod Map</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMapConsent('map_only')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap transition-colors cursor-pointer"
            >
              <MapPin className="w-4 h-4 shrink-0 text-blue-700" />
              <span>Load Map Without Sharing Location</span>
            </button>
          </div>

          <p className="mt-4 text-[11px] text-slate-500 max-w-lg leading-relaxed">
            Location sharing is optional and can be turned off with one click at any time. Using the
            interactive map is subject to the{' '}
            <a
              href={GOOGLE_MAPS_TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-medium text-blue-700 hover:text-blue-900"
            >
              Google Maps Additional Terms of Service
            </a>{' '}
            and{' '}
            <a
              href={GOOGLE_PRIVACY_POLICY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-medium text-blue-700 hover:text-blue-900"
            >
              Google Privacy Policy
            </a>
            .
          </p>
        </div>
      ) : (
        <>
          {/* Map Canvas Container — explicit height prevents collapse; locked to Cape Cod, MA */}
          <div className="relative w-full h-[480px] sm:h-[540px]">
            <GoogleMap
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              defaultCenter={CAPE_COD_CENTER}
              defaultZoom={10}
              minZoom={9}
              restriction={{
                latLngBounds: { ...CAPE_COD_BOUNDS },
                strictBounds: true,
              }}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={true}
              style={{ width: '100%', height: '100%' }}
              className="w-full h-full"
            >
              <OnDemandRouteLayer
                hqOrigin={hqOrigin}
                routeTarget={activeRouteTarget}
                requestNonce={routeRequestNonce}
                onLoadingChange={setRouteLoading}
                onRouteComputed={setSelectedRouteMetrics}
                onRouteError={setRouteError}
              />

              <CapeCodViewportFitter points={allCapePoints} triggerKey={fitTriggerKey} />

              {/* Shop HQ Marker */}
              {hqOrigin && workspace && (
                <AdvancedMarker
                  position={hqOrigin}
                  title={`${workspace.companyName} HQ`}
                  zIndex={35}
                >
                  <div className="flex items-center gap-1 px-2 py-1 bg-slate-900 text-white text-[11px] font-semibold rounded shadow-md border border-white">
                    <Building2 className="w-3 h-3" />
                    <span>HQ</span>
                  </div>
                </AdvancedMarker>
              )}

              {/* Optional User Current Location Marker (only when explicitly shared) */}
              {userLocation && (
                <AdvancedMarker
                  position={userLocation}
                  title="Your shared location"
                  zIndex={38}
                >
                  <div className="flex items-center gap-1 px-2 py-1 bg-emerald-700 text-white text-[11px] font-semibold rounded shadow-md border-2 border-white">
                    <LocateFixed className="w-3 h-3" />
                    <span>You</span>
                  </div>
                </AdvancedMarker>
              )}

              {/* Install Job Site Markers */}
              {visibleInstallSites.map((item) => {
                const { job } = item;
                const isEmergency = job.urgency === 'emergency';
                const isToday = todayIdSet.has(job.id);
                const isScheduled = Boolean(job.startDate.trim());
                const isSelected = selectedItem?.job.id === job.id;
                const daysLabel = formatDurationDays(job.durationDays);
                const pinLabel = getShortPinLabel(job.customerName);

                return (
                  <AdvancedMarker
                    key={job.id}
                    position={{ lat: item.lat, lng: item.lng }}
                    title={`Install: ${job.customerName}${job.startDate ? ` (${formatShortDate(job.startDate)})` : ''}${job.jobType ? ` · ${job.jobType}` : ''}`}
                    zIndex={isSelected ? 45 : isEmergency ? 30 : isToday ? 22 : isScheduled ? 18 : 15}
                    onClick={() => handleSelectPin(job.id)}
                  >
                    <div
                      className={`flex items-center gap-1 px-2 py-1 text-white text-[11px] font-semibold rounded shadow-md cursor-pointer transition-transform ${
                        isSelected ? 'scale-110 ring-2 ring-slate-900 ring-offset-1' : 'hover:scale-105'
                      } ${
                        isEmergency
                          ? 'bg-red-600 border-2 border-white'
                          : isToday
                            ? 'bg-blue-700 border border-white'
                            : isScheduled
                              ? 'bg-teal-700 border border-white'
                              : 'bg-amber-600 border border-white'
                      }`}
                    >
                      {isEmergency ? (
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                      ) : (
                        <Wrench className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate max-w-[96px]">{pinLabel}</span>
                      {daysLabel && (
                        <span className="font-mono text-[10px] opacity-90">{daysLabel}d</span>
                      )}
                    </div>
                  </AdvancedMarker>
                );
              })}
            </GoogleMap>

            {/* Floating Inspector Card on Marker Click */}
            {selectedItem && (
              <div className="absolute bottom-4 left-4 right-4 sm:right-auto sm:w-88 bg-white border border-slate-200 rounded-lg shadow-lg p-3.5 z-30">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`font-semibold ${URGENCY_META[selectedItem.job.urgency].textClass}`}
                      >
                        {URGENCY_META[selectedItem.job.urgency].label} Install
                      </span>
                      {selectedItem.job.durationDays > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-mono">
                            {formatDurationDays(selectedItem.job.durationDays)}d
                          </span>
                        </>
                      )}
                      {selectedItem.job.startDate.trim() && (
                        <>
                          <span>·</span>
                          <span>{formatShortDate(selectedItem.job.startDate)}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1 mt-0.5 min-w-0">
                      <h4 className="text-sm font-semibold text-slate-900 truncate">
                        {selectedItem.job.customerName}
                      </h4>
                      <CopyNameButton name={selectedItem.job.customerName} />
                    </div>
                    {selectedItem.job.jobType && (
                      <p className="text-xs text-slate-600 mt-0.5">{selectedItem.job.jobType}</p>
                    )}
                    <p className="text-xs text-slate-500 mt-1 truncate">
                      {selectedItem.job.address}
                    </p>
                    <p className="text-xs text-slate-600 mt-1">
                      Crew:{' '}
                      {selectedItem.job.assignedTechIds.length > 0
                        ? selectedItem.job.assignedTechIds
                            .map((id) => techById[id]?.name || 'Tech')
                            .join(', ')
                        : 'Unassigned'}
                    </p>
                    {activeMetricsForSelected && activeMetricsForSelected.distanceMeters > 0 && (
                      <p className="text-xs font-mono tabular-nums text-blue-700 font-semibold mt-1.5">
                        From HQ: {formatDistanceMiles(activeMetricsForSelected.distanceMeters)} ·{' '}
                        {formatDriveMinutes(activeMetricsForSelected.durationSeconds)} drive
                      </p>
                    )}
                    {routeError && (
                      <p className="text-[11px] text-amber-800 mt-1">{routeError}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedJobId(null);
                      setRouteRequestedJobId(null);
                      setSelectedRouteMetrics(null);
                      setRouteError('');
                    }}
                    aria-label="Close site details"
                    className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* On-Demand Route + Free External Directions + Open Details */}
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {hqOrigin && (
                      <button
                        type="button"
                        disabled={routeLoading}
                        onClick={handleCalculateRouteFromHq}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                      >
                        {routeLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Route className="w-3 h-3" />
                        )}
                        <span>
                          {activeMetricsForSelected ? 'Refresh Route' : 'Route from HQ'}
                        </span>
                      </button>
                    )}
                    {selectedDirectionsUrl && (
                      <a
                        href={selectedDirectionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded transition-colors whitespace-nowrap"
                      >
                        <Navigation className="w-3 h-3 text-blue-700" />
                        <span>Directions</span>
                      </a>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onSelectInstallJob?.(selectedItem.job);
                      setSelectedJobId(null);
                      setRouteRequestedJobId(null);
                      setSelectedRouteMetrics(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap cursor-pointer"
                  >
                    <span>Open Details</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Compliance & On-Demand Pin Refresh Footer Bar */}
          <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              {locationNotice && (
                <span className="text-amber-800 font-medium">{locationNotice}</span>
              )}
              {pinStatusMessage && (
                <span className="text-blue-800 font-medium">{pinStatusMessage}</span>
              )}
              {!locationNotice && !pinStatusMessage && (
                <span>
                  Routes run only when clicked ·{' '}
                  <a
                    href={GOOGLE_MAPS_TERMS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-slate-800"
                  >
                    Google Maps Terms
                  </a>{' '}
                  ·{' '}
                  <a
                    href={GOOGLE_PRIVACY_POLICY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-slate-800"
                  >
                    Privacy Policy
                  </a>
                </span>
              )}
            </div>

            {jobsNeedingPinRefresh.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono tabular-nums text-amber-800">
                  {jobsNeedingPinRefresh.length} job
                  {jobsNeedingPinRefresh.length === 1 ? '' : 's'} need
                  {jobsNeedingPinRefresh.length === 1 ? 's' : ''} a map pin
                </span>
                <button
                  type="button"
                  disabled={pinningJob || !placesLib}
                  onClick={() => void handlePinNextJob()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  {pinningJob ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <MapPin className="w-3 h-3" />
                  )}
                  <span>Pin Next Job</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
