export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
  source: 'gps' | 'network';
  timestamp: number;
}

export interface GeoOptions {
  targetAccuracyMeters?: number;
  timeoutMs?: number;
  onProgress?: (fix: GeoFix) => void;
}

/**
 * High-accuracy Android & mobile geolocation helper using watchPosition.
 * Avoids stale cached fixes (maximumAge: 0) and progressively waits for
 * satellite GPS to refine accuracy instead of returning the first coarse cell fix.
 */
export async function getBestEffortPosition(options: GeoOptions = {}): Promise<GeoFix> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Perangkat atau browser Anda tidak mendukung layanan lokasi GPS.');
  }

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error('Akses GPS memerlukan koneksi HTTPS yang aman.');
  }

  const targetAccuracy = options.targetAccuracyMeters ?? 25;
  const timeoutMs = options.timeoutMs ?? 12000;

  return new Promise<GeoFix>((resolve, reject) => {
    let settled = false;
    let bestFix: GeoFix | null = null;
    let permissionDenied = false;
    let watchId: number | null = null;
    let timerId: number | null = null;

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
        const acc = Math.round(pos.coords.accuracy);
        const fix: GeoFix = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: acc,
          source: acc <= 80 ? 'gps' : 'network',
          timestamp: Date.now(),
        };

        if (!bestFix || fix.accuracy < bestFix.accuracy) {
          bestFix = fix;
          options.onProgress?.(fix);
        }

        if (fix.accuracy <= targetAccuracy) {
          finishSuccess(fix);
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
        maximumAge: 0,
        timeout: timeoutMs,
      }
    );

    timerId = window.setTimeout(() => {
      if (settled) return;
      if (bestFix) {
        finishSuccess(bestFix);
        return;
      }
      if (permissionDenied) {
        finishError(
          'Izin lokasi ditolak. Buka ikon gembok/izin di Chrome lalu aktifkan Lokasi dan nyalakan GPS HP.'
        );
        return;
      }

      // Cleanup high-accuracy watch before trying quick coarse fallback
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
          maximumAge: 0,
          timeout: 7000,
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
