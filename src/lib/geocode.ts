import { isBackendApiAvailable } from './serverClock';

export interface SearchAddressItem {
  address: string;
  latitude: number;
  longitude: number;
}

function formatNominatimAddress(data: {
  display_name?: string;
  address?: Record<string, string>;
}): string {
  const addr = data.address ?? {};
  const parts = [
    addr.road || addr.pedestrian || addr.residential,
    addr.house_number,
    addr.suburb || addr.village || addr.neighbourhood,
    addr.city_district || addr.town || addr.city || addr.county,
    addr.state,
  ].filter(Boolean);
  const formatted = parts.length > 0 ? parts.join(', ') : (data.display_name || '');
  return formatted.slice(0, 250);
}

/**
 * Reverse geocodes GPS coordinates to a readable Indonesian street address.
 * Uses backend `/api/geocode/reverse` first when available, with direct CORS Nominatim fallback
 * when running on static hosting (e.g., Netlify).
 */
export async function reverseGeocodeAddress(lat: number, lng: number): Promise<string> {
  if (await isBackendApiAvailable()) {
    try {
      const res = await fetch(
        `/api/geocode/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      );
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const text = await res.text();
        const data = text ? (JSON.parse(text) as { address?: string }) : {};
        if (data.address) return data.address;
      }
    } catch {
      // Fall through to direct CORS Nominatim lookup
    }
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat.toFixed(6)
    )}&lon=${encodeURIComponent(lng.toFixed(6))}&accept-language=id&addressdetails=1`;
    const directRes = await fetch(url);
    if (directRes.ok) {
      const text = await directRes.text();
      const data = JSON.parse(text) as {
        display_name?: string;
        address?: Record<string, string>;
      };
      return formatNominatimAddress(data);
    }
  } catch {
    // Ignore if offline or blocked
  }

  return '';
}

/**
 * Searches Indonesian street/area addresses to get exact coordinates.
 */
export async function searchGeocodeAddress(queryText: string): Promise<SearchAddressItem[]> {
  const q = queryText.trim();
  if (q.length < 3) return [];

  if (await isBackendApiAvailable()) {
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(q)}`);
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const text = await res.text();
        const data = text ? (JSON.parse(text) as { results?: SearchAddressItem[]; error?: string }) : {};
        if (res.ok) return data.results ?? [];
      }
    } catch {
      // Fall through to direct CORS Nominatim lookup
    }
  }

  const directUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
    q
  )}&countrycodes=id&accept-language=id&limit=5`;
  const directRes = await fetch(directUrl);
  if (!directRes.ok) {
    throw new Error('Gagal mencari alamat dari layanan peta.');
  }
  const raw = await directRes.text();
  const items = JSON.parse(raw) as Array<{
    display_name?: string;
    lat?: string;
    lon?: string;
  }>;
  return items
    .map((item) => ({
      address: String(item.display_name || '').slice(0, 250),
      latitude: Number(item.lat),
      longitude: Number(item.lon),
    }))
    .filter(
      (item) =>
        item.address && Number.isFinite(item.latitude) && Number.isFinite(item.longitude)
    );
}
