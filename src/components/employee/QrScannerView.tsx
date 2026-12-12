import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CheckCircle2, MapPin, RefreshCw, AlertCircle, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { haversineDistanceMeters } from '../../lib/utils';
import type { AttendanceRecord, StoreSettings } from '../../types';

interface QrScannerViewProps {
  todayAttendance: AttendanceRecord | null;
  storeSettings: StoreSettings | null;
  onScanSuccess: () => void;
}

interface ScanApiResponse {
  mode?: 'check_in' | 'check_out';
  dateKey?: string;
  timeWib?: string;
  status?: string;
  lateMinutes?: number;
  distanceMeters?: number;
  message?: string;
  error?: string;
}

export const QrScannerView: React.FC<QrScannerViewProps> = ({
  todayAttendance,
  storeSettings,
  onScanSuccess,
}) => {
  const { firebaseUser } = useAuth();
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const processingRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const isCompletedToday = Boolean(todayAttendance?.checkInTimeWib && todayAttendance?.checkOutTimeWib);
  const nextActionLabel = !todayAttendance
    ? 'Scan 1: Catat Absen Masuk'
    : !todayAttendance.checkOutTimeWib
    ? 'Scan 2: Catat Absen Pulang'
    : 'Absensi Hari Ini Sudah Lengkap';

  const requestGps = (): Promise<{ lat: number; lng: number; accuracy: number }> => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Browser atau perangkat tidak mendukung GPS.'));
        return;
      }
      setGpsLoading(true);
      setGpsError(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const c = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
          };
          setCoords(c);
          setGpsLoading(false);
          resolve(c);
        },
        (err) => {
          setGpsLoading(false);
          const msg =
            err.code === err.PERMISSION_DENIED
              ? 'Izin lokasi GPS ditolak. Aktifkan izin lokasi browser untuk melakukan absensi.'
              : `Gagal membaca koordinat GPS (${err.message}).`;
          setGpsError(msg);
          reject(new Error(msg));
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });
  };

  useEffect(() => {
    requestGps().catch(() => {});
  }, []);

  const stopCamera = async () => {
    if (scannerRef.current) {
      try {
        const state = scannerRef.current.getState();
        if (state === 2 || state === 3) {
          await scannerRef.current.stop();
        }
        scannerRef.current.clear();
      } catch {
        // Ignore cleanup errors
      }
      scannerRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const submitScannedQr = async (qrPayload: string) => {
    if (processingRef.current || !firebaseUser) return;
    processingRef.current = true;
    setSubmitting(true);
    setResult(null);

    try {
      await stopCamera();
      const freshCoords = await requestGps();
      const idToken = await firebaseUser.getIdToken();

      const res = await fetch('/api/attendance/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          qrPayload,
          latitude: freshCoords.lat,
          longitude: freshCoords.lng,
        }),
      });

      const data = (await res.json()) as ScanApiResponse;
      if (!res.ok) {
        setResult({
          ok: false,
          text: data.error || 'Validasi absensi gagal. Pastikan Anda memindai QR resmi di area toko.',
        });
      } else {
        setResult({
          ok: true,
          text: data.message || 'Absensi berhasil tercatat pada server.',
        });
        onScanSuccess();
      }
    } catch (err) {
      setResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menghubungi server verifikasi absensi.',
      });
    } finally {
      setSubmitting(false);
      processingRef.current = false;
    }
  };

  const startCamera = async () => {
    setResult(null);
    if (isCompletedToday) return;
    try {
      // Ensure GPS permission is granted first or in parallel
      if (!coords) {
        await requestGps();
      }
      await stopCamera();
      setCameraActive(true);

      // Wait a tick for the container div to mount
      await new Promise((r) => setTimeout(r, 80));
      const html5Qr = new Html5Qrcode('wigata-qr-reader');
      scannerRef.current = html5Qr;

      await html5Qr.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
          aspectRatio: 1.0,
        },
        (decodedText) => {
          submitScannedQr(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch (err) {
      setCameraActive(false);
      setResult({
        ok: false,
        text:
          err instanceof Error
            ? `Tidak dapat membuka kamera: ${err.message}. Pastikan izin kamera diizinkan.`
            : 'Gagal mengakses kamera belakang perangkat.',
      });
    }
  };

  const previewDistance =
    coords && storeSettings
      ? haversineDistanceMeters(coords.lat, coords.lng, storeSettings.latitude, storeSettings.longitude)
      : null;

  const isWithinRadius =
    previewDistance !== null && storeSettings ? previewDistance <= storeSettings.radiusMeters : null;

  return (
    <div className="space-y-5">
      {/* Status Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-semibold text-red-600">Mode Absensi QR</p>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900">{nextActionLabel}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Arahkan kamera belakang HP ke poster QR resmi toko Wigata Digitalprint.
            </p>
          </div>
          <button
            type="button"
            onClick={() => requestGps().catch(() => {})}
            disabled={gpsLoading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${gpsLoading ? 'animate-spin' : ''}`} />
            <span>{gpsLoading ? 'Mencari GPS...' : 'Perbarui Lokasi GPS'}</span>
          </button>
        </div>

        {/* GPS Info Row */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <MapPin className="h-4 w-4 text-[#0B1F3A]" />
            {coords ? (
              <span className="font-mono tabular-nums">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} (±{coords.accuracy}m)
              </span>
            ) : (
              <span>Koordinat GPS belum tersedia</span>
            )}
          </span>
          {previewDistance !== null && storeSettings && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className={`font-semibold ${isWithinRadius ? 'text-emerald-700' : 'text-red-600'}`}>
                Jarak ke toko: {previewDistance}m (maks {storeSettings.radiusMeters}m)
              </span>
            </>
          )}
        </div>

        {gpsError && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{gpsError}</span>
          </div>
        )}
      </div>

      {/* Verification Result */}
      {result && (
        <div
          className={`flex items-start gap-3 rounded-2xl border p-4 text-sm font-medium ${
            result.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {result.ok ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          ) : (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          )}
          <span>{result.text}</span>
        </div>
      )}

      {/* Camera Scanner Container */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        {isCompletedToday ? (
          <div className="py-10 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h3 className="mt-3 text-base font-bold text-slate-900">
              Absen Masuk & Pulang Hari Ini Telah Selesai
            </h3>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              Masuk: {todayAttendance?.checkInTimeWib} WIB · Pulang: {todayAttendance?.checkOutTimeWib} WIB
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-md space-y-4">
            <div
              id="wigata-qr-reader"
              className={`overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 ${
                cameraActive ? 'min-h-[300px]' : 'hidden'
              }`}
            />

            {!cameraActive && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-6 py-12 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B1F3A] text-white">
                  <Camera className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-bold text-slate-900">
                  {submitting ? 'Memverifikasi QR & Lokasi di Server...' : 'Kamera Scanner Siap'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Pastikan Anda berada di dalam radius toko sebelum memindai QR Code.
                </p>
                <button
                  type="button"
                  disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
                  onClick={startCamera}
                  className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Camera className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Memproses...'
                      : todayAttendance
                      ? 'Buka Kamera (Absen Pulang)'
                      : 'Buka Kamera (Absen Masuk)'}
                  </span>
                </button>
                {storeSettings && !storeSettings.qrEnabled && (
                  <p className="mt-3 text-xs font-semibold text-red-600">
                    QR Code toko sedang dinonaktifkan oleh Admin.
                  </p>
                )}
              </div>
            )}

            {cameraActive && (
              <button
                type="button"
                onClick={stopCamera}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Tutup Kamera
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
