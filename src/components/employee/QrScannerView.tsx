import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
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
  Flashlight,
  ScanLine,
} from 'lucide-react';
import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  getBestEffortPosition,
  isDefaultStoreCoords,
  subscribeRealtimePosition,
  type GeoFix,
} from '../../lib/geolocation';
import {
  fetchAuthoritativeJakartaClock,
  parseTimeToSeconds,
} from '../../lib/serverClock';
import { setScannerBusy } from '../../lib/pwa';
import {
  haversineDistanceMeters,
  parseFriendlyError,
  sha256Hex,
} from '../../lib/utils';
import type { AttendanceRecord, StoreSettings, UserProfile } from '../../types';

interface QrScannerViewProps {
  todayAttendance: AttendanceRecord | null;
  storeSettings: StoreSettings | null;
  onScanSuccess: () => void;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

function playSuccessBeep(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.19);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 300);
  } catch {
    // Ignore audio errors on muted/restricted devices
  }
}

function translateUnexpectedError(err: unknown, fallback: string): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Jaringan internet sedang offline. Aktifkan data seluler/WiFi lalu coba scan lagi.';
  }
  const raw = err instanceof Error ? err.message : String(err || '');
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return 'Koneksi internet terputus saat menghubungi server. Periksa sinyal lalu coba lagi.';
  }
  if (lower.includes('expected pattern') || lower.includes('unexpected token') || lower.includes('json')) {
    return 'Server mengembalikan respon yang tidak dapat dibaca. Muat ulang halaman lalu coba kembali.';
  }
  return raw;
}

function decodeCanvasWithJsQr(
  canvas: HTMLCanvasElement,
  inversionAttempts: 'dontInvert' | 'attemptBoth' = 'dontInvert',
  includeCrops = true
): string | null {
  const w = canvas.width;
  const h = canvas.height;
  if (w <= 0 || h <= 0) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imageData = ctx.getImageData(0, 0, w, h);
  const direct = jsQR(imageData.data, w, h, { inversionAttempts });
  if (direct?.data) return direct.data;

  // Center crop fallback for distant photos
  if (includeCrops && w >= 360 && h >= 360) {
    for (const ratio of [0.65, 0.45]) {
      const cropW = Math.floor(w * ratio);
      const cropH = Math.floor(h * ratio);
      const sx = Math.floor((w - cropW) / 2);
      const sy = Math.floor((h - cropH) / 2);
      const cropData = ctx.getImageData(sx, sy, cropW, cropH);
      const cropped = jsQR(cropData.data, cropW, cropH, { inversionAttempts: 'dontInvert' });
      if (cropped?.data) return cropped.data;
    }
  }
  return null;
}

export const QrScannerView: React.FC<QrScannerViewProps> = ({
  todayAttendance,
  storeSettings,
  onScanSuccess,
}) => {
  const { firebaseUser, profile } = useAuth();
  const cameraInputId = useId();
  const galleryInputId = useId();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const processingRef = useRef(false);
  const startingCameraRef = useRef(false);
  const cameraRequestIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const lastScanRef = useRef<{ payload: string; timestamp: number }>({ payload: '', timestamp: 0 });
  const processedSuccessRef = useRef<Set<string>>(new Set());
  const coordsRef = useRef<GeoFix | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [videoPausedPrompt, setVideoPausedPrompt] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [cameraPermState, setCameraPermState] = useState<'granted' | 'prompt' | 'denied' | 'unknown'>('unknown');
  const geoPermStateRef = useRef<'granted' | 'prompt' | 'denied' | 'unknown'>('unknown');
  const [coords, setCoords] = useState<GeoFix | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [liveGpsAccuracy, setLiveGpsAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittingStage, setSubmittingStage] = useState<string>('Memverifikasi QR & Lokasi...');
  const [cameraBlockedHelp, setCameraBlockedHelp] = useState(false);
  const [distanceHelp, setDistanceHelp] = useState<{
    distanceMeters: number;
    radiusMeters: number;
    userLat: number;
    userLng: number;
    userAccuracy: number;
    storeLat: number;
    storeLng: number;
  } | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const realtimeWatchStopRef = useRef<(() => void) | null>(null);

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

  const startRealtimeGpsWarmup = useCallback(() => {
    if (realtimeWatchStopRef.current) return;
    realtimeWatchStopRef.current = subscribeRealtimePosition((fix) => {
      const prev = coordsRef.current;
      if (!prev || fix.accuracy <= prev.accuracy + 15 || Date.now() - prev.timestamp > 8000) {
        coordsRef.current = fix;
        setCoords(fix);
        setLiveGpsAccuracy(fix.accuracy);
        setGpsError(null);
      }
    });
  }, []);

  const requestGps = useCallback(async (forceFresh = false): Promise<GeoFix> => {
    const cached = coordsRef.current;
    if (
      !forceFresh &&
      cached &&
      cached.accuracy <= 120 &&
      Date.now() - cached.timestamp < 30000
    ) {
      return cached;
    }

    setGpsLoading(true);
    setLiveGpsAccuracy(null);
    setGpsError(null);
    try {
      const fix = await getBestEffortPosition({
        targetAccuracyMeters: 35,
        settleMs: 350,
        timeoutMs: 2600,
        storeTarget: storeSettings
          ? {
              lat: Number(storeSettings.latitude),
              lng: Number(storeSettings.longitude),
              radiusMeters: Number(storeSettings.radiusMeters) || 100,
            }
          : undefined,
        onProgress: (progressFix) => {
          setLiveGpsAccuracy(progressFix.accuracy);
          coordsRef.current = progressFix;
          setCoords(progressFix);
        },
      });
      coordsRef.current = fix;
      setCoords(fix);
      setLiveGpsAccuracy(fix.accuracy);
      return fix;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca koordinat GPS.';
      setGpsError(msg);
      throw err;
    } finally {
      setGpsLoading(false);
    }
  }, [storeSettings]);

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
      geoPermStateRef.current = geoPerm.state;
      geoPerm.onchange = () => {
        geoPermStateRef.current = geoPerm.state;
      };
      if (geoPerm.state === 'granted') {
        startRealtimeGpsWarmup();
      }
    } catch {
      // ignore
    }
  }, [startRealtimeGpsWarmup]);

  useEffect(() => {
    refreshPermissionStates();
    return () => {
      if (realtimeWatchStopRef.current) {
        realtimeWatchStopRef.current();
        realtimeWatchStopRef.current = null;
      }
    };
  }, [refreshPermissionStates]);

  const stopCamera = useCallback(() => {
    cameraRequestIdRef.current += 1;
    startingCameraRef.current = false;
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
      videoRef.current.oncanplay = null;
      videoRef.current.srcObject = null;
    }
    setTorchSupported(false);
    setTorchOn(false);
    setVideoPausedPrompt(false);
    setCameraActive(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    setScannerBusy(cameraActive || cameraStarting || submitting);
    return () => {
      setScannerBusy(false);
    };
  }, [cameraActive, cameraStarting, submitting]);

  useEffect(() => {
    isMountedRef.current = true;
    const handlePageHide = () => {
      stopCamera();
      if (realtimeWatchStopRef.current) {
        realtimeWatchStopRef.current();
        realtimeWatchStopRef.current = null;
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        // Release camera cleanly when app goes to background so Android never throws NotReadableError
        if (streamRef.current || startingCameraRef.current) {
          stopCamera();
        }
      } else if (document.visibilityState === 'visible') {
        void refreshPermissionStates();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopCamera();
      if (realtimeWatchStopRef.current) {
        realtimeWatchStopRef.current();
        realtimeWatchStopRef.current = null;
      }
    };
  }, [refreshPermissionStates, stopCamera]);

  const submitAttendanceViaFirestore = useCallback(
    async (
      uid: string,
      cleanPayload: string,
      gpsOrPromise: GeoFix | Promise<GeoFix>
    ): Promise<{ ok: boolean; text: string }> => {
      console.log(`[ABSENSI 6/10] UID karyawan terdeteksi: ${uid}`);
      let freshCoords: GeoFix;
      let userSnap;
      let settingsSnap;
      let clock;
      let incomingHash: string;

      const readFirestoreDoc = async (path: string) => {
        const parts = path.split('/');
        try {
          return await getDoc(doc(db, parts[0], parts[1]));
        } catch (err) {
          try {
            handleFirestoreError(err, OperationType.GET, path);
          } catch (wrapped) {
            throw new Error(parseFriendlyError(wrapped));
          }
        }
      };

      if (typeof crypto === 'undefined' || !crypto.subtle) {
        return {
          ok: false,
          text: 'Browser tidak mendukung enkripsi aman (Web Crypto). Buka aplikasi melalui HTTPS Chrome/Safari terbaru.',
        };
      }

      try {
        [freshCoords, userSnap, settingsSnap, clock, incomingHash] = await Promise.all([
          Promise.resolve(gpsOrPromise),
          readFirestoreDoc(`users/${uid}`),
          readFirestoreDoc('storeSettings/main'),
          fetchAuthoritativeJakartaClock(),
          sha256Hex(cleanPayload),
        ]);
      } catch (err) {
        return {
          ok: false,
          text: parseFriendlyError(err) || 'Gagal membaca data verifikasi dari server.',
        };
      }

      console.log(
        `[ABSENSI 7/10] GPS berhasil diperoleh (akurasi ±${freshCoords.accuracy}m, sumber: ${freshCoords.source})`
      );

      if (!userSnap || !userSnap.exists()) {
        return {
          ok: false,
          text: 'Akun Anda belum terdaftar sebagai karyawan Wigata Digitalprint. Hubungi Admin.',
        };
      }
      const userDoc = userSnap.data() as UserProfile;
      if (userDoc.isActive !== true) {
        return {
          ok: false,
          text: 'Akun karyawan Anda sedang dinonaktifkan. Hubungi Admin.',
        };
      }

      if (!settingsSnap || !settingsSnap.exists()) {
        return {
          ok: false,
          text: 'Pengaturan toko & QR belum dikonfigurasi oleh Admin.',
        };
      }
      const settings = settingsSnap.data() as StoreSettings;
      if (settings.qrEnabled !== true) {
        return {
          ok: false,
          text: 'QR Code absensi toko saat ini sedang dinonaktifkan oleh Admin.',
        };
      }
      if (!settings.activeQrHash) {
        return {
          ok: false,
          text: 'QR Code toko belum dibuat oleh Admin.',
        };
      }

      if (incomingHash.toLowerCase() !== settings.activeQrHash.trim().toLowerCase()) {
        return {
          ok: false,
          text: 'QR Code tidak cocok atau sudah diganti. Pastikan memindai poster QR resmi toko Wigata Digitalprint.',
        };
      }
      console.log('[ABSENSI 5/10] Token QR berhasil divalidasi (hash cocok)');

      const storeLat = Number(settings.latitude);
      const storeLng = Number(settings.longitude);
      if (!Number.isFinite(storeLat) || !Number.isFinite(storeLng)) {
        return {
          ok: false,
          text: 'Koordinat lokasi toko belum diatur dengan valid oleh Admin.',
        };
      }
      const radiusMeters = Number(settings.radiusMeters) || 100;
      const distanceMeters = haversineDistanceMeters(
        freshCoords.lat,
        freshCoords.lng,
        storeLat,
        storeLng
      );
      if (distanceMeters > radiusMeters) {
        setDistanceHelp({
          distanceMeters,
          radiusMeters,
          userLat: freshCoords.lat,
          userLng: freshCoords.lng,
          userAccuracy: freshCoords.accuracy,
          storeLat,
          storeLng,
        });
        const defaultHint = isDefaultStoreCoords(storeLat, storeLng)
          ? ' Catatan: Titik toko masih di koordinat default Jakarta — minta Admin mengatur lokasi toko di menu Pengaturan.'
          : '';
        const accuracyHint =
          freshCoords.accuracy > 80
            ? ` (akurasi GPS HP Anda saat ini ±${freshCoords.accuracy}m — sinyal lemah. Aktifkan 'Akurasi Lokasi' di Pengaturan Lokasi HP atau dekati pintu toko lalu coba lagi)`
            : '';
        return {
          ok: false,
          text: `Lokasi Anda berjarak ${distanceMeters} meter dari titik toko (batas maksimal ${radiusMeters} meter)${accuracyHint}.${defaultHint}`,
        };
      }
      console.log(
        `[ABSENSI 8/10] Radius lokasi berhasil divalidasi (jarak ${distanceMeters}m / maks ${radiusMeters}m)`
      );

      const workStartStr = settings.workStartTime || '08:30';
      const workEndStr = settings.workEndTime || '17:00';
      const startSeconds = parseTimeToSeconds(workStartStr, 8, 30);
      const endSeconds = parseTimeToSeconds(workEndStr, 17, 0);

      const attendanceDocId = `${uid}_${clock.dateKey}`;
      const attendanceRef = doc(db, 'attendance', attendanceDocId);
      const safeUserName = String(userDoc.name || 'Karyawan').trim().slice(0, 100) || 'Karyawan';
      const safeEmployeeCode = String(userDoc.employeeCode || '-').trim().slice(0, 30) || '-';

      console.log(
        `[ABSENSI 9/10] Proses penyimpanan Firestore dimulai (path: attendance/${attendanceDocId}, WIB: ${clock.timeWib})`
      );

      try {
        const txOutcome = await runTransaction(db, async (tx) => {
          const existingSnap = await tx.get(attendanceRef);

          if (!existingSnap.exists()) {
            const isLate = clock.totalSeconds > startSeconds;
            const lateMinutes = isLate
              ? Math.max(1, Math.ceil((clock.totalSeconds - startSeconds) / 60))
              : 0;
            const status: 'hadir' | 'terlambat' = isLate ? 'terlambat' : 'hadir';

            tx.set(attendanceRef, {
              id: attendanceDocId,
              userId: uid,
              userName: safeUserName,
              employeeCode: safeEmployeeCode,
              dateKey: clock.dateKey,
              checkInAt: serverTimestamp(),
              checkInTimeWib: clock.timeWib,
              checkInLat: freshCoords.lat,
              checkInLng: freshCoords.lng,
              checkInDistanceMeters: distanceMeters,
              status,
              lateMinutes,
              checkOutAt: null,
              checkOutTimeWib: null,
              checkOutLat: null,
              checkOutLng: null,
              checkOutDistanceMeters: null,
              notes: '',
              updatedAt: serverTimestamp(),
            });

            return {
              ok: true as const,
              mode: 'check_in' as const,
              text:
                status === 'terlambat'
                  ? `${safeUserName} — Absen Masuk tersimpan pukul ${clock.timeWib} WIB (Terlambat ${lateMinutes} menit).`
                  : `${safeUserName} — Absen Masuk berhasil tersimpan tepat waktu pukul ${clock.timeWib} WIB.`,
            };
          }

          const existingData = existingSnap.data() as AttendanceRecord;
          if (existingData.checkOutAt !== null && existingData.checkOutAt !== undefined) {
            return {
              ok: false as const,
              mode: 'completed' as const,
              text: `Anda sudah mencatat Absen Masuk dan Absen Pulang untuk tanggal ${clock.dateKey}.`,
            };
          }

          tx.update(attendanceRef, {
            checkOutAt: serverTimestamp(),
            checkOutTimeWib: clock.timeWib,
            checkOutLat: freshCoords.lat,
            checkOutLng: freshCoords.lng,
            checkOutDistanceMeters: distanceMeters,
            updatedAt: serverTimestamp(),
          });

          const earlyLeave = clock.totalSeconds < endSeconds;
          return {
            ok: true as const,
            mode: 'check_out' as const,
            text: earlyLeave
              ? `${safeUserName} — Absen Pulang tersimpan pukul ${clock.timeWib} WIB (sebelum jam pulang ${workEndStr} WIB).`
              : `${safeUserName} — Absen Pulang berhasil tersimpan pukul ${clock.timeWib} WIB. Terima kasih atas kerja keras Anda hari ini!`,
          };
        });

        if (txOutcome.ok) {
          console.log(
            `[ABSENSI 10/10] Firestore berhasil menyimpan data (${txOutcome.mode}, path: attendance/${attendanceDocId})`
          );
        }
        return { ok: txOutcome.ok, text: txOutcome.text };
      } catch (err) {
        console.error('[ABSENSI] Firestore transaction failed:', err);
        try {
          handleFirestoreError(err, OperationType.WRITE, `attendance/${attendanceDocId}`);
        } catch (wrapped) {
          return { ok: false, text: parseFriendlyError(wrapped) };
        }
      }
    },
    []
  );

  const submitScannedQr = useCallback(
    async (qrPayload: string) => {
      const cleanPayload = qrPayload.trim();
      if (!firebaseUser) {
        setResult({
          ok: false,
          text: 'Sesi login tidak ditemukan (unauthenticated). Silakan keluar lalu login ulang.',
        });
        return;
      }
      if (!cleanPayload) return;

      console.log(`[ABSENSI 4/10] QR berhasil dibaca (panjang: ${cleanPayload.length} karakter)`);

      const sessionKey = `${todayAttendance?.checkInTimeWib ? 'out' : 'in'}:${cleanPayload}`;
      const nowMs = Date.now();
      if (
        processedSuccessRef.current.has(sessionKey) ||
        (lastScanRef.current.payload === cleanPayload &&
          nowMs - lastScanRef.current.timestamp < 3000)
      ) {
        return;
      }
      if (processingRef.current) return;

      lastScanRef.current = { payload: cleanPayload, timestamp: nowMs };
      processingRef.current = true;
      setSubmitting(true);
      setSubmittingStage('Memvalidasi QR, GPS & menyimpan ke Firestore...');
      setDistanceHelp(null);
      setResult(null);

      try {
        // Stop scanning immediately so the QR is never read repeatedly
        stopCamera();

        const gpsPromise = requestGps(false);
        const firestoreResult = await submitAttendanceViaFirestore(
          firebaseUser.uid,
          cleanPayload,
          gpsPromise
        );

        // Only play success beep and display success AFTER Firestore confirms commit
        if (firestoreResult.ok) {
          processedSuccessRef.current.add(sessionKey);
          playSuccessBeep();
          onScanSuccess();
        } else {
          // Allow user to retry the same QR poster via "Scan Ulang" after an error
          lastScanRef.current = { payload: '', timestamp: 0 };
        }
        if (isMountedRef.current) {
          setResult(firestoreResult);
        }
      } catch (err) {
        lastScanRef.current = { payload: '', timestamp: 0 };
        if (isMountedRef.current) {
          setResult({
            ok: false,
            text: translateUnexpectedError(err, 'Gagal memproses verifikasi absensi.'),
          });
        }
      } finally {
        if (isMountedRef.current) {
          setSubmitting(false);
        }
        processingRef.current = false;
      }
    },
    [
      firebaseUser,
      onScanSuccess,
      requestGps,
      stopCamera,
      submitAttendanceViaFirestore,
      todayAttendance?.checkInTimeWib,
    ]
  );

  const openCameraStream = async (targetFacing: 'environment' | 'user', explicitDeviceId?: string) => {
    setResult(null);
    setCameraBlockedHelp(false);
    setVideoPausedPrompt(false);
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
        text: 'Browser ini tidak mendukung akses kamera live langsung. Gunakan tombol "Foto QR (Kamera HP)" atau "Pilih Gambar / Kamera" di bawah.',
      });
      return;
    }

    if (startingCameraRef.current) return;
    const hadActiveStream = Boolean(streamRef.current);
    stopCamera();
    const requestId = cameraRequestIdRef.current;
    startingCameraRef.current = true;
    setCameraStarting(true);
    console.log('[ABSENSI 1/10] Kamera diminta (facingMode:', targetFacing, ')');

    // Give Android/iOS camera HAL a brief release window when switching lenses
    if (hadActiveStream) {
      await new Promise((r) => window.setTimeout(r, 180));
      if (!isMountedRef.current || cameraRequestIdRef.current !== requestId) {
        startingCameraRef.current = false;
        return;
      }
    }

    let stream: MediaStream | null = null;
    let lastError: unknown = null;

    const getUserMediaWithTimeout = (
      constraints: MediaStreamConstraints,
      ms: number | null
    ): Promise<MediaStream> => {
      if (ms === null) {
        return navigator.mediaDevices.getUserMedia(constraints);
      }
      return new Promise<MediaStream>((resolve, reject) => {
        let finished = false;
        const timer = window.setTimeout(() => {
          if (finished) return;
          finished = true;
          reject(new DOMException('Kamera tidak merespons tepat waktu.', 'TimeoutError'));
        }, ms);

        navigator.mediaDevices
          .getUserMedia(constraints)
          .then((s) => {
            if (finished) {
              s.getTracks().forEach((t) => t.stop());
              return;
            }
            finished = true;
            window.clearTimeout(timer);
            resolve(s);
          })
          .catch((err) => {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            reject(err);
          });
      });
    };

    const constraintsList: MediaStreamConstraints[] = explicitDeviceId
      ? [
          {
            video: {
              deviceId: { exact: explicitDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          },
          { video: { deviceId: { exact: explicitDeviceId } }, audio: false },
        ]
      : [
          {
            video: {
              facingMode: { ideal: targetFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          },
          { video: { facingMode: { ideal: targetFacing } }, audio: false },
          { video: true, audio: false },
        ];

    // Never cut off a pending browser permission prompt with a timer; only time out when already granted.
    const camTimeoutMs = cameraPermState === 'granted' ? 8000 : null;
    for (const constraints of constraintsList) {
      try {
        stream = await getUserMediaWithTimeout(constraints, camTimeoutMs);
        break;
      } catch (err) {
        lastError = err;
        const errName = err instanceof DOMException ? err.name : '';
        if (
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          errName === 'SecurityError' ||
          errName === 'TimeoutError'
        ) {
          break;
        }
      }
    }

    // Android 11 fallback: enumerate videoinput devices directly if facingMode failed
    if (!stream) {
      const errName = lastError instanceof DOMException ? lastError.name : '';
      const isFatalErr =
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError' ||
        errName === 'TimeoutError';
      if (!isFatalErr && navigator.mediaDevices.enumerateDevices) {
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const cams = allDevices.filter((d) => d.kind === 'videoinput' && d.deviceId).slice(0, 3);
          const ordered =
            targetFacing === 'environment'
              ? [...cams].sort((a, b) => {
                  const aBack = /back|rear|environment|utama|belakang/i.test(a.label) ? 0 : 1;
                  const bBack = /back|rear|environment|utama|belakang/i.test(b.label) ? 0 : 1;
                  return aBack - bBack;
                })
              : cams;

          for (const cam of ordered) {
            try {
              stream = await getUserMediaWithTimeout(
                { video: { deviceId: { exact: cam.deviceId } }, audio: false },
                3500
              );
              break;
            } catch (devErr) {
              lastError = devErr;
            }
          }
        } catch {
          // ignore enumeration errors
        }
      }
    }

    if (!stream || !isMountedRef.current || cameraRequestIdRef.current !== requestId) {
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      startingCameraRef.current = false;
      if (!isMountedRef.current || cameraRequestIdRef.current !== requestId) return;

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
            ? 'Kamera live diblokir karena aplikasi masih dibuka di dalam pratinjau/iframe. Buka langsung di tab Chrome/Safari penuh atau gunakan "Foto QR (Kamera HP)".'
            : 'Izin kamera ditolak oleh browser HP (NotAllowedError). Aktifkan izin Kamera melalui pengaturan browser di bawah, lalu ketuk "Ulangi Aktivasi Kamera".',
        });
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: 'Kamera sedang digunakan aplikasi lain (NotReadableError). Tutup aplikasi kamera lain lalu ketuk "Ulangi Aktivasi Kamera", atau gunakan "Foto QR (Kamera HP)".',
        });
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: 'Kamera belakang tidak ditemukan pada perangkat ini (NotFoundError). Gunakan tombol "Foto QR (Kamera HP)" atau "Pilih Gambar / Kamera".',
        });
      } else if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: 'Resolusi kamera tidak didukung perangkat ini (OverconstrainedError). Ketuk "Ulangi Aktivasi Kamera" atau gunakan "Foto QR (Kamera HP)".',
        });
      } else {
        setCameraBlockedHelp(true);
        setResult({
          ok: false,
          text: `Gagal mengakses kamera (${errName || translateUnexpectedError(errMsg, 'tidak diketahui')}). Ketuk "Ulangi Aktivasi Kamera" atau gunakan "Foto QR (Kamera HP)".`,
        });
      }
      return;
    }

    startingCameraRef.current = false;
    setCameraPermState('granted');
    streamRef.current = stream;
    console.log('[ABSENSI 2/10] Izin kamera diberikan');

    // Warm up GPS only if location permission is already granted so Android/iOS don't pop two dialogs at once
    if (geoPermStateRef.current === 'granted') {
      startRealtimeGpsWarmup();
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings?.();
      if (settings?.deviceId) setSelectedDeviceId(settings.deviceId);
      const caps = (videoTrack.getCapabilities?.() ?? {}) as { torch?: boolean };
      setTorchSupported(Boolean(caps.torch));
    }

    setCameraActive(true);

    const videoEl = videoRef.current;
    if (!videoEl) {
      stopCamera();
      setCameraBlockedHelp(true);
      setResult({
        ok: false,
        text: 'Elemen kamera belum siap. Muat ulang halaman atau gunakan tombol "Foto QR (Kamera HP)".',
      });
      return;
    }

    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.setAttribute('webkit-playsinline', 'true');
    videoEl.setAttribute('muted', '');
    videoEl.setAttribute('autoplay', '');
    videoEl.srcObject = stream;

    const tryPlay = async () => {
      if (!isMountedRef.current || cameraRequestIdRef.current !== requestId) return;
      try {
        await videoEl.play();
        if (!isMountedRef.current || cameraRequestIdRef.current !== requestId) return;
        setVideoPausedPrompt(false);
        setCameraStarting(false);
        console.log('[ABSENSI 3/10] Kamera aktif');
      } catch {
        setVideoPausedPrompt(true);
        setCameraStarting(false);
      }
    };

    videoEl.onloadedmetadata = () => {
      void tryPlay();
    };
    videoEl.oncanplay = () => {
      setCameraStarting(false);
    };

    await tryPlay();
    window.setTimeout(() => {
      if (isMountedRef.current && cameraRequestIdRef.current === requestId) {
        setCameraStarting(false);
      }
    }, 600);

    // Enumerate camera lenses asynchronously so video preview starts instantly
    if (navigator.mediaDevices.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          if (isMountedRef.current) {
            setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
          }
        })
        .catch(() => {});
    }

    let detector: BarcodeDetectorLike | null = null;
    if (typeof window !== 'undefined' && typeof window.BarcodeDetector === 'function') {
      try {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        detector = null;
      }
    }

    let scanningFrame = false;
    let frameCount = 0;
    scanTimerRef.current = window.setInterval(async () => {
      if (scanningFrame || processingRef.current || document.hidden) return;
      const vid = videoRef.current;
      if (!vid || vid.readyState < 2 || vid.videoWidth === 0 || vid.videoHeight === 0) return;

      scanningFrame = true;
      frameCount += 1;
      try {
        if (detector) {
          try {
            const barcodes = await detector.detect(vid);
            const found = barcodes.find((b) => Boolean(b.rawValue));
            if (found?.rawValue) {
              void submitScannedQr(found.rawValue);
              return;
            }
          } catch {
            // Fall through to jsQR decode
          }
        }

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        // Decode crisp centered square qrbox (~72% of shorter side, up to 640px) for reliable
        // Android Chrome & iPhone Safari decoding; run full-frame fallback every 4th tick.
        const useFullFrame = frameCount % 4 === 0;
        const inversionMode: 'dontInvert' | 'attemptBoth' =
          frameCount % 8 === 0 ? 'attemptBoth' : 'dontInvert';

        if (useFullFrame) {
          const maxDim = 800;
          const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
          const w = Math.max(1, Math.floor(vid.videoWidth * scale));
          const h = Math.max(1, Math.floor(vid.videoHeight * scale));
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          ctx.drawImage(vid, 0, 0, w, h);
        } else {
          const cropSize = Math.floor(Math.min(vid.videoWidth, vid.videoHeight) * 0.72);
          const sx = Math.floor((vid.videoWidth - cropSize) / 2);
          const sy = Math.floor((vid.videoHeight - cropSize) / 2);
          const outSize = Math.min(640, cropSize);
          if (canvas.width !== outSize) canvas.width = outSize;
          if (canvas.height !== outSize) canvas.height = outSize;
          ctx.drawImage(vid, sx, sy, cropSize, cropSize, 0, 0, outSize, outSize);
        }

        const qrText = decodeCanvasWithJsQr(canvas, inversionMode, false);
        if (qrText) {
          void submitScannedQr(qrText);
        }
      } finally {
        scanningFrame = false;
      }
    }, 90);
  };

  const handleManualSnapshotScan = async () => {
    const vid = videoRef.current;
    const canvas = canvasRef.current;
    if (!vid || !canvas || vid.videoWidth === 0 || vid.videoHeight === 0) {
      setResult({ ok: false, text: 'Kamera belum siap. Tunggu sebentar hingga gambar kamera muncul.' });
      return;
    }

    if (typeof window !== 'undefined' && typeof window.BarcodeDetector === 'function') {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const foundList = await detector.detect(vid);
        const hit = foundList.find((b) => Boolean(b.rawValue));
        if (hit?.rawValue) {
          await submitScannedQr(hit.rawValue);
          return;
        }
      } catch {
        // fallback to jsQR
      }
    }

    const maxSnapDim = 1024;
    const scale = Math.min(1, maxSnapDim / Math.max(vid.videoWidth, vid.videoHeight));
    const sw = Math.max(1, Math.floor(vid.videoWidth * scale));
    const sh = Math.max(1, Math.floor(vid.videoHeight * scale));
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0, sw, sh);
    const decoded = decodeCanvasWithJsQr(canvas);
    if (decoded) {
      await submitScannedQr(decoded);
    } else {
      setResult({
        ok: false,
        text: 'QR Code belum terbaca pada bidikan ini. Dekatkan kamera agar kotak QR memenuhi bingkai merah dan fokus lalu coba lagi.',
      });
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleToggleFacing = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    setSelectedDeviceId('');
    if (cameraActive) {
      void openCameraStream(next);
    }
  };

  const decodePhotoFile = async (file: File): Promise<string | null> => {
    const canvas = canvasRef.current || document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas tidak tersedia.');

    const detectWithNative = async (
      source: ImageBitmap | HTMLImageElement
    ): Promise<string | null> => {
      if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') {
        return null;
      }
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const foundList = await detector.detect(source);
        const hit = foundList.find((b) => Boolean(b.rawValue));
        return hit?.rawValue || null;
      } catch {
        return null;
      }
    };

    const drawScaledAndDecode = (
      source: ImageBitmap | HTMLImageElement,
      naturalW: number,
      naturalH: number,
      maxDim: number,
      inversionAttempts: 'dontInvert' | 'attemptBoth',
      includeCrops: boolean
    ): string | null => {
      const maxNatural = Math.max(naturalW, naturalH);
      if (maxNatural <= 0) return null;
      const scale = Math.min(1, maxDim / maxNatural);
      const w = Math.max(1, Math.floor(naturalW * scale));
      const h = Math.max(1, Math.floor(naturalH * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
      return decodeCanvasWithJsQr(canvas, inversionAttempts, includeCrops);
    };

    if (typeof createImageBitmap === 'function') {
      // 1) Fast hardware-downscaled bitmap (~900px): finishes in <100ms on most Android phones
      let triedFast = false;
      try {
        const fastBitmap = await createImageBitmap(file, {
          resizeWidth: 900,
          resizeQuality: 'medium',
        } as ImageBitmapOptions);
        triedFast = true;
        try {
          const nativeFast = await detectWithNative(fastBitmap);
          if (nativeFast) return nativeFast;

          const jsFast = drawScaledAndDecode(
            fastBitmap,
            fastBitmap.width,
            fastBitmap.height,
            900,
            'dontInvert',
            true
          );
          if (jsFast) return jsFast;
        } finally {
          fastBitmap.close();
        }
      } catch {
        // Browser may not support resizeWidth option — fall through
      }

      // 2) Full bitmap fallback (hardware BarcodeDetector first, then single 1400px attemptBoth pass)
      let triedFullPass = false;
      try {
        const bitmap = await createImageBitmap(file);
        try {
          const nativeFull = await detectWithNative(bitmap);
          if (nativeFull) return nativeFull;

          if (!triedFast) {
            const quickPass = drawScaledAndDecode(
              bitmap,
              bitmap.width,
              bitmap.height,
              900,
              'dontInvert',
              true
            );
            if (quickPass) return quickPass;
          }

          const mediumPass = drawScaledAndDecode(
            bitmap,
            bitmap.width,
            bitmap.height,
            1400,
            'attemptBoth',
            false
          );
          triedFullPass = true;
          if (mediumPass) return mediumPass;
        } finally {
          bitmap.close();
        }
      } catch {
        // Fall through to object URL Image loader
      }
      if (triedFast && triedFullPass) return null;
    }

    // 3) Lightweight Object URL loader (avoids slow base64 FileReader memory copy)
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Format gambar tidak didukung oleh browser.'));
        el.src = objectUrl;
      });
      const nativeImg = await detectWithNative(img);
      if (nativeImg) return nativeImg;

      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      return (
        drawScaledAndDecode(img, w, h, 900, 'dontInvert', true) ||
        drawScaledAndDecode(img, w, h, 1400, 'attemptBoth', false)
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handlePhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setResult(null);
    setCameraBlockedHelp(false);
    setSubmittingStage('Membaca QR dari foto...');
    setSubmitting(true);

    // Only pre-warm GPS if permission is already granted so we don't trigger a competing dialog
    if (geoPermStateRef.current === 'granted') {
      startRealtimeGpsWarmup();
    }

    try {
      stopCamera();
      // Yield one frame so Android paints the loading status before canvas decoding
      await new Promise((r) => window.setTimeout(r, 0));
      const qrText = await decodePhotoFile(file);

      if (!qrText) {
        setSubmitting(false);
        setResult({
          ok: false,
          text: 'QR Code tidak terbaca dari foto. Dekatkan kamera ke poster QR agar jelas, fokus, terang, dan tidak miring lalu coba lagi.',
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

  const isDefaultStoreLocation = Boolean(
    storeSettings && isDefaultStoreCoords(storeSettings.latitude, storeSettings.longitude)
  );

  const mapsCompareUrl =
    coords && storeSettings
      ? `https://www.google.com/maps/dir/?api=1&origin=${coords.lat.toFixed(6)},${coords.lng.toFixed(
          6
        )}&destination=${storeSettings.latitude.toFixed(6)},${storeSettings.longitude.toFixed(6)}`
      : null;

  return (
    <div className="space-y-5">
      {/* Default Store Coordinates Warning */}
      {isDefaultStoreLocation && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-bold">Lokasi toko belum diatur oleh Admin (masih titik default Jakarta)</p>
            <p className="mt-0.5 text-amber-900">
              Minta Admin membuka menu <strong>Pengaturan</strong> lalu menekan <strong>Ambil GPS Akurat Sekarang</strong> atau menempel link Google Maps toko Wigata Digitalprint agar absensi tidak ditolak.
            </p>
          </div>
        </div>
      )}

      {/* Iframe Breakout Banner on Mobile/Embedded Preview */}
      {isInIframe && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center">
          <div>
            <p className="font-bold">Aplikasi sedang dibuka di pratinjau (iframe)</p>
            <p className="mt-0.5 text-amber-900">
              Pada HP Android, kamera &amp; GPS akurat sering diblokir di dalam pratinjau. Buka langsung di Chrome agar scan &amp; GPS berjalan lancar.
            </p>
          </div>
          <a
            href={typeof window !== 'undefined' ? window.location.href : '/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143056] whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Buka di Tab Chrome Penuh</span>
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
            onClick={() => requestGps(true).catch(() => {})}
            disabled={gpsLoading}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${gpsLoading ? 'animate-spin' : ''}`} />
            <span>
              {gpsLoading
                ? liveGpsAccuracy !== null
                  ? `Mengunci GPS (±${liveGpsAccuracy}m)...`
                  : 'Mengunci GPS Akurat...'
                : 'Kunci / Perbarui GPS'}
            </span>
          </button>
        </div>

        {/* GPS Info Row */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <MapPin className="h-4 w-4 text-[#0B1F3A]" />
            {coords ? (
              <span className="font-mono tabular-nums">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} (±{coords.accuracy}m ·{' '}
                {coords.accuracy <= 35 ? 'GPS Akurat' : coords.source === 'gps' ? 'GPS' : 'Jaringan'})
              </span>
            ) : (
              <span>Ketuk Kunci GPS sebelum scan atau akan dikunci otomatis saat scan</span>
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
              {mapsCompareUrl && (
                <a
                  href={mapsCompareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#0B1F3A] hover:underline"
                >
                  <span>Cek Peta</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </>
          )}
        </div>

        {coords && coords.accuracy > 80 && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Akurasi GPS HP masih ±{coords.accuracy}m (sinyal dalam ruangan lemah). Nyalakan <strong>Lokasi + Akurasi Lokasi Google</strong> di setelan HP atau geser sebentar dekat pintu toko lalu ketuk <strong>Kunci / Perbarui GPS</strong>.
          </div>
        )}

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

          {distanceHelp && (
            <div className="rounded-xl border border-red-200 bg-white p-3.5 text-xs font-normal text-slate-700 space-y-2">
              <p className="font-bold text-slate-900">Perbandingan Koordinat Lokasi:</p>
              <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] sm:grid-cols-2">
                <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                  <span className="block font-sans font-semibold text-slate-600">Posisi HP Anda (±{distanceHelp.userAccuracy}m)</span>
                  <span className="text-slate-900">
                    {distanceHelp.userLat.toFixed(6)}, {distanceHelp.userLng.toFixed(6)}
                  </span>
                </div>
                <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                  <span className="block font-sans font-semibold text-slate-600">Titik Toko Tersimpan (Radius {distanceHelp.radiusMeters}m)</span>
                  <span className="text-slate-900">
                    {distanceHelp.storeLat.toFixed(6)}, {distanceHelp.storeLng.toFixed(6)}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={`https://www.google.com/maps/dir/?api=1&origin=${distanceHelp.userLat.toFixed(6)},${distanceHelp.userLng.toFixed(6)}&destination=${distanceHelp.storeLat.toFixed(6)},${distanceHelp.storeLng.toFixed(6)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#143056]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Lihat Selisih di Google Maps</span>
                </a>
                <button
                  type="button"
                  onClick={() => requestGps(true).catch(() => {})}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Kunci Ulang GPS Akurat</span>
                </button>
              </div>
            </div>
          )}

          {cameraBlockedHelp && (
            <div className="rounded-xl border border-red-200 bg-white p-3.5 text-xs font-normal text-slate-700 space-y-2.5">
              <p className="font-bold text-slate-900">Cara Mengaktifkan Izin Kamera di HP:</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  <strong>Android Chrome:</strong> Ketuk ikon garis/gembok di kiri alamat web &rarr; <strong>Izin</strong> &rarr; aktifkan <strong>Kamera</strong> &amp; <strong>Lokasi</strong>, lalu muat ulang halaman.
                </li>
                <li>
                  <strong>Aplikasi Terpasang (PWA Android):</strong> Tekan lama ikon <strong>Absensi WG</strong> di layar utama &rarr; <strong>Info aplikasi / Setelan situs</strong> &rarr; izinkan <strong>Kamera</strong> &amp; <strong>Lokasi</strong>, lalu buka kembali aplikasi.
                </li>
                <li>
                  <strong>iPhone Safari:</strong> Buka <strong>Pengaturan &rarr; Safari &rarr; Kamera &rarr; Izinkan</strong> (atau ketuk ikon <strong>aA</strong> di kolom alamat &rarr; <strong>Pengaturan Situs Web &rarr; Kamera &rarr; Izinkan</strong>), lalu muat ulang halaman.
                </li>
                <li>
                  <strong>Alternatif Instan:</strong> Ketuk tombol <strong>Foto QR (Kamera HP)</strong> untuk memotret poster QR langsung dengan kamera bawaan HP.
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
                    <span>Buka di Tab Chrome/Safari Penuh</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => openCameraStream(facingMode)}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Ulangi Aktivasi Kamera</span>
                </button>
                <label
                  htmlFor={cameraInputId}
                  className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>Foto QR Sekarang</span>
                </label>
              </div>
            </div>
          )}

          {!result.ok && !cameraBlockedHelp && !distanceHelp && !isCompletedToday && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  lastScanRef.current = { payload: '', timestamp: 0 };
                  setResult(null);
                  void openCameraStream(facingMode);
                }}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143056]"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Scan Ulang</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Processing canvas & native label-linked file inputs (zero programmatic .click() issues on Android) */}
      <canvas ref={canvasRef} className="sr-only" />
      <input
        id={cameraInputId}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoCapture}
        disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
        className="sr-only"
      />
      <input
        id={galleryInputId}
        type="file"
        accept="image/*"
        onChange={handlePhotoCapture}
        disabled={submitting || (storeSettings ? !storeSettings.qrEnabled : false)}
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
            {/* Always keep video mounted so Android 11 getUserMedia never hits a React commit race */}
            <div
              className={
                showCameraBox
                  ? 'relative aspect-square w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-950'
                  : 'pointer-events-none fixed -left-[9999px] top-0 h-px w-px overflow-hidden opacity-0'
              }
            >
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                className="h-full w-full object-cover"
              />
              {showCameraBox && (
                <>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-56 w-56 rounded-2xl border-2 border-red-500/90 shadow-[0_0_0_9999px_rgba(11,31,58,0.42)]" />
                  </div>
                  {cameraStarting && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 text-xs font-semibold text-white">
                      Menghubungkan kamera HP...
                    </div>
                  )}
                  {videoPausedPrompt && !cameraStarting && (
                    <button
                      type="button"
                      onClick={() => {
                        videoRef.current?.play().then(() => setVideoPausedPrompt(false)).catch(() => {});
                      }}
                      className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs font-bold text-white"
                    >
                      Ketuk Layar untuk Memulai Kamera
                    </button>
                  )}
                </>
              )}
            </div>

            {showCameraBox && videoDevices.length > 1 && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                  Lensa:
                </label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => {
                    const devId = e.target.value;
                    setSelectedDeviceId(devId);
                    openCameraStream(facingMode, devId);
                  }}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-[#0B1F3A] focus:outline-none"
                >
                  {videoDevices.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Kamera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!showCameraBox && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B1F3A] text-white">
                  <Camera className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-bold text-slate-900">
                  {submitting ? submittingStage : 'Kamera Scanner Siap'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {cameraPermState === 'denied'
                    ? 'Izin kamera live ditolak browser. Gunakan tombol "Foto QR (Kamera HP)" di bawah (langsung buka kamera HP).'
                    : 'Gunakan kamera live atau langsung Foto QR memakai kamera bawaan HP Anda.'}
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
                        ? submittingStage
                        : todayAttendance
                        ? 'Aktifkan Kamera (Absen Pulang)'
                        : 'Aktifkan Kamera (Absen Masuk)'}
                    </span>
                  </button>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label
                      htmlFor={cameraInputId}
                      onClick={() => {
                        if (geoPermStateRef.current === 'granted') startRealtimeGpsWarmup();
                      }}
                      className={`inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 ${
                        submitting || (storeSettings ? !storeSettings.qrEnabled : false)
                          ? 'pointer-events-none opacity-50'
                          : ''
                      }`}
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span>Foto QR (Kamera HP)</span>
                    </label>
                    <label
                      htmlFor={galleryInputId}
                      onClick={() => {
                        if (geoPermStateRef.current === 'granted') startRealtimeGpsWarmup();
                      }}
                      className={`inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 ${
                        submitting || (storeSettings ? !storeSettings.qrEnabled : false)
                          ? 'pointer-events-none opacity-50'
                          : ''
                      }`}
                    >
                      <FolderOpen className="h-4 w-4" />
                      <span>Pilih Gambar / Kamera</span>
                    </label>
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
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleManualSnapshotScan}
                  disabled={cameraStarting || submitting}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <ScanLine className="h-4 w-4" />
                  <span>Jepret &amp; Scan Sekarang</span>
                </button>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleToggleFacing}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <SwitchCamera className="h-4 w-4" />
                    <span>{facingMode === 'environment' ? 'Depan' : 'Belakang'}</span>
                  </button>
                  {torchSupported ? (
                    <button
                      type="button"
                      onClick={handleToggleTorch}
                      className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                        torchOn
                          ? 'border-amber-400 bg-amber-50 text-amber-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Flashlight className="h-4 w-4" />
                      <span>{torchOn ? 'Lampu On' : 'Lampu'}</span>
                    </button>
                  ) : (
                    <label
                      htmlFor={cameraInputId}
                      className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span>Foto QR</span>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
