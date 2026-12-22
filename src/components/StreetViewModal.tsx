import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { AlertCircle, Compass, ExternalLink, Loader2, X } from 'lucide-react';
import {
  checkAndNotifyMapsQuotaError,
  resolveAddressText,
} from '../hooks/useMapsServices';

export interface StreetViewTarget {
  label?: string;
  address: string;
  lat?: number;
  lng?: number;
}

interface StreetViewModalProps {
  target: StreetViewTarget | null;
  onClose: () => void;
}

interface StreetViewMatch {
  panoId: string;
  heading: number;
  imageDate?: string;
  cameraLat: number;
  cameraLng: number;
  targetLat: number;
  targetLng: number;
  resolvedAddress: string;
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

export const StreetViewModal: React.FC<StreetViewModalProps> = ({ target, onClose }) => {
  const placesLib = useMapsLibrary('places');
  const streetViewLib = useMapsLibrary('streetView');

  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const [statusMessage, setStatusMessage] = useState('');
  const [match, setMatch] = useState<StreetViewMatch | null>(null);
  const [fallbackCoords, setFallbackCoords] = useState<{ lat: number; lng: number } | null>(null);

  const panoContainerRef = useRef<HTMLDivElement | null>(null);
  const panoInstanceRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const requestIdRef = useRef(0);

  // Escape key closes modal
  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const loadPanorama = useCallback(
    async (nextTarget: StreetViewTarget) => {
      const reqId = ++requestIdRef.current;
      setStatus('loading');
      setStatusMessage('');
      setMatch(null);
      setFallbackCoords(null);
      panoInstanceRef.current = null;

      if (!streetViewLib) {
        setStatus('error');
        setStatusMessage('Google Street View is still loading. Please try again in a moment.');
        return;
      }

      let lat = typeof nextTarget.lat === 'number' && Number.isFinite(nextTarget.lat) ? nextTarget.lat : 0;
      let lng = typeof nextTarget.lng === 'number' && Number.isFinite(nextTarget.lng) ? nextTarget.lng : 0;
      let resolvedAddress = nextTarget.address.trim();

      if (lat === 0 && lng === 0) {
        if (!placesLib || !resolvedAddress) {
          setStatus('unavailable');
          setStatusMessage('Unable to locate coordinates for this address.');
          return;
        }
        const resolved = await resolveAddressText(placesLib, resolvedAddress);
        if (requestIdRef.current !== reqId) return;
        if (!resolved) {
          setStatus('unavailable');
          setStatusMessage(
            'Could not resolve this address via Google Places. Open the job details to verify the street address.'
          );
          return;
        }
        lat = resolved.lat;
        lng = resolved.lng;
        resolvedAddress = resolved.address || resolvedAddress;
      }

      setFallbackCoords({ lat, lng });

      const svService = new streetViewLib.StreetViewService();
      const coords = { lat, lng };

      const tryLookup = async (
        radius: number,
        source: google.maps.StreetViewSource
      ): Promise<google.maps.StreetViewResponse | null> => {
        try {
          return await svService.getPanorama({
            location: coords,
            radius,
            preference: streetViewLib.StreetViewPreference.NEAREST,
            source,
          });
        } catch (err) {
          checkAndNotifyMapsQuotaError(err);
          return null;
        }
      };

      const response =
        (await tryLookup(60, streetViewLib.StreetViewSource.OUTDOOR)) ||
        (await tryLookup(150, streetViewLib.StreetViewSource.DEFAULT));

      if (requestIdRef.current !== reqId) return;

      const panoId = response?.data?.location?.pano;
      if (!response || !panoId) {
        setStatus('unavailable');
        setStatusMessage(
          'No Google Street View imagery was found within 150 meters of this address (common on private roads or wooded driveways).'
        );
        return;
      }

      const cameraLatLng = response.data.location?.latLng;
      const cameraLat = cameraLatLng ? cameraLatLng.lat() : coords.lat;
      const cameraLng = cameraLatLng ? cameraLatLng.lng() : coords.lng;
      const heading = cameraLatLng
        ? computeHeadingDegrees({ lat: cameraLat, lng: cameraLng }, coords)
        : 0;

      setMatch({
        panoId,
        heading,
        imageDate: response.data.imageDate || undefined,
        cameraLat,
        cameraLng,
        targetLat: coords.lat,
        targetLng: coords.lng,
        resolvedAddress,
      });
      setStatus('ready');
    },
    [placesLib, streetViewLib]
  );

  useEffect(() => {
    if (!target) {
      panoInstanceRef.current = null;
      return;
    }
    void loadPanorama(target);
  }, [target, loadPanorama]);

  useEffect(() => {
    if (!target || status !== 'ready' || !match || !streetViewLib || !panoContainerRef.current) {
      return;
    }

    const container = panoContainerRef.current;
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

    const resizeTimer = window.setTimeout(() => {
      if (panoInstanceRef.current && window.google?.maps?.event) {
        window.google.maps.event.trigger(panoInstanceRef.current, 'resize');
      }
    }, 60);

    return () => {
      window.clearTimeout(resizeTimer);
      panoInstanceRef.current = null;
    };
  }, [target, status, match, streetViewLib]);

  if (!target) return null;

  const googleMapsUrl = match
    ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${match.cameraLat},${match.cameraLng}&heading=${match.heading}&pitch=0`
    : fallbackCoords
      ? `https://www.google.com/maps/search/?api=1&query=${fallbackCoords.lat},${fallbackCoords.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target.address)}`;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Street View for ${target.label || target.address}`}
        className="w-full max-w-4xl bg-white border border-blue-200 rounded-lg shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-gradient-to-r from-blue-900 to-blue-800 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Compass className="w-4 h-4 text-emerald-300 shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-white truncate">
                {target.label && <span className="truncate">{target.label}</span>}
                {target.label && <span className="text-blue-300">·</span>}
                <span className="font-medium text-blue-100 truncate">
                  {match?.resolvedAddress || target.address}
                </span>
              </div>
              {match?.imageDate && (
                <div className="text-[11px] font-mono text-blue-200/90">
                  Google Street View · Imagery {match.imageDate}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-white/15 hover:bg-white/25 rounded-md transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open in Google Maps</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Street View"
              className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        {status === 'loading' && (
          <div className="h-[420px] flex flex-col items-center justify-center gap-2.5 bg-slate-50 text-xs text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
            <span>Loading Google Street View for {target.address}...</span>
          </div>
        )}

        {(status === 'unavailable' || status === 'error') && (
          <div className="px-6 py-12 flex flex-col items-center justify-center text-center gap-2.5 bg-slate-50">
            <AlertCircle className="w-6 h-6 text-amber-600" />
            <p className="text-xs font-medium text-slate-700 max-w-md leading-relaxed">
              {statusMessage}
            </p>
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Location in Google Maps</span>
            </a>
          </div>
        )}

        {status === 'ready' && (
          <div
            ref={panoContainerRef}
            className="w-full h-[420px] sm:h-[500px] min-h-[300px] bg-slate-100"
          />
        )}
      </div>
    </div>
  );
};
