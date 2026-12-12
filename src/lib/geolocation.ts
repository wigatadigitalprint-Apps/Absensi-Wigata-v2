export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
  source: 'gps' | 'network';
}

function getPositionPromise(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

/**
 * Reliable mobile/indoor geolocation helper:
 * 1. Attempts high-accuracy GPS fix (8s timeout).
 * 2. On timeout/unavailable indoors, automatically falls back to Wi-Fi/cellular fix.
 */
export async function getBestEffortPosition(): Promise<GeoFix> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Perangkat atau browser Anda tidak mendukung layanan lokasi GPS.');
  }

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error('Akses GPS memerlukan koneksi HTTPS yang aman.');
  }

  try {
    const pos = await getPositionPromise({
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 10000,
    });
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: Math.round(pos.coords.accuracy),
      source: 'gps',
    };
  } catch (err) {
    const geoErr = err as GeolocationPositionError;
    if (geoErr && geoErr.code === 1) {
      throw new Error(
        'Izin lokasi ditolak. Buka Pengaturan Browser / Izin Situs di HP Anda lalu izinkan Lokasi untuk situs ini.'
      );
    }

    // Fallback to network/Wi-Fi location (works reliably indoors in print shops)
    try {
      const fallbackPos = await getPositionPromise({
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 60000,
      });
      return {
        lat: fallbackPos.coords.latitude,
        lng: fallbackPos.coords.longitude,
        accuracy: Math.round(fallbackPos.coords.accuracy),
        source: 'network',
      };
    } catch (fallbackErr) {
      const fb = fallbackErr as GeolocationPositionError;
      if (fb && fb.code === 1) {
        throw new Error(
          'Izin lokasi ditolak. Aktifkan GPS HP dan izinkan akses lokasi pada browser.'
        );
      }
      throw new Error(
        'Gagal mendapatkan koordinat lokasi. Pastikan GPS/Lokasi HP aktif (Mode Akurasi Tinggi) lalu coba lagi.'
      );
    }
  }
}
