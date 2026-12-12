import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  MapPin,
  RefreshCw,
  AlertCircle,
  ShieldAlert,
  ImagePlus,
  ExternalLink,
  SwitchCamera,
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

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export const QrScannerView: React.FC<QrScannerViewProps> = ({
  todayAttendance,
  storeSettings,
  onScanSuccess,
}) => {
  const { firebaseUser } = useAuth();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const processingRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraPermState, setCameraPermState] = useState<'granted' | 'prompt' | 'denied' | 'unknown'>('unknown');
  const [coords, setCoords] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    source: 'gps' | 'network';
  } | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cameraBlockedHelp, setCameraBlockedHelp] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const isInIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const isCompletedToday = Boolean(
    todayAttendance?.checkInTimeWib && todayAttendance?.checkOutTimeWib
  );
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

  // Inspect permission states cleanly WITHOUT triggering two simultaneous prompts
  const refreshPermissionStates = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    try {
      const camPerm = await navigator.permissions.query({ name: 'camera' as PermissionName });
      setCameraPermState(camPerm.state);
      camPerm.onchange = () => setCameraPermState(camPerm.state);
    } catch {
      // Safari/some WebViews do not support permissions.query({ name: 'camera' })
    }
    try {
      const geoPerm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
      if (geoPerm.state === 'granted') {
        requestGps().catch(() => {});
      }
    } catch {
      // ignore
    }
  }, [requestGps]);

  useEffect(() => {
    refreshPermissionStates();
  }, [refreshPermissionStates]);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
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
        stopCamera();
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

  const openCameraStream = async (targetFacing: 'environment' | 'user') => {
    setResult(null);
    setCameraBlockedHelp(false);
    if (isCompletedToday) return;

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setResult({
        ok: false,
        text: 'Kamera hanya dapat diakses melalui koneksi aman HTTPS.',
      });
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraBlockedHelp(true);
      setResult({
        ok: false,
        text: 'Browser ini tidak mendukung akses kamera live langsung. Gunakan tombol "Foto QR (Kamera HP)" di bawah.',
      });
      return;
    }

    stopCamera();
    setCameraStarting(true);

    // IMPORTANT: Do NOT call geolocation simultaneously with getUserMedia!
    // Mobile Chrome & Safari cancel simultaneous permission dialogs.
    // GPS is acquired separately via button or after QR decode.

    let stream: MediaStream | null = null;
    let lastError: unknown = null;

    const constraintsList: MediaStreamConstraints[] = [
      {
        video: {
          facingMode: { ideal: targetFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      },
      {
        video: { facingMode: targetFacing },
        audio: false,
      },
      {
        video: true,
        audio: false,
      },
    ];

    for (const constraints of constraintsList) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastError = err;
        const errName = err instanceof DOMException ? err.name : '';
        if (
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          errName === 'SecurityError'
        ) {
          break;
        }
      }
    }

    if (!stream) {
      setCameraStarting(false);
      setCameraActive(false);
      await refreshPermissionStates();

      const errName = lastError instanceof DOMException ? lastError.name : '';
      const errMsg = lastError instanceof Error ? lastError.message : String(lastError || '');

      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: isInIframe
            ? 'Akses kamera diblokir di dalam pratinjau/iframe. Buka di tab Chrome/Safari langsung atau pakai tombol "Foto QR (Kamera HP)".'
            : 'Izin kamera ditolak oleh browser/HP. Ikuti panduan aktifkan izin di bawah, atau langsung pakai tombol "Foto QR (Kamera HP)".',
        });
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setResult({
          ok: false,
          text: 'Kamera sedang digunakan oleh aplikasi lain. Tutup aplikasi kamera lain lalu coba lagi.',
        });
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setResult({
          ok: false,
          text: 'Kamera tidak ditemukan pada perangkat ini. Gunakan tombol "Foto QR (Kamera HP)" jika tersedia.',
        });
      } else {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: `Gagal mengakses kamera (${errName || errMsg || 'tidak diketahui'}). Gunakan tombol "Foto QR (Kamera HP)".`,
        });
      }
      return;
    }

    setCameraPermState('granted');
    streamRef.current = stream;
    setCameraActive(true);

    const videoEl = videoRef.current;
    if (!videoEl) {
      stopCamera();
      return;
    }

    videoEl.srcObject = stream;
    try {
      await videoEl.play();
    } catch {
      // Auto-plays on loadedmetadata on some mobile browsers
    }
    setCameraStarting(false);

    let detector: BarcodeDetectorLike | null = null;
    if (typeof window !== 'undefined' && typeof window.BarcodeDetector === 'function') {
      try {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        detector = null;
      }
    }

    let scanningFrame = false;
    scanTimerRef.current = window.setInterval(async () => {
      if (scanningFrame || processingRef.current) return;
      const vid = videoRef.current;
      if (!vid || vid.readyState < 2 || vid.videoWidth === 0 || vid.videoHeight === 0) return;

      scanningFrame = true;
      try {
        if (detector) {
          try {
            const barcodes = await detector.detect(vid);
            const found = barcodes.find((b) => Boolean(b.rawValue));
            if (found?.rawValue) {
              submitScannedQr(found.rawValue);
              return;
            }
          } catch {
            // Fall through to jsQR
          }
        }

        const canvas = canvasRef.current;
        if (!canvas) return;
        const maxDim = 720;
        const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
        const w = Math.max(1, Math.floor(vid.videoWidth * scale));
        const h = Math.max(1, Math.floor(vid.videoHeight * scale));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(vid, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
        if (code?.data) {
          submitScannedQr(code.data);
        }
      } finally {
        scanningFrame = false;
      }
    }, 180);
  };

  const handleToggleFacing = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraActive) {
      openCameraStream(next);
    }
  };

  const handlePhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setResult(null);
    setCameraBlockedHelp(false);
    setSubmitting(true);
    try {
      stopCamera();
      const imageUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
        el.src = imageUrl;
      });
      URL.revokeObjectURL(imageUrl);

      const canvas = canvasRef.current || document.createElement('canvas');
      const maxDim = 1200;
      const scale = Math.min(
        1,
        maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height)
      );
      const w = Math.max(1, Math.floor((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.floor((img.naturalHeight || img.height) * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas tidak tersedia.');

      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });

      if (!code?.data) {
        setSubmitting(false);
        setResult({
          ok: false,
          text: 'QR Code tidak terbaca dari foto. Pastikan foto QR jelas, fokus, dan tidak terpotong lalu coba lagi.',
        });
        return;
      }

      await submitScannedQr(code.data);
    } catch {
      setSubmitting(false);
      setResult({
        ok: false,
        text: 'Gagal memproses foto QR. Pastikan memilih foto atau hasil jepretan kamera yang valid.',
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
            <span>{gpsLoading ? 'Mencari GPS...' : 'Cek / Perbarui Lokasi GPS'}</span>
          </button>
        </div>

        {/* GPS Info Row */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <MapPin className="h-4 w-4 text-[#0B1F3A]" />
            {coords ? (
              <span className="font-mono tabular-nums">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} (±{coords.accuracy}m ·{' '}
                {coords.source === 'gps' ? 'GPS' : 'Jaringan'})
              </span>
            ) : (
              <span>Lokasi GPS akan diambil saat cek GPS atau setelah scan QR</span>
            )}
          </span>
          {previewDistance !== null && storeSettings && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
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

      {/* Verification Result & Detailed Permission Recovery Guide */}
      {result && (
        <div
          className={`space-y-3 rounded-2xl border p-4 text-sm font-medium ${
            result.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-start gap-3">
            {result.ok ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            ) : (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            )}
            <span>{result.text}</span>
          </div>

          {cameraBlockedHelp && (
            <div className="rounded-xl border border-red-200 bg-white p-3.5 text-xs font-normal text-slate-700 space-y-2.5">
              <p className="font-bold text-slate-900">Cara Mengaktifkan Kamera di HP:</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  <strong>Reset Izin Situs Chrome Android:</strong> Ketuk ikon garis/gembok di sebelah kiri alamat website (URL) &rarr; pilih <strong>Izin (Permissions)</strong> &rarr; aktifkan <strong>Kamera</strong>, lalu muat ulang halaman.
                </li>
                <li>
                  <strong>Cek Izin Aplikasi HP:</strong> Buka Pengaturan HP &rarr; Aplikasi &rarr; Chrome &rarr; Izin &rarr; pastikan <strong>Kamera</strong> diizinkan.
                </li>
                <li>
                  <strong>Cara Tercepat:</strong> Langsung ketuk tombol <strong>Foto QR (Kamera HP)</strong> di bawah untuk memotret QR memakai aplikasi kamera bawaan HP Anda.
                </li>
              </ol>

              <div className="flex flex-wrap gap-2 pt-1">
                {isInIframe && (
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '/'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143056]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Buka di Tab Browser Penuh</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>Foto QR Sekarang</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Hidden canvas & file input */}
      <canvas ref={canvasRef} className="hidden" />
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
              Masuk: {todayAttendance?.checkInTimeWib} WIB · Pulang:{' '}
              {todayAttendance?.checkOutTimeWib} WIB
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-md space-y-4">
            {/* Always-mounted video element so srcObject attaches synchronously */}
            <div
              className={`relative aspect-square w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 ${
                cameraActive ? 'block' : 'hidden'
              }`}
            >
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-56 w-56 rounded-2xl border-2 border-red-500/90 shadow-[0_0_0_9999px_rgba(11,31,58,0.42)]" />
              </div>
              {cameraStarting && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs font-semibold text-white">
                  Menghubungkan kamera HP...
                </div>
              )}
            </div>

            {!cameraActive && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B1F3A] text-white">
                  <Camera className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-bold text-slate-900">
                  {submitting ? 'Memverifikasi QR & Lokasi di Server...' : 'Kamera Scanner Siap'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {cameraPermState === 'denied'
                    ? 'Izin kamera browser saat ini diblokir. Gunakan tombol Foto QR atau aktifkan izin kamera di pengaturan browser.'
                    : 'Pastikan Anda berada di dalam radius toko sebelum memindai QR Code.'}
                </p>

                <div className="mt-5 flex w-full flex-col gap-2.5">
                  <button
                    type="button"
                    disabled={submitting || cameraStarting || (storeSettings ? !storeSettings.qrEnabled : false)}
                    onClick={() => openCameraStream(facingMode)}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4" />
                    <span>
                      {submitting
                        ? 'Memproses...'
                        : cameraStarting
                        ? 'Membuka Kamera...'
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
                    <span>Foto QR (Kamera HP)</span>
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
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleToggleFacing}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <SwitchCamera className="h-4 w-4" />
                  <span>Balik</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>Foto QR</span>
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Tutup
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
