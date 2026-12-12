import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  CheckCircle2,
  MapPin,
  RefreshCw,
  AlertCircle,
  ShieldAlert,
  ImagePlus,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getBestEffortPosition } from '../../lib/geolocation';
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const processingRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracy: number; source: 'gps' | 'network' } | null>(null);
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

  const requestGps = useCallback(async () => {
    setGpsLoading(true);
    setGpsError(null);
    try {
      const fix = await getBestEffortPosition();
      setCoords(fix);
      return fix;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca koordinat GPS.';
      setGpsError(msg);
      throw err;
    } finally {
      setGpsLoading(false);
    }
  }, []);

  useEffect(() => {
    requestGps().catch(() => {});
  }, [requestGps]);

  const stopCamera = useCallback(async () => {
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
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const submitScannedQr = useCallback(
    async (qrPayload: string) => {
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
            text:
              data.error ||
              'Validasi absensi gagal. Pastikan Anda memindai QR resmi di area toko.',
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
          text:
            err instanceof Error
              ? err.message
              : 'Gagal menghubungi server verifikasi absensi.',
        });
      } finally {
        setSubmitting(false);
        processingRef.current = false;
      }
    },
    [firebaseUser, onScanSuccess, requestGps, stopCamera]
  );

  // Start scanner after React paints the visible container with real width
  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;

    const launch = async () => {
      setCameraStarting(true);
      try {
        // Wait for layout paint so container clientWidth > 0 on mobile screens
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (cancelled) return;

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error(
            'Browser tidak mengizinkan akses kamera langsung. Gunakan tombol "Foto QR (Kamera HP)" di bawah.'
          );
        }

        const html5Qr = new Html5Qrcode('wigata-qr-reader');
        scannerRef.current = html5Qr;

        const qrConfig = {
          fps: 10,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.max(180, Math.min(280, Math.floor(minEdge * 0.72)));
            return { width: size, height: size };
          },
          aspectRatio: 1.0,
        };

        const onDecode = (decodedText: string) => {
          submitScannedQr(decodedText);
        };

        // Strategy 1: Ideal rear camera constraint (best autofocus on Android/iOS)
        try {
          await html5Qr.start(
            { facingMode: { ideal: 'environment' } },
            qrConfig,
            onDecode,
            () => {}
          );
          if (!cancelled) setCameraStarting(false);
          return;
        } catch {
          // Strategy 2: Enumerate cameras and select rear camera ID explicitly
        }

        const cameras = await Html5Qrcode.getCameras();
        if (cancelled) return;
        if (!cameras || cameras.length === 0) {
          throw new Error('Kamera tidak terdeteksi di perangkat ini.');
        }

        const rearCam =
          cameras.find((c) => /back|rear|belakang|environment|main/i.test(c.label) && !/wide|macro|ultra/i.test(c.label)) ||
          cameras.find((c) => /back|rear|belakang|environment/i.test(c.label)) ||
          cameras[cameras.length - 1];

        await html5Qr.start(rearCam.id, qrConfig, onDecode, () => {});
        if (!cancelled) setCameraStarting(false);
      } catch (err) {
        if (!cancelled) {
          setCameraStarting(false);
          setCameraActive(false);
          const rawMsg = err instanceof Error ? err.message : String(err);
          const friendly = /NotAllowedError|Permission/i.test(rawMsg)
            ? 'Izin kamera ditolak oleh browser. Aktifkan izin Kamera di pengaturan situs, atau gunakan tombol "Foto QR (Kamera HP)".'
            : `Tidak dapat membuka kamera live (${rawMsg}). Gunakan tombol "Foto QR (Kamera HP)" sebagai alternatif.`;
          setResult({ ok: false, text: friendly });
        }
      }
    };

    launch();

    return () => {
      cancelled = true;
    };
  }, [cameraActive, submitScannedQr]);

  const handleStartCameraClick = () => {
    setResult(null);
    if (isCompletedToday || cameraActive) return;
    // Refresh GPS in background without blocking camera user gesture!
    if (!coords) {
      requestGps().catch(() => {});
    }
    setCameraActive(true);
  };

  const handlePhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setResult(null);
    setSubmitting(true);
    try {
      await stopCamera();
      const tempScanner = new Html5Qrcode('wigata-qr-file-tmp');
      const decodedText = await tempScanner.scanFile(file, false);
      tempScanner.clear();
      await submitScannedQr(decodedText);
    } catch {
      setSubmitting(false);
      setResult({
        ok: false,
        text: 'QR Code tidak terbaca dari foto. Pastikan foto QR jelas, terang, dan tidak buram lalu coba lagi.',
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
              {storeSettings?.address
                ? `Lokasi toko: ${storeSettings.address}`
                : 'Arahkan kamera belakang HP ke poster QR resmi toko Wigata Digitalprint.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => requestGps().catch(() => {})}
            disabled={gpsLoading}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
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
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} (±{coords.accuracy}m · {coords.source === 'gps' ? 'GPS' : 'Jaringan'})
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

      {/* Hidden helper mount for file QR decoding */}
      <div id="wigata-qr-file-tmp" className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoCapture}
        className="hidden"
      />

      {/* Camera Scanner Container */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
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
              className={`w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 ${
                cameraActive ? 'min-h-[300px]' : 'hidden'
              }`}
            />

            {cameraActive && cameraStarting && (
              <p className="text-center text-xs font-medium text-slate-500">
                Menghubungkan kamera belakang HP...
              </p>
            )}

            {!cameraActive && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B1F3A] text-white">
                  <Camera className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-bold text-slate-900">
                  {submitting ? 'Memverifikasi QR & Lokasi di Server...' : 'Kamera Scanner Siap'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Pastikan Anda berada di dalam radius toko sebelum memindai QR Code.
                </p>

                <div className="mt-5 flex w-full flex-col gap-2.5">
                  <button
                    type="button"
                    disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
                    onClick={handleStartCameraClick}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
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

                  <button
                    type="button"
                    disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ImagePlus className="h-4 w-4" />
                    <span>Foto QR (Kamera HP Alternatif)</span>
                  </button>
                </div>

                {storeSettings && !storeSettings.qrEnabled && (
                  <p className="mt-3 text-xs font-semibold text-red-600">
                    QR Code toko sedang dinonaktifkan oleh Admin.
                  </p>
                )}
              </div>
            )}

            {cameraActive && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>Foto QR</span>
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Tutup Kamera
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
