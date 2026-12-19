export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
  source: 'gps' | 'network';
  timestamp: number;
}

export interface GeoOptions {
  targetAccuracyMeters?: number;
  settleMs?: number;
  timeoutMs?: number;
  storeTarget?: { lat: number; lng: number; radiusMeters: number };
  onProgress?: (fix: GeoFix) => void;
}

function quickDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function isDefaultStoreCoords(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return true;
  }
  return Math.abs(lat - -6.2) < 0.0001 && Math.abs(lng - 106.816666) < 0.0001;
}

/**
 * Starts a continuous realtime geolocation watcher while the scanner is active,
 * keeping GPS warm so QR submission finishes with zero GPS wait.
 */
export function subscribeRealtimePosition(
  onFix: (fix: GeoFix) => void,
  onPermissionDenied?: () => void
): () => void {
  if (
    typeof navigator === 'undefined' ||
    !navigator.geolocation ||
    (typeof window !== 'undefined' && !window.isSecureContext)
  ) {
    return () => {};
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const acc = Math.round(pos.coords.accuracy);
      onFix({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: acc,
        source: acc <= 80 ? 'gps' : 'network',
        timestamp: Date.now(),
      });
    },
    (err) => {
      if (err && err.code === 1) {
        onPermissionDenied?.();
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 10000,
      timeout: 8000,
    }
  );

  return () => {
    try {
      navigator.geolocation.clearWatch(watchId);
    } catch {
      // ignore
    }
  };
}

/**
 * Ultra-fast Android geolocation helper.
 * - Uses recent FusedLocation (maximumAge: 15s) to avoid cold 10-second waits.
 * - Resolves IMMEDIATELY (0ms extra wait) if accuracy <= targetAccuracyMeters
 *   OR if the fix is already within storeTarget.radiusMeters.
 * - Races a network fallback after 1.8s so indoor Android devices never stall.
 */
export async function getBestEffortPosition(options: GeoOptions = {}): Promise<GeoFix> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Perangkat atau browser Anda tidak mendukung layanan lokasi GPS.');
  }

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error('Akses GPS memerlukan koneksi HTTPS yang aman.');
  }

  const targetAccuracy = options.targetAccuracyMeters ?? 35;
  const settleMs = options.settleMs ?? 350;
  const timeoutMs = options.timeoutMs ?? 2600;
  const storeTarget = options.storeTarget;

  return new Promise<GeoFix>((resolve, reject) => {
    let settled = false;
    let bestFreshFix: GeoFix | null = null;
    let bestAnyFix: GeoFix | null = null;
    let permissionDenied = false;
    let watchId: number | null = null;
    let timerId: number | null = null;
    let settleTimerId: number | null = null;
    let raceTimerId: number | null = null;

    const cleanup = () => {
      if (watchId !== null) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {
          // ignore
        }
        watchId = null;
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (settleTimerId !== null) {
        window.clearTimeout(settleTimerId);
        settleTimerId = null;
      }
      if (raceTimerId !== null) {
        window.clearTimeout(raceTimerId);
        raceTimerId = null;
      }
    };

    const finishSuccess = (fix: GeoFix) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(fix);
    };

    const finishError = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    const acceptCandidate = (pos: GeolocationPosition) => {
      if (settled) return;
      const now = Date.now();
      const ageMs = pos.timestamp ? Math.max(0, now - pos.timestamp) : 0;
      const isFresh = ageMs <= 30000;
      const acc = Math.round(pos.coords.accuracy);

      const fix: GeoFix = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: acc,
        source: acc <= 80 ? 'gps' : 'network',
        timestamp: now,
      };

      if (!bestAnyFix || fix.accuracy < bestAnyFix.accuracy) {
        bestAnyFix = fix;
      }

      if (isFresh && (!bestFreshFix || fix.accuracy < bestFreshFix.accuracy)) {
        bestFreshFix = fix;
        options.onProgress?.(fix);
      } else if (!bestFreshFix && bestAnyFix === fix) {
        options.onProgress?.(fix);
      }

      const insideStoreAlready =
        storeTarget &&
        Number.isFinite(storeTarget.lat) &&
        Number.isFinite(storeTarget.lng) &&
        !isDefaultStoreCoords(storeTarget.lat, storeTarget.lng) &&
        quickDistanceMeters(fix.lat, fix.lng, storeTarget.lat, storeTarget.lng) <=
          storeTarget.radiusMeters;

      if (isFresh && (fix.accuracy <= targetAccuracy || insideStoreAlready)) {
        finishSuccess(fix);
        return;
      }

      if (settleTimerId === null) {
        settleTimerId = window.setTimeout(() => {
          const chosen = bestFreshFix || bestAnyFix;
          if (chosen) finishSuccess(chosen);
        }, settleMs);
      }
    };

    watchId = navigator.geolocation.watchPosition(
      acceptCandidate,
      (err) => {
        if (err && err.code === 1) {
          permissionDenied = true;
          finishError(
            'Izin lokasi ditolak. Buka ikon gembok/izin di Chrome lalu aktifkan Lokasi dan nyalakan GPS HP.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 15000,
        timeout: timeoutMs,
      }
    );

    // Parallel low-power network location race after 800ms if GPS satellite hasn't answered yet
    raceTimerId = window.setTimeout(() => {
      if (settled || bestFreshFix || permissionDenied) return;
      navigator.geolocation.getCurrentPosition(
        acceptCandidate,
        () => {
          // Wait for main timer
        },
        {
          enableHighAccuracy: false,
          maximumAge: 30000,
          timeout: Math.max(1200, timeoutMs - 800),
        }
      );
    }, 800);

    timerId = window.setTimeout(() => {
      if (settled) return;
      const chosen = bestFreshFix || bestAnyFix;
      if (chosen) {
        finishSuccess(chosen);
        return;
      }
      if (permissionDenied) {
        finishError(
          'Izin lokasi ditolak. Buka ikon gembok/izin di Chrome lalu aktifkan Lokasi dan nyalakan GPS HP.'
        );
        return;
      }

      cleanup();
      navigator.geolocation.getCurrentPosition(
        (fallbackPos) => {
          const acc = Math.round(fallbackPos.coords.accuracy);
          resolve({
            lat: fallbackPos.coords.latitude,
            lng: fallbackPos.coords.longitude,
            accuracy: acc,
            source: acc <= 80 ? 'gps' : 'network',
            timestamp: Date.now(),
          });
        },
        (fallbackErr) => {
          if (fallbackErr && fallbackErr.code === 1) {
            reject(
              new Error(
                'Izin lokasi ditolak. Aktifkan GPS HP dan izinkan akses lokasi pada browser.'
              )
            );
            return;
          }
          reject(
            new Error(
              'Gagal mengunci GPS. Nyalakan Lokasi + Akurasi Lokasi Google di pengaturan HP, dekati pintu/area terbuka, lalu coba lagi.'
            )
          );
        },
        {
          enableHighAccuracy: false,
          maximumAge: 30000,
          timeout: 1200,
        }
      );
    }, timeoutMs);
  });
}

/**
 * Extracts latitude/longitude from pasted Google Maps URLs or plain "lat, lng" text.
 */
export function parseGoogleMapsCoordinates(input: string): { lat: number; lng: number } | null {
  const text = input.trim();
  if (!text) return null;

  const patterns = [
    /[?&](?:q|ll|query|destination|center)=\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/,
  ];

  for (const regex of patterns) {
    const match = regex.exec(text);
    if (match) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
      ) {
        return { lat, lng };
      }
    }
  }
  return null;
}

export function isGoogleMapsShareUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'maps.app.goo.gl' ||
      host === 'goo.gl' ||
      host.endsWith('.google.com') ||
      host === 'google.com' ||
      host.endsWith('.google.co.id') ||
      host === 'google.co.id'
    );
  } catch {
    return false;
  }
}
