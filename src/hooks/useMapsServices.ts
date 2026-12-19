import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';

/**
 * Geographic boundaries for Cape Cod, Massachusetts (map lock)
 * and Massachusetts statewide (Google Places address suggestions).
 */
export const DEFAULT_SHOP_HQ_ADDRESS = '21 Fruean Ave Unit L, South Yarmouth, MA 02664';

export const CAPE_COD_CENTER = { lat: 41.7003, lng: -70.3002 };

export const CAPE_COD_BOUNDS = {
  south: 41.45,
  west: -70.82,
  north: 42.12,
  east: -69.85,
} as const;

export const MASSACHUSETTS_BOUNDS = {
  south: 41.18,
  west: -73.51,
  north: 42.89,
  east: -69.92,
} as const;

/**
 * Google Maps Platform Service Specific Terms allow caching lat/lng coordinates
 * for up to 30 consecutive calendar days, while place_id may be stored indefinitely.
 */
export const COORDS_CACHE_MAX_DAYS = 30;
const COORDS_CACHE_MAX_MS = COORDS_CACHE_MAX_DAYS * 24 * 60 * 60 * 1000;

export const GOOGLE_MAPS_TERMS_URL = 'https://maps.google.com/help/terms_maps/';
export const GOOGLE_PRIVACY_POLICY_URL = 'https://policies.google.com/privacy';
export const GOOGLE_MAPS_PLATFORM_TERMS_URL = 'https://cloud.google.com/maps-platform/terms';
export const GOOGLE_MAPS_PRICING_URL = 'https://mapsplatform.google.com/pricing/';

export type MapConsentMode = 'unset' | 'map_only' | 'map_with_location';

const MAP_CONSENT_STORAGE_KEY = 'monomoy_maps_consent_v1';

export function readMapConsentMode(): MapConsentMode {
  try {
    const raw = window.localStorage.getItem(MAP_CONSENT_STORAGE_KEY);
    if (raw === 'map_only' || raw === 'map_with_location') {
      return raw;
    }
    return 'unset';
  } catch {
    return 'unset';
  }
}

export function writeMapConsentMode(mode: MapConsentMode): void {
  try {
    if (mode === 'unset') {
      window.localStorage.removeItem(MAP_CONSENT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(MAP_CONSENT_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Returns true if cached coordinates are within the 30-day ToS cache window.
 * Legacy documents without coordsCachedAt are allowed to render initially while
 * flagging themselves eligible for on-demand refresh.
 */
export function isCoordsCacheExpired(coordsCachedAt?: string): boolean {
  if (!coordsCachedAt || !coordsCachedAt.trim()) return false;
  const parsed = Date.parse(coordsCachedAt);
  if (!Number.isFinite(parsed)) return false;
  return Date.now() - parsed > COORDS_CACHE_MAX_MS;
}

export function isWithinBounds(
  lat: number,
  lng: number,
  bounds: { south: number; west: number; north: number; east: number }
): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return false;
  }
  return lat >= bounds.south && lat <= bounds.north && lng >= bounds.west && lng <= bounds.east;
}

export function isInMassachusettsText(text: string): boolean {
  const value = text.trim();
  if (!value) return false;
  return /,\s*MA(\s+\d{5}(-\d{4})?)?(\s*,\s*USA)?\b/i.test(value) || /\bMassachusetts\b/i.test(value);
}

export function checkAndNotifyMapsQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError') ||
    msg.includes('429')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return true;
  }
  return false;
}

/**
 * Builds a standard zero-API-cost Google Maps Directions link that opens in a new tab.
 */
export function buildGoogleMapsDirectionsUrl(
  destinationAddress: string,
  originAddress?: string,
  destinationPlaceId?: string
): string {
  const params = new URLSearchParams({
    api: '1',
    travelmode: 'driving',
    destination: destinationAddress.trim(),
  });
  if (originAddress && originAddress.trim()) {
    params.set('origin', originAddress.trim());
  }
  if (destinationPlaceId && destinationPlaceId.trim()) {
    params.set('destination_place_id', destinationPlaceId.trim());
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export interface ResolvedAddress {
  address: string;
  lat: number;
  lng: number;
  placeId?: string;
  cachedAt?: string;
}

/**
 * Modern Places API (New) Autocomplete hook restricted strictly to Massachusetts addresses.
 * Uses AutocompleteSuggestion + AutocompleteSessionToken with locationRestriction + MA state filter.
 * Requests only Essentials SKU fields (id, formattedAddress, location) to maximize free monthly quota (10,000/mo).
 */
export function useAutocompleteSuggestions(inputString: string) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!placesLib) return;

    const trimmed = inputString.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
    if (!sessionTokenRef.current) {
      sessionTokenRef.current = new AutocompleteSessionToken();
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      try {
        const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: trimmed,
          sessionToken: sessionTokenRef.current!,
          includedRegionCodes: ['us'],
          locationRestriction: { ...MASSACHUSETTS_BOUNDS },
        });
        if (!cancelled) {
          // Rectangular bounds slightly touch RI/CT/NH/VT/NY borders; filter strictly to MA.
          const maOnly = (res.suggestions ?? []).filter((s) =>
            isInMassachusettsText(s.placePrediction?.text?.text || '')
          );
          setSuggestions(maOnly);
        }
      } catch (err) {
        checkAndNotifyMapsQuotaError(err);
        if (!cancelled) {
          setSuggestions([]);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, inputString]);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    setSuggestions([]);
  }, []);

  const selectSuggestion = useCallback(
    async (
      suggestion: google.maps.places.AutocompleteSuggestion
    ): Promise<ResolvedAddress | null> => {
      if (!placesLib || !suggestion.placePrediction) return null;
      try {
        const place = suggestion.placePrediction.toPlace();
        // Essentials SKU fields only (10,000 free calls/mo vs 5,000 for Pro fields)
        await place.fetchFields({
          fields: ['id', 'formattedAddress', 'location'],
        });
        resetSession();
        if (!place.location) return null;
        return {
          address: place.formattedAddress || suggestion.placePrediction.text.text,
          lat: place.location.lat(),
          lng: place.location.lng(),
          placeId: place.id || undefined,
          cachedAt: new Date().toISOString(),
        };
      } catch (err) {
        checkAndNotifyMapsQuotaError(err);
        return null;
      }
    },
    [placesLib, resetSession]
  );

  return {
    suggestions,
    isLoading,
    selectSuggestion,
    resetSession,
    isReady: Boolean(placesLib),
  };
}

/**
 * Refreshes coordinates for an existing permanent Google Place ID using the
 * Essentials Place Details tier (10,000 free/mo) to stay within the 30-day cache rule.
 */
export async function refreshPlaceById(
  placesLib: google.maps.PlacesLibrary,
  placeId: string
): Promise<ResolvedAddress | null> {
  const cleanedId = placeId.trim();
  if (!cleanedId) return null;
  try {
    const place = new placesLib.Place({ id: cleanedId });
    await place.fetchFields({
      fields: ['id', 'formattedAddress', 'location'],
    });
    if (!place.location) return null;
    return {
      address: place.formattedAddress || '',
      lat: place.location.lat(),
      lng: place.location.lng(),
      placeId: place.id || cleanedId,
      cachedAt: new Date().toISOString(),
    };
  } catch (err) {
    checkAndNotifyMapsQuotaError(err);
    return null;
  }
}

/**
 * Computes real road driving distance & duration between two coordinates
 * using the modern Routes library (Route.computeRoutes).
 */
export async function computeDrivingLeg(
  routesLib: google.maps.RoutesLibrary,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<{ distanceMeters: number; durationSeconds: number } | null> {
  try {
    const RouteClass = (
      routesLib as unknown as {
        Route?: {
          computeRoutes: (req: unknown) => Promise<{
            routes?: Array<{ distanceMeters?: number; durationMillis?: number }>;
          }>;
        };
      }
    ).Route;
    if (!RouteClass?.computeRoutes) return null;

    const { routes } = await RouteClass.computeRoutes({
      origin,
      destination,
      travelMode: 'DRIVING',
      fields: ['distanceMeters', 'durationMillis'],
    });

    const primary = routes?.[0];
    if (!primary) return null;

    return {
      distanceMeters: Math.round(primary.distanceMeters ?? 0),
      durationSeconds: Math.round((primary.durationMillis ?? 0) / 1000),
    };
  } catch (err) {
    checkAndNotifyMapsQuotaError(err);
    return null;
  }
}

/**
 * Fetches verified real-world locations on Cape Cod, Massachusetts using Places API (New)
 * Place.searchByText so sample install jobs stay strictly within Cape Cod.
 */
export async function searchNearbySampleSites(
  placesLib: google.maps.PlacesLibrary,
  _center: { lat: number; lng: number },
  areaLabel: string
): Promise<ResolvedAddress[]> {
  try {
    const capeLabel = areaLabel && isInMassachusettsText(areaLabel) ? areaLabel : 'Hyannis, Cape Cod, MA';
    const queries = [
      `commercial office building near ${capeLabel}`,
      `neighborhood community center on Cape Cod, MA`,
    ];
    const collected: ResolvedAddress[] = [];
    const seenAddresses = new Set<string>();
    const nowIso = new Date().toISOString();

    for (const textQuery of queries) {
      const response = await placesLib.Place.searchByText({
        textQuery,
        fields: ['id', 'formattedAddress', 'location'],
        region: 'us',
        locationRestriction: { ...CAPE_COD_BOUNDS },
        maxResultCount: 8,
      });

      for (const place of response.places ?? []) {
        if (!place.location || !place.formattedAddress) continue;
        if (!isInMassachusettsText(place.formattedAddress)) continue;
        const lat = place.location.lat();
        const lng = place.location.lng();
        if (!isWithinBounds(lat, lng, CAPE_COD_BOUNDS)) continue;
        if (seenAddresses.has(place.formattedAddress)) continue;
        seenAddresses.add(place.formattedAddress);
        collected.push({
          address: place.formattedAddress,
          lat,
          lng,
          placeId: place.id || undefined,
          cachedAt: nowIso,
        });
      }
    }

    return collected;
  } catch (err) {
    checkAndNotifyMapsQuotaError(err);
    return [];
  }
}

/**
 * Resolves a free-text street address (on explicit user action) into a verified Massachusetts
 * Google Places formattedAddress + permanent placeId + lat/lng using Essentials fields only.
 */
export async function resolveAddressText(
  placesLib: google.maps.PlacesLibrary,
  addressText: string,
  _biasCenter?: { lat: number; lng: number }
): Promise<ResolvedAddress | null> {
  const cleaned = addressText.trim();
  if (cleaned.length < 5) return null;

  try {
    const queryText = isInMassachusettsText(cleaned) ? cleaned : `${cleaned}, MA`;
    const request: google.maps.places.SearchByTextRequest = {
      textQuery: queryText,
      fields: ['id', 'formattedAddress', 'location'],
      region: 'us',
      locationRestriction: { ...MASSACHUSETTS_BOUNDS },
      maxResultCount: 5,
    };

    const response = await placesLib.Place.searchByText(request);
    const maMatch = (response.places ?? []).find(
      (place) =>
        Boolean(place.location) &&
        isInMassachusettsText(place.formattedAddress || '')
    );
    if (!maMatch || !maMatch.location) return null;

    return {
      address: maMatch.formattedAddress || cleaned,
      lat: maMatch.location.lat(),
      lng: maMatch.location.lng(),
      placeId: maMatch.id || undefined,
      cachedAt: new Date().toISOString(),
    };
  } catch (err) {
    checkAndNotifyMapsQuotaError(err);
    return null;
  }
}
