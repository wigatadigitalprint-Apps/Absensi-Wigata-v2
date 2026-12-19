import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const firebaseConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf-8')
);

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const databaseId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? firebaseConfig.firestoreDatabaseId
    : '(default)';

const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${databaseId}/documents`;

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
}

function fromFirestoreFields(fields: Record<string, FirestoreValue> | undefined): Record<string, unknown> {
  if (!fields) return {};
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    if ('stringValue' in val) result[key] = val.stringValue;
    else if ('integerValue' in val) result[key] = Number(val.integerValue);
    else if ('doubleValue' in val) result[key] = Number(val.doubleValue);
    else if ('booleanValue' in val) result[key] = Boolean(val.booleanValue);
    else if ('nullValue' in val) result[key] = null;
    else if ('timestampValue' in val) result[key] = val.timestampValue;
  }
  return result;
}

function getJakartaClock(date: Date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const rawHour = map.hour === '24' ? '00' : (map.hour || '00');
  const hour = rawHour.padStart(2, '0');
  const minute = (map.minute || '00').padStart(2, '0');
  const second = (map.second || '00').padStart(2, '0');
  const month = (map.month || '01').padStart(2, '0');
  const day = (map.day || '01').padStart(2, '0');
  const dateKey = `${map.year}-${month}-${day}`;
  const timeWib = `${hour}:${minute}:${second}`;
  const hourNum = Number(hour);
  const minuteNum = Number(minute);
  const secondNum = Number(second);
  return {
    dateKey,
    timeWib,
    hourNum,
    minuteNum,
    secondNum,
    totalSeconds: hourNum * 3600 + minuteNum * 60 + secondNum,
    serverIso: date.toISOString(),
    epochMs: date.getTime(),
  };
}

function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function parseTimeToSeconds(hhmm: string, fallbackHour: number, fallbackMinute: number): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) return fallbackHour * 3600 + fallbackMinute * 60;
  return Number(match[1]) * 3600 + Number(match[2]) * 60;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const normalizedA = a.trim().toLowerCase();
  const normalizedB = b.trim().toLowerCase();
  if (normalizedA.length !== normalizedB.length || normalizedA.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(normalizedA, 'utf8'), Buffer.from(normalizedB, 'utf8'));
}

async function fetchFirestoreDoc(docPath: string, idToken: string) {
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore read failed (${res.status}): ${errText}`);
  }
  const json = (await res.json()) as { fields?: Record<string, FirestoreValue> };
  return fromFirestoreFields(json.fields);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/server-time', (_req: Request, res: Response) => {
    const clock = getJakartaClock();
    res.json({
      dateKey: clock.dateKey,
      timeWib: clock.timeWib,
      timezone: 'Asia/Jakarta',
      serverIso: clock.serverIso,
      epochMs: clock.epochMs,
    });
  });

  app.get('/api/geocode/reverse', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Koordinat lat/lng tidak valid.' });
      return;
    }
    try {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', lat.toFixed(6));
      url.searchParams.set('lon', lng.toFixed(6));
      url.searchParams.set('accept-language', 'id');
      url.searchParams.set('addressdetails', '1');

      const geoRes = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'AbsensiWigataDigitalprint/1.0',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!geoRes.ok) {
        res.status(502).json({ error: 'Gagal mengambil detail alamat dari peta.' });
        return;
      }
      const data = (await geoRes.json()) as {
        display_name?: string;
        address?: Record<string, string>;
      };
      const addr = data.address ?? {};
      const parts = [
        addr.road || addr.pedestrian || addr.residential,
        addr.house_number,
        addr.suburb || addr.village || addr.neighbourhood,
        addr.city_district || addr.town || addr.city || addr.county,
        addr.state,
      ].filter(Boolean);
      const formattedAddress = parts.length > 0 ? parts.join(', ') : (data.display_name || '');
      res.json({ address: formattedAddress.slice(0, 250) });
    } catch {
      res.status(502).json({ error: 'Layanan alamat sedang sibuk. Anda tetap dapat mengisi alamat manual.' });
    }
  });

  app.get('/api/geocode/search', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 3 || q.length > 150) {
      res.status(400).json({ error: 'Kata kunci alamat minimal 3 karakter.' });
      return;
    }
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('q', q);
      url.searchParams.set('countrycodes', 'id');
      url.searchParams.set('accept-language', 'id');
      url.searchParams.set('limit', '5');

      const geoRes = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'AbsensiWigataDigitalprint/1.0',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!geoRes.ok) {
        res.status(502).json({ error: 'Pencarian alamat gagal.' });
        return;
      }
      const items = (await geoRes.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      const results = items
        .map((item) => ({
          address: String(item.display_name || '').slice(0, 250),
          latitude: Number(item.lat),
          longitude: Number(item.lon),
        }))
        .filter((item) => item.address && Number.isFinite(item.latitude) && Number.isFinite(item.longitude));
      res.json({ results });
    } catch {
      res.status(502).json({ error: 'Layanan pencarian alamat tidak merespons.' });
    }
  });

  app.get('/api/maps/resolve', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || rawUrl.length > 500) {
      res.status(400).json({ error: 'Link Google Maps tidak valid.' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Format URL tidak valid.' });
      return;
    }

    const allowedHosts = new Set([
      'maps.app.goo.gl',
      'goo.gl',
      'maps.google.com',
      'www.google.com',
      'google.com',
      'maps.google.co.id',
      'www.google.co.id',
    ]);
    if (parsedUrl.protocol !== 'https:' || !allowedHosts.has(parsedUrl.hostname.toLowerCase())) {
      res.status(400).json({ error: 'Hanya link resmi Google Maps (https) yang diizinkan.' });
      return;
    }

    const extractCoords = (text: string): { lat: number; lng: number } | null => {
      const patterns = [
        /[?&](?:q|ll|query|destination|center)=(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/i,
        /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
        /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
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
    };

    try {
      const direct = extractCoords(parsedUrl.toString());
      if (direct) {
        res.json({ latitude: direct.lat, longitude: direct.lng });
        return;
      }

      const mapRes = await fetch(parsedUrl.toString(), {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36',
        },
        signal: AbortSignal.timeout(7000),
      });

      const fromFinalUrl = extractCoords(mapRes.url);
      if (fromFinalUrl) {
        res.json({ latitude: fromFinalUrl.lat, longitude: fromFinalUrl.lng });
        return;
      }

      const html = await mapRes.text();
      const fromHtml = extractCoords(html);
      if (fromHtml) {
        res.json({ latitude: fromHtml.lat, longitude: fromHtml.lng });
        return;
      }

      res.status(422).json({
        error: 'Koordinat tidak ditemukan di link tersebut. Salin koordinat angka dari Google Maps lalu tempel langsung.',
      });
    } catch {
      res.status(502).json({ error: 'Gagal membuka link Google Maps singkat.' });
    }
  });

  app.post('/api/attendance/scan', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Sesi login tidak valid. Silakan login ulang.' });
        return;
      }
      const idToken = authHeader.slice('Bearer '.length).trim();
      if (!idToken) {
        res.status(401).json({ error: 'Token autentikasi kosong.' });
        return;
      }

      const decoded = await adminAuth.verifyIdToken(idToken);
      const uid = decoded.uid;

      const body = req.body as Record<string, unknown>;
      const qrPayload = typeof body?.qrPayload === 'string' ? body.qrPayload.trim() : '';
      const latitude = typeof body?.latitude === 'number' ? body.latitude : Number.NaN;
      const longitude = typeof body?.longitude === 'number' ? body.longitude : Number.NaN;
      const gpsAccuracy = typeof body?.accuracy === 'number' && Number.isFinite(body.accuracy)
        ? Math.round(body.accuracy)
        : null;

      if (!qrPayload || qrPayload.length > 256) {
        res.status(400).json({ error: 'Kode QR tidak valid atau kosong.' });
        return;
      }
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        res.status(400).json({ error: 'Koordinat GPS tidak valid. Aktifkan lokasi perangkat Anda.' });
        return;
      }

      const clock = getJakartaClock();
      const attendanceDocId = `${uid}_${clock.dateKey}`;

      // Fetch user profile, store settings, and today's attendance in parallel
      const [userDoc, settingsDoc, existingAttendance] = await Promise.all([
        fetchFirestoreDoc(`users/${uid}`, idToken),
        fetchFirestoreDoc('storeSettings/main', idToken),
        fetchFirestoreDoc(`attendance/${attendanceDocId}`, idToken),
      ]);

      if (!userDoc) {
        res.status(403).json({
          error: 'Akun Anda belum terdaftar sebagai karyawan Wigata Digitalprint. Hubungi Admin.',
        });
        return;
      }
      if (userDoc.isActive !== true) {
        res.status(403).json({
          error: 'Akun karyawan Anda sedang dinonaktifkan. Hubungi Admin.',
        });
        return;
      }

      const userName = String(userDoc.name || 'Karyawan').slice(0, 100);
      const employeeCode = String(userDoc.employeeCode || '-').slice(0, 30);

      if (!settingsDoc) {
        res.status(400).json({
          error: 'Pengaturan toko & QR belum dikonfigurasi oleh Admin.',
        });
        return;
      }

      if (settingsDoc.qrEnabled !== true) {
        res.status(403).json({
          error: 'QR Code absensi toko saat ini sedang dinonaktifkan oleh Admin.',
        });
        return;
      }

      const activeQrHash = typeof settingsDoc.activeQrHash === 'string' ? settingsDoc.activeQrHash : '';
      if (!activeQrHash) {
        res.status(403).json({
          error: 'QR Code toko belum dibuat oleh Admin.',
        });
        return;
      }

      // 3. Validate QR payload against SHA-256 hash stored in Firestore
      const incomingHash = crypto.createHash('sha256').update(qrPayload).digest('hex');
      if (!timingSafeHexEqual(incomingHash, activeQrHash)) {
        res.status(403).json({
          error: 'QR Code tidak valid atau sudah diganti. Gunakan QR resmi toko Wigata Digitalprint.',
        });
        return;
      }

      // 4. Validate GPS radius on server
      const storeLat = Number(settingsDoc.latitude);
      const storeLng = Number(settingsDoc.longitude);
      if (!Number.isFinite(storeLat) || !Number.isFinite(storeLng)) {
        res.status(400).json({
          error: 'Koordinat lokasi toko belum diatur dengan valid oleh Admin.',
        });
        return;
      }
      const radiusMeters = Number(settingsDoc.radiusMeters) || 100;
      const distanceMeters = Math.round(haversineDistanceMeters(latitude, longitude, storeLat, storeLng));

      if (distanceMeters > radiusMeters) {
        const accuracyHint =
          gpsAccuracy !== null && gpsAccuracy > 80
            ? ` (akurasi GPS HP Anda saat ini ±${gpsAccuracy}m — sinyal lemah. Aktifkan 'Akurasi Lokasi' di Pengaturan Lokasi HP atau dekati pintu toko lalu coba lagi)`
            : '';
        res.status(403).json({
          error: `Lokasi Anda berjarak ${distanceMeters} meter dari toko (batas maksimal ${radiusMeters} meter)${accuracyHint}. Pastikan Anda berada di area Wigata Digitalprint.`,
          distanceMeters,
          radiusMeters,
        });
        return;
      }

      // 5. Work schedule bounds in Asia/Jakarta
      const workStartStr = typeof settingsDoc.workStartTime === 'string' ? settingsDoc.workStartTime : '08:30';
      const workEndStr = typeof settingsDoc.workEndTime === 'string' ? settingsDoc.workEndTime : '17:00';
      const startSeconds = parseTimeToSeconds(workStartStr, 8, 30);
      const endSeconds = parseTimeToSeconds(workEndStr, 17, 0);

      const docResourceName = `projects/${firebaseConfig.projectId}/databases/${databaseId}/documents/attendance/${attendanceDocId}`;

      if (!existingAttendance) {
        // First scan of the day -> ABSEN MASUK
        const isLate = clock.totalSeconds > startSeconds;
        const lateMinutes = isLate
          ? Math.max(1, Math.ceil((clock.totalSeconds - startSeconds) / 60))
          : 0;
        const status = isLate ? 'terlambat' : 'hadir';

        const commitBody = {
          writes: [
            {
              currentDocument: { exists: false },
              update: {
                name: docResourceName,
                fields: {
                  id: { stringValue: attendanceDocId },
                  userId: { stringValue: uid },
                  userName: { stringValue: userName },
                  employeeCode: { stringValue: employeeCode },
                  dateKey: { stringValue: clock.dateKey },
                  checkInTimeWib: { stringValue: clock.timeWib },
                  checkInLat: { doubleValue: latitude },
                  checkInLng: { doubleValue: longitude },
                  checkInDistanceMeters: { integerValue: String(distanceMeters) },
                  status: { stringValue: status },
                  lateMinutes: { integerValue: String(lateMinutes) },
                  checkOutAt: { nullValue: null },
                  checkOutTimeWib: { nullValue: null },
                  checkOutLat: { nullValue: null },
                  checkOutLng: { nullValue: null },
                  checkOutDistanceMeters: { nullValue: null },
                  notes: { stringValue: '' },
                },
              },
              updateTransforms: [
                { fieldPath: 'checkInAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
        };

        const commitRes = await fetch(`${FIRESTORE_BASE}:commit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify(commitBody),
        });

        if (!commitRes.ok) {
          const errText = await commitRes.text();
          res.status(commitRes.status).json({ error: `Gagal menyimpan absen masuk: ${errText}` });
          return;
        }

        res.json({
          mode: 'check_in',
          dateKey: clock.dateKey,
          timeWib: clock.timeWib,
          status,
          lateMinutes,
          distanceMeters,
          message:
            status === 'terlambat'
              ? `Absen Masuk tercatat pukul ${clock.timeWib} WIB (Terlambat ${lateMinutes} menit).`
              : `Absen Masuk berhasil tercatat tepat waktu pukul ${clock.timeWib} WIB.`,
        });
        return;
      }

      // Already checked in today -> check if already checked out
      if (existingAttendance.checkOutAt !== null && existingAttendance.checkOutAt !== undefined) {
        res.status(409).json({
          error: `Anda sudah mencatat Absen Masuk dan Absen Pulang untuk tanggal ${clock.dateKey}.`,
        });
        return;
      }

      // Second scan of the day -> ABSEN PULANG
      const commitBody = {
        writes: [
          {
            currentDocument: { exists: true },
            update: {
              name: docResourceName,
              fields: {
                checkOutTimeWib: { stringValue: clock.timeWib },
                checkOutLat: { doubleValue: latitude },
                checkOutLng: { doubleValue: longitude },
                checkOutDistanceMeters: { integerValue: String(distanceMeters) },
              },
            },
            updateMask: {
              fieldPaths: [
                'checkOutTimeWib',
                'checkOutLat',
                'checkOutLng',
                'checkOutDistanceMeters',
              ],
            },
            updateTransforms: [
              { fieldPath: 'checkOutAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      };

      const commitRes = await fetch(`${FIRESTORE_BASE}:commit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(commitBody),
      });

      if (!commitRes.ok) {
        const errText = await commitRes.text();
        res.status(commitRes.status).json({ error: `Gagal menyimpan absen pulang: ${errText}` });
        return;
      }

      const earlyLeave = clock.totalSeconds < endSeconds;
      res.json({
        mode: 'check_out',
        dateKey: clock.dateKey,
        timeWib: clock.timeWib,
        distanceMeters,
        earlyLeave,
        message: earlyLeave
          ? `Absen Pulang tercatat pukul ${clock.timeWib} WIB (sebelum jam pulang ${workEndStr} WIB).`
          : `Absen Pulang berhasil tercatat pukul ${clock.timeWib} WIB. Terima kasih atas kerja keras Anda hari ini!`,
      });
    } catch (err) {
      console.error('Error in /api/attendance/scan:', err);
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan server saat validasi absensi.';
      res.status(500).json({ error: message });
    }
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    app.use((req: Request, res: Response, next) => {
      if (
        req.path === '/' ||
        req.path === '/index.html' ||
        req.path === '/sw.js' ||
        req.path === '/dev-sw.js' ||
        req.path === '/manifest.webmanifest'
      ) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
      next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
