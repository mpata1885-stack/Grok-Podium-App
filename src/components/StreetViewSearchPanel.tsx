import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Building2,
  Compass,
  ExternalLink,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  checkAndNotifyMapsQuotaError,
  resolveAddressText,
  ResolvedAddress,
} from '../hooks/useMapsServices';
import { Workspace } from '../types/hvac';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';

interface StreetViewSearchPanelProps {
  workspace: Workspace | null;
}

interface StreetViewMatch {
  panoId: string;
  heading: number;
  imageDate?: string;
  description?: string;
  cameraLat: number;
  cameraLng: number;
}

function computeHeadingDegrees(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const bearing = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return Number.isFinite(bearing) ? Math.round(bearing) : 0;
}

export const StreetViewSearchPanel: React.FC<StreetViewSearchPanelProps> = ({
  workspace,
}) => {
  const placesLib = useMapsLibrary('places');
  const streetViewLib = useMapsLibrary('streetView');

  const [queryText, setQueryText] = useState('');
  const [selectedAddress, setSelectedAddress] = useState<ResolvedAddress | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable' | 'error'>(
    'idle'
  );
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [match, setMatch] = useState<StreetViewMatch | null>(null);

  const panoContainerRef = useRef<HTMLDivElement | null>(null);
  const panoContainerElRef = useRef<HTMLDivElement | null>(null);
  const panoInstanceRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const requestCounterRef = useRef(0);

  const loadStreetViewForLocation = useCallback(
    async (resolved: ResolvedAddress) => {
      const requestId = ++requestCounterRef.current;
      setSelectedAddress(resolved);
      setQueryText(resolved.address);
      setMatch(null);
      setStatusMessage('');

      if (!streetViewLib) {
        setStatus('error');
        setStatusMessage('Google Street View is still loading. Please try again in a moment.');
        return;
      }

      setStatus('loading');

      const svService = new streetViewLib.StreetViewService();
      const target = { lat: resolved.lat, lng: resolved.lng };

      const tryLookup = async (
        radius: number,
        source: google.maps.StreetViewSource
      ): Promise<google.maps.StreetViewResponse | null> => {
        try {
          const response = await svService.getPanorama({
            location: target,
            radius,
            preference: streetViewLib.StreetViewPreference.NEAREST,
            source,
          });
          return response;
        } catch (err) {
          checkAndNotifyMapsQuotaError(err);
          return null;
        }
      };

      // Check closest outdoor street capture first, then widen for set-back Cape Cod driveways
      const response =
        (await tryLookup(60, streetViewLib.StreetViewSource.OUTDOOR)) ||
        (await tryLookup(150, streetViewLib.StreetViewSource.DEFAULT));

      if (requestCounterRef.current !== requestId) return;

      const panoId = response?.data?.location?.pano;
      if (!response || !panoId) {
        setStatus('unavailable');
        setStatusMessage(
          'No Google Street View imagery was found within 150 meters of this address (common on private roads or long wooded driveways).'
        );
        return;
      }

      const cameraLatLng = response.data.location?.latLng;
      const cameraLat = cameraLatLng ? cameraLatLng.lat() : target.lat;
      const cameraLng = cameraLatLng ? cameraLatLng.lng() : target.lng;
      const heading = cameraLatLng
        ? computeHeadingDegrees({ lat: cameraLat, lng: cameraLng }, target)
        : 0;

      setMatch({
        panoId,
        heading,
        imageDate: response.data.imageDate || undefined,
        description: response.data.location?.description || undefined,
        cameraLat,
        cameraLng,
      });
      setStatus('ready');
    },
    [streetViewLib]
  );

  // Mount or update interactive StreetViewPanorama when a panorama match is ready
  useEffect(() => {
    if (status !== 'ready' || !match || !streetViewLib || !panoContainerRef.current) {
      return;
    }

    const container = panoContainerRef.current;

    if (!panoInstanceRef.current || panoContainerElRef.current !== container) {
      panoContainerElRef.current = container;
      panoInstanceRef.current = new streetViewLib.StreetViewPanorama(container, {
        pano: match.panoId,
        pov: { heading: match.heading, pitch: 2 },
        zoom: 1,
        visible: true,
        addressControl: true,
        linksControl: true,
        panControl: true,
        zoomControl: true,
        fullscreenControl: true,
        enableCloseButton: false,
        motionTracking: false,
        motionTrackingControl: false,
      });
    } else {
      panoInstanceRef.current.setPano(match.panoId);
      panoInstanceRef.current.setPov({ heading: match.heading, pitch: 2 });
      panoInstanceRef.current.setZoom(1);
      panoInstanceRef.current.setVisible(true);
    }

    // Ensure proper tile sizing after React expands the panel container
    const resizeTimer = window.setTimeout(() => {
      if (panoInstanceRef.current && window.google?.maps?.event) {
        window.google.maps.event.trigger(panoInstanceRef.current, 'resize');
      }
    }, 60);

    return () => {
      window.clearTimeout(resizeTimer);
    };
  }, [status, match, streetViewLib]);

  // Clean up StreetViewPanorama references whenever the panorama container unmounts
  useEffect(() => {
    if (status !== 'ready') {
      panoInstanceRef.current = null;
      panoContainerElRef.current = null;
    }
  }, [status]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = queryText.trim();
    if (!trimmed) return;

    // If the text matches the already-selected address, reload its panorama directly
    if (selectedAddress && selectedAddress.address === trimmed) {
      await loadStreetViewForLocation(selectedAddress);
      return;
    }

    if (!placesLib) {
      setStatus('error');
      setStatusMessage('Google Places is still loading. Please try again in a moment.');
      return;
    }

    setStatus('loading');
    setStatusMessage('');
    const resolved = await resolveAddressText(placesLib, trimmed);
    if (!resolved) {
      setSelectedAddress(null);
      setMatch(null);
      setStatus('unavailable');
      setStatusMessage(
        'Could not locate that Massachusetts address. Pick a suggestion from the dropdown or include the street and town.'
      );
      return;
    }

    await loadStreetViewForLocation(resolved);
  };

  const handleClear = () => {
    requestCounterRef.current += 1;
    setQueryText('');
    setSelectedAddress(null);
    setMatch(null);
    setStatus('idle');
    setStatusMessage('');
    panoInstanceRef.current = null;
  };

  const googleMapsStreetViewUrl =
    match && selectedAddress
      ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${match.cameraLat},${match.cameraLng}&heading=${match.heading}&pitch=0`
      : selectedAddress
        ? `https://www.google.com/maps/search/?api=1&query=${selectedAddress.lat},${selectedAddress.lng}`
        : null;

  return (
    <div className="bg-white border border-blue-200/80 rounded-lg shadow-xs">
      {/* Top Search Bar */}
      <div
        className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 bg-gradient-to-r from-blue-50/75 via-white to-white ${
          status === 'idle' ? 'rounded-lg' : 'rounded-t-lg'
        }`}
      >
        <div className="flex items-start gap-3 max-w-xl">
          <div className="p-2 rounded-md bg-blue-100/80 text-blue-700 shrink-0 mt-0.5">
            <Compass className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-blue-950">
              Address Street View Search
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Look up any Massachusetts address to inspect driveway access, parking, and exterior equipment placement.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleManualSubmit(e)}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 lg:max-w-2xl justify-end"
        >
          <div className="flex-1 min-w-[240px]">
            <AddressAutocompleteInput
              id="overview-streetview-search"
              value={queryText}
              hasCoordinates={Boolean(
                selectedAddress && selectedAddress.address === queryText
              )}
              placeholder="Search any MA address for Street View..."
              onChangeText={(text) => setQueryText(text)}
              onSelect={(resolved) => {
                void loadStreetViewForLocation(resolved);
              }}
              onClear={handleClear}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={!queryText.trim() || status === 'loading'}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md whitespace-nowrap transition-colors cursor-pointer"
            >
              {status === 'loading' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>Street View</span>
            </button>

            {workspace?.hasHq && (
              <button
                type="button"
                disabled={status === 'loading'}
                onClick={() =>
                  void loadStreetViewForLocation({
                    address: workspace.hqAddress,
                    lat: workspace.hqLat,
                    lng: workspace.hqLng,
                  })
                }
                title={`View Shop HQ (${workspace.hqAddress})`}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-md whitespace-nowrap transition-colors cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Shop HQ</span>
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Interactive Street View Viewer Container */}
      {status !== 'idle' && (
        <div className="border-t border-blue-200/80 rounded-b-lg overflow-hidden">
          {/* Viewer Subheader */}
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
              <span className="font-semibold text-slate-900 truncate">
                {selectedAddress?.address || queryText}
              </span>
              {match?.imageDate && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    Imagery {match.imageDate}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {googleMapsStreetViewUrl && (
                <a
                  href={googleMapsStreetViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:text-blue-900 hover:bg-blue-50 rounded transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in Google Maps</span>
                </a>
              )}
              <button
                type="button"
                onClick={handleClear}
                aria-label="Close Street View"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>
          </div>

          {status === 'loading' && (
            <div className="h-[340px] flex flex-col items-center justify-center gap-2 bg-slate-50 text-xs text-slate-600">
              <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
              <span>Checking Google Street View coverage...</span>
            </div>
          )}

          {(status === 'unavailable' || status === 'error') && (
            <div className="px-5 py-8 flex flex-col items-center justify-center text-center gap-2 bg-slate-50">
              <AlertCircle className="w-5 h-5 text-amber-600" />
              <p className="text-xs font-medium text-slate-700 max-w-md leading-relaxed">
                {statusMessage}
              </p>
              {googleMapsStreetViewUrl && (
                <a
                  href={googleMapsStreetViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Inspect location on Google Maps</span>
                </a>
              )}
            </div>
          )}

          {status === 'ready' && (
            <div
              ref={panoContainerRef}
              className="w-full h-[360px] sm:h-[420px] min-h-[260px] bg-slate-100"
            />
          )}
        </div>
      )}
    </div>
  );
};
