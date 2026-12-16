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
  onProgress?: (fix: GeoFix) => void;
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
      maximumAge: 5000,
      timeout: 10000,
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
 * Fast high-accuracy Android & mobile geolocation helper using watchPosition.
 * Resolves immediately at targetAccuracyMeters, or settles quickly (1.2s) once
 * a usable fresh fix (<= 85m) arrives instead of waiting for the full timeout.
 */
export async function getBestEffortPosition(options: GeoOptions = {}): Promise<GeoFix> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Perangkat atau browser Anda tidak mendukung layanan lokasi GPS.');
  }

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error('Akses GPS memerlukan koneksi HTTPS yang aman.');
  }

  const targetAccuracy = options.targetAccuracyMeters ?? 30;
  const settleMs = options.settleMs ?? 1200;
  const timeoutMs = options.timeoutMs ?? 6000;

  return new Promise<GeoFix>((resolve, reject) => {
    let settled = false;
    let bestFreshFix: GeoFix | null = null;
    let bestAnyFix: GeoFix | null = null;
    let permissionDenied = false;
    let watchId: number | null = null;
    let timerId: number | null = null;
    let settleTimerId: number | null = null;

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

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        const ageMs = pos.timestamp ? Math.max(0, now - pos.timestamp) : 0;
        const isFresh = ageMs <= 25000;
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

        if (isFresh && fix.accuracy <= targetAccuracy) {
          finishSuccess(fix);
          return;
        }

        if (isFresh && fix.accuracy <= 85 && settleTimerId === null) {
          settleTimerId = window.setTimeout(() => {
            const chosen = bestFreshFix || bestAnyFix;
            if (chosen) finishSuccess(chosen);
          }, settleMs);
        }
      },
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
        maximumAge: 3000,
        timeout: timeoutMs,
      }
    );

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
          maximumAge: 10000,
          timeout: 4500,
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
