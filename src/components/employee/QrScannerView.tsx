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
  FolderOpen,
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

function translateUnexpectedError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  if (lower.includes('expected pattern') || lower.includes('unexpected token') || lower.includes('json')) {
    return 'Koneksi verifikasi menerima respon tidak valid dari browser/proxy. Buka aplikasi di tab Chrome penuh lalu muat ulang halaman dan coba scan lagi.';
  }
  return raw;
}

function decodeCanvasWithJsQr(canvas: HTMLCanvasElement): string | null {
  const w = canvas.width;
  const h = canvas.height;
  if (w <= 0 || h <= 0) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imageData = ctx.getImageData(0, 0, w, h);
  const direct = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
  if (direct?.data) return direct.data;

  // Center crop fallback for distant photos
  if (w >= 400 && h >= 400) {
    const cropSize = Math.floor(Math.min(w, h) * 0.65);
    const sx = Math.floor((w - cropSize) / 2);
    const sy = Math.floor((h - cropSize) / 2);
    const cropData = ctx.getImageData(sx, sy, cropSize, cropSize);
    const cropped = jsQR(cropData.data, cropSize, cropSize, { inversionAttempts: 'attemptBoth' });
    if (cropped?.data) return cropped.data;
  }
  return null;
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
  const cameraPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const galleryPhotoInputRef = useRef<HTMLInputElement | null>(null);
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

  // Inspect permission states cleanly WITHOUT triggering simultaneous prompts
  const refreshPermissionStates = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    try {
      const camPerm = await navigator.permissions.query({ name: 'camera' as PermissionName });
      setCameraPermState(camPerm.state);
      camPerm.onchange = () => setCameraPermState(camPerm.state);
    } catch {
      // Safari / some Android WebViews do not support permissions.query({ name: 'camera' })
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
      videoRef.current.onloadedmetadata = null;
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
      const cleanPayload = qrPayload.trim();
      if (processingRef.current || !firebaseUser || !cleanPayload) return;
      processingRef.current = true;
      setSubmitting(true);
      setResult(null);

      try {
        stopCamera();

        const freshCoords = await requestGps();
        const rawToken = await firebaseUser.getIdToken();
        const idToken = rawToken.replace(/[\r\n\s]+/g, '');
        if (!idToken) {
          throw new Error('Sesi login tidak valid. Silakan keluar lalu login ulang.');
        }

        const origin =
          typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
            ? window.location.origin
            : '';
        const scanUrl = `${origin}/api/attendance/scan`;

        const res = await fetch(scanUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            qrPayload: cleanPayload,
            latitude: freshCoords.lat,
            longitude: freshCoords.lng,
          }),
        });

        const rawText = await res.text();
        let data: ScanApiResponse = {};
        if (rawText) {
          try {
            data = JSON.parse(rawText) as ScanApiResponse;
          } catch {
            setResult({
              ok: false,
              text: `Respon server tidak valid (HTTP ${res.status}). Pastikan Anda membuka aplikasi langsung di Chrome/Safari dan muat ulang halaman.`,
            });
            return;
          }
        }

        if (!res.ok) {
          setResult({
            ok: false,
            text:
              data.error ||
              `Validasi absensi gagal (HTTP ${res.status}). Pastikan Anda memindai QR resmi di area toko.`,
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
          text: translateUnexpectedError(err, 'Gagal menghubungi server verifikasi absensi.'),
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
        text: 'Browser ini tidak mendukung akses kamera live langsung. Gunakan tombol "Foto QR (Kamera HP)" atau "Pilih dari Galeri" di bawah.',
      });
      return;
    }

    stopCamera();
    // Show video container BEFORE play() so mobile browsers never reject playback on a display:none video
    setCameraStarting(true);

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
            ? 'Kamera live diblokir karena aplikasi dibuka di dalam pratinjau/iframe. Ketuk "Buka di Tab Browser Penuh" atau gunakan "Foto QR (Kamera HP)".'
            : 'Izin kamera ditolak oleh browser HP. Reset izin kamera di ikon gembok/setelan URL Chrome, atau langsung gunakan tombol "Foto QR (Kamera HP)".',
        });
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setResult({
          ok: false,
          text: 'Kamera sedang digunakan oleh aplikasi lain. Tutup aplikasi kamera lain lalu coba lagi.',
        });
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setResult({
          ok: false,
          text: 'Kamera tidak ditemukan pada perangkat ini. Gunakan tombol "Foto QR (Kamera HP)" atau "Pilih dari Galeri".',
        });
      } else {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: `Gagal mengakses kamera (${errName || translateUnexpectedError(errMsg, 'tidak diketahui')}). Gunakan tombol "Foto QR (Kamera HP)".`,
        });
      }
      return;
    }

    setCameraPermState('granted');
    streamRef.current = stream;
    setCameraActive(true);

    // Wait one animation frame to ensure video element is laid out visibly
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const videoEl = videoRef.current;
    if (!videoEl) {
      stopCamera();
      return;
    }

    videoEl.srcObject = stream;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.muted = true;
    videoEl.onloadedmetadata = () => {
      videoEl.play().catch(() => {});
    };
    try {
      await videoEl.play();
    } catch {
      // Auto-plays on loadedmetadata on some Android WebViews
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
        const maxDim = 800;
        const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
        const w = Math.max(1, Math.floor(vid.videoWidth * scale));
        const h = Math.max(1, Math.floor(vid.videoHeight * scale));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(vid, 0, 0, w, h);
        const qrText = decodeCanvasWithJsQr(canvas);
        if (qrText) {
          submitScannedQr(qrText);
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

  const decodePhotoFile = async (file: File): Promise<string | null> => {
    const canvas = canvasRef.current || document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas tidak tersedia.');

    const drawAndDecode = async (
      source: ImageBitmap | HTMLImageElement,
      naturalW: number,
      naturalH: number
    ): Promise<string | null> => {
      // Try BarcodeDetector directly first on supported Chrome Android
      if (typeof window !== 'undefined' && typeof window.BarcodeDetector === 'function') {
        try {
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const foundList = await detector.detect(source);
          const hit = foundList.find((b) => Boolean(b.rawValue));
          if (hit?.rawValue) return hit.rawValue;
        } catch {
          // Fall back to jsQR passes
        }
      }

      for (const maxDim of [1400, 800]) {
        const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
        const w = Math.max(1, Math.floor(naturalW * scale));
        const h = Math.max(1, Math.floor(naturalH * scale));
        canvas.width = w;
        canvas.height = h;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(source, 0, 0, w, h);
        const decoded = decodeCanvasWithJsQr(canvas);
        if (decoded) return decoded;
      }
      return null;
    };

    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        try {
          const res = await drawAndDecode(bitmap, bitmap.width, bitmap.height);
          if (res) return res;
        } finally {
          bitmap.close();
        }
      } catch {
        // Fall through to FileReader + Image
      }
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Gagal membaca file foto QR.'));
      reader.readAsDataURL(file);
    });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Format gambar tidak didukung oleh browser.'));
      el.src = dataUrl;
    });

    return drawAndDecode(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height
    );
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
      const qrText = await decodePhotoFile(file);

      if (!qrText) {
        setSubmitting(false);
        setResult({
          ok: false,
          text: 'QR Code tidak terbaca dari foto. Pastikan foto QR jelas, fokus, terang, dan seluruh kotak QR terlihat utuh lalu coba lagi.',
        });
        return;
      }

      await submitScannedQr(qrText);
    } catch (err) {
      setSubmitting(false);
      setResult({
        ok: false,
        text: translateUnexpectedError(
          err,
          'Gagal memproses foto QR. Pastikan memilih foto atau hasil jepretan kamera yang valid.'
        ),
      });
    }
  };

  const previewDistance =
    coords && storeSettings
      ? haversineDistanceMeters(coords.lat, coords.lng, storeSettings.latitude, storeSettings.longitude)
      : null;

  const isWithinRadius =
    previewDistance !== null && storeSettings ? previewDistance <= storeSettings.radiusMeters : null;

  const showCameraBox = cameraActive || cameraStarting;

  return (
    <div className="space-y-5">
      {/* Iframe Breakout Banner on Mobile/Embedded Preview */}
      {isInIframe && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center">
          <div>
            <p className="font-bold">Aplikasi dibuka di dalam pratinjau (iframe)</p>
            <p className="mt-0.5 text-amber-900">
              Pada HP Android, kamera &amp; GPS sering diblokir di dalam pratinjau. Buka di tab browser Chrome penuh agar kamera &amp; lokasi berjalan lancar.
            </p>
          </div>
          <a
            href={typeof window !== 'undefined' ? window.location.href : '/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143056] whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Buka di Tab Browser Penuh</span>
          </a>
        </div>
      )}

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
              <span>Lokasi GPS akan diambil otomatis saat absen QR atau ketuk Cek GPS</span>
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
              <p className="font-bold text-slate-900">Solusi Cepat Kamera di HP Android:</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  <strong>Reset Izin Kamera Chrome:</strong> Ketuk ikon garis/gembok di sebelah kiri alamat situs (URL) &rarr; pilih <strong>Izin (Permissions)</strong> &rarr; aktifkan <strong>Kamera</strong>, lalu muat ulang halaman.
                </li>
                <li>
                  <strong>Cek Izin Aplikasi HP:</strong> Buka Pengaturan HP &rarr; Aplikasi &rarr; Chrome &rarr; Izin &rarr; izinkan <strong>Kamera</strong> dan <strong>Lokasi</strong>.
                </li>
                <li>
                  <strong>Alternatif Instan:</strong> Gunakan tombol <strong>Foto QR (Kamera HP)</strong> atau <strong>Pilih dari Galeri</strong> di bawah untuk memotret QR memakai kamera bawaan HP.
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
                  onClick={() => cameraPhotoInputRef.current?.click()}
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

      {/* Hidden processing canvas & screen-reader-only file inputs (never display:none so Android triggers picker reliably) */}
      <canvas ref={canvasRef} className="sr-only" />
      <input
        ref={cameraPhotoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoCapture}
        className="sr-only"
      />
      <input
        ref={galleryPhotoInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoCapture}
        className="sr-only"
      />

      {/* Camera Scanner Container */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        {isCompletedToday ? (
          <div className="py-10 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h3 className="mt-3 text-base font-bold text-slate-900">
              Absen Masuk &amp; Pulang Hari Ini Telah Selesai
            </h3>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              Masuk: {todayAttendance?.checkInTimeWib} WIB · Pulang:{' '}
              {todayAttendance?.checkOutTimeWib} WIB
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-md space-y-4">
            {showCameraBox && (
              <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-950">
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
                  <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 text-xs font-semibold text-white">
                    Menghubungkan kamera HP...
                  </div>
                )}
              </div>
            )}

            {!showCameraBox && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B1F3A] text-white">
                  <Camera className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-bold text-slate-900">
                  {submitting ? 'Memverifikasi QR & Lokasi di Server...' : 'Kamera Scanner Siap'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {cameraPermState === 'denied'
                    ? 'Izin kamera live browser sedang ditolak. Aktifkan di ikon gembok/izin URL atau pakai Foto QR di bawah.'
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
                        : todayAttendance
                        ? 'Buka Kamera (Absen Pulang)'
                        : 'Buka Kamera (Absen Masuk)'}
                    </span>
                  </button>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
                      onClick={() => cameraPhotoInputRef.current?.click()}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span>Foto QR (Kamera HP)</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
                      onClick={() => galleryPhotoInputRef.current?.click()}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <FolderOpen className="h-4 w-4" />
                      <span>Pilih Gambar QR</span>
                    </button>
                  </div>
                </div>

                {storeSettings && !storeSettings.qrEnabled && (
                  <p className="mt-3 text-xs font-semibold text-red-600">
                    QR Code toko sedang dinonaktifkan oleh Admin.
                  </p>
                )}
              </div>
            )}

            {showCameraBox && (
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
                  onClick={() => cameraPhotoInputRef.current?.click()}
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
