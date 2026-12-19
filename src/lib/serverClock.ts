export interface ServerClock {
  dateKey: string;
  timeWib: string;
  totalSeconds: number;
  epochMs: number;
  source: 'api' | 'http-date';
}

let cachedBackendStatus: 'unknown' | 'available' | 'unavailable' = 'unknown';
let cachedServerBase: { epochMs: number; perfNowMs: number; source: 'api' | 'http-date' } | null = null;

function rememberServerClock(epochMs: number, source: 'api' | 'http-date'): void {
  if (Number.isFinite(epochMs)) {
    cachedServerBase = { epochMs, perfNowMs: performance.now(), source };
  }
}

/**
 * Returns the latest synced authoritative server WIB clock offset from memory (0ms).
 * Returns null if the server clock has never been synced in this session.
 */
export function getCachedJakartaClock(): ServerClock | null {
  if (!cachedServerBase) return null;
  const elapsed = Math.max(0, performance.now() - cachedServerBase.perfNowMs);
  return {
    ...formatJakartaClockFromDate(new Date(cachedServerBase.epochMs + elapsed)),
    source: cachedServerBase.source,
  };
}

/**
 * Cross-browser fetch with timeout using AbortController (compatible with Chrome 66+ / Android 11).
 * Avoids AbortSignal.timeout() which is missing in Chromium < 103.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 2000
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timerId = window.setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // ignore
    }
  }, timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timerId);
  }
}

export function formatJakartaClockFromDate(date: Date): Omit<ServerClock, 'source'> {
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
    totalSeconds: hourNum * 3600 + minuteNum * 60 + secondNum,
    epochMs: date.getTime(),
  };
}

export function parseTimeToSeconds(hhmm: string, fallbackHour: number, fallbackMinute: number): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) return fallbackHour * 3600 + fallbackMinute * 60;
  return Number(match[1]) * 3600 + Number(match[2]) * 60;
}

/**
 * Checks whether the Express `/api/*` backend is mounted on this origin.
 * Prevents firing POST requests on static preview hosts (e.g., Netlify).
 */
export async function isBackendApiAvailable(): Promise<boolean> {
  if (cachedBackendStatus !== 'unknown') {
    return cachedBackendStatus === 'available';
  }
  try {
    const res = await fetchWithTimeout('/api/server-time', { cache: 'no-store' }, 1600);
    const contentType = res.headers.get('content-type') || '';
    const bodyText = await res.text();
    console.log('[API probe] /api/server-time status:', res.status, 'type:', contentType, 'body:', bodyText.slice(0, 120));
    if (res.ok && contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(bodyText) as { epochMs?: number };
        if (typeof parsed.epochMs === 'number') {
          rememberServerClock(parsed.epochMs, 'api');
        }
        cachedBackendStatus = 'available';
        return true;
      } catch {
        cachedBackendStatus = 'unavailable';
        return false;
      }
    }
    cachedBackendStatus = 'unavailable';
    return false;
  } catch (err) {
    console.log('[API probe] /api/server-time unavailable:', err instanceof Error ? err.message : String(err));
    cachedBackendStatus = 'unavailable';
    return false;
  }
}

/**
 * Fetches authoritative WIB clock from Express `/api/server-time` when available,
 * or falls back cleanly to same-origin server HTTP `Date` header on static hosting (Netlify).
 * Never uses the user's local phone clock.
 */
export async function fetchAuthoritativeJakartaClock(): Promise<ServerClock> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Jaringan sedang offline. Periksa koneksi internet HP Anda.');
  }

  if (cachedBackendStatus !== 'unavailable') {
    try {
      const apiRes = await fetchWithTimeout('/api/server-time', { cache: 'no-store' }, 1800);
      const contentType = apiRes.headers.get('content-type') || '';
      const raw = await apiRes.text();
      console.log('[ServerClock] /api/server-time status:', apiRes.status, 'body:', raw.slice(0, 120));
      if (apiRes.ok && contentType.includes('application/json')) {
        const data = JSON.parse(raw) as {
          dateKey?: string;
          timeWib?: string;
          epochMs?: number;
        };
        if (data.dateKey && data.timeWib) {
          cachedBackendStatus = 'available';
          const epochMs = typeof data.epochMs === 'number' ? data.epochMs : Date.now();
          rememberServerClock(epochMs, 'api');
          const [h, m, s] = data.timeWib.split(':').map(Number);
          return {
            dateKey: data.dateKey,
            timeWib: data.timeWib,
            totalSeconds: (h || 0) * 3600 + (m || 0) * 60 + (s || 0),
            epochMs,
            source: 'api',
          };
        }
      }
      cachedBackendStatus = 'unavailable';
    } catch (err) {
      console.log('[ServerClock] /api/server-time fallback:', err instanceof Error ? err.message : String(err));
      cachedBackendStatus = 'unavailable';
    }
  }

  const origin =
    typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? window.location.origin
      : '';
  const bust = Date.now();
  let dateHeader: string | null = null;

  try {
    const headRes = await fetchWithTimeout(
      `${origin}/?_clock=${bust}`,
      { method: 'HEAD', cache: 'no-store' },
      1800
    );
    dateHeader = headRes.headers.get('date');
    console.log('[ServerClock] HEAD / status:', headRes.status, 'date:', dateHeader);
  } catch (err) {
    console.log('[ServerClock] HEAD / error:', err instanceof Error ? err.message : String(err));
  }

  if (!dateHeader) {
    try {
      const getRes = await fetchWithTimeout(
        `${origin}/manifest.webmanifest?_clock=${bust}`,
        { method: 'GET', cache: 'no-store' },
        1800
      );
      dateHeader = getRes.headers.get('date');
      console.log('[ServerClock] GET manifest status:', getRes.status, 'date:', dateHeader);
    } catch (err) {
      console.log('[ServerClock] GET manifest error:', err instanceof Error ? err.message : String(err));
    }
  }

  if (!dateHeader) {
    throw new Error('Tidak dapat memverifikasi waktu server. Periksa koneksi internet Anda.');
  }
  const serverDate = new Date(dateHeader);
  if (Number.isNaN(serverDate.getTime())) {
    throw new Error('Format waktu server tidak valid.');
  }
  rememberServerClock(serverDate.getTime(), 'http-date');
  return {
    ...formatJakartaClockFromDate(serverDate),
    source: 'http-date',
  };
}
