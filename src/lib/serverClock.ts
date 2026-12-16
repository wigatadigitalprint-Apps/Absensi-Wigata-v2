export interface ServerClock {
  dateKey: string;
  timeWib: string;
  totalSeconds: number;
  epochMs: number;
  source: 'api' | 'http-date';
}

let cachedBackendStatus: 'unknown' | 'available' | 'unavailable' = 'unknown';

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
 * Prevents firing POST `/api/attendance/scan` on static preview hosts that return 404.
 */
export async function isBackendApiAvailable(): Promise<boolean> {
  if (cachedBackendStatus !== 'unknown') {
    return cachedBackendStatus === 'available';
  }
  try {
    const res = await fetch('/api/server-time', {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      cachedBackendStatus = 'available';
      return true;
    }
    if (res.status === 404 || !contentType.includes('application/json')) {
      cachedBackendStatus = 'unavailable';
      return false;
    }
  } catch {
    // Transient network error — keep status unknown so next call can retry
  }
  return false;
}

/**
 * Fetches authoritative WIB clock from Express `/api/server-time` when available,
 * or falls back cleanly to same-origin server HTTP `Date` header on static hosting.
 * Never uses the user's local phone clock.
 */
export async function fetchAuthoritativeJakartaClock(): Promise<ServerClock> {
  if (cachedBackendStatus !== 'unavailable') {
    try {
      const apiRes = await fetch('/api/server-time', {
        cache: 'no-store',
        signal: AbortSignal.timeout(2500),
      });
      const contentType = apiRes.headers.get('content-type') || '';
      if (apiRes.ok && contentType.includes('application/json')) {
        const raw = await apiRes.text();
        const data = JSON.parse(raw) as {
          dateKey?: string;
          timeWib?: string;
          epochMs?: number;
        };
        if (data.dateKey && data.timeWib) {
          cachedBackendStatus = 'available';
          const [h, m, s] = data.timeWib.split(':').map(Number);
          return {
            dateKey: data.dateKey,
            timeWib: data.timeWib,
            totalSeconds: (h || 0) * 3600 + (m || 0) * 60 + (s || 0),
            epochMs: typeof data.epochMs === 'number' ? data.epochMs : Date.now(),
            source: 'api',
          };
        }
      } else if (apiRes.status === 404 || !contentType.includes('application/json')) {
        cachedBackendStatus = 'unavailable';
      }
    } catch {
      // Fall through to HTTP Date header check
    }
  }

  const origin =
    typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? window.location.origin
      : '';
  const bust = Date.now();
  let dateHeader: string | null = null;

  try {
    const headRes = await fetch(`${origin}/?_clock=${bust}`, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    dateHeader = headRes.headers.get('date');
  } catch {
    // try GET fallback
  }

  if (!dateHeader) {
    try {
      const getRes = await fetch(`${origin}/manifest.webmanifest?_clock=${bust}`, {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(2500),
      });
      dateHeader = getRes.headers.get('date');
    } catch {
      // ignore
    }
  }

  if (!dateHeader) {
    throw new Error('Tidak dapat memverifikasi waktu server. Periksa koneksi internet Anda.');
  }
  const serverDate = new Date(dateHeader);
  if (Number.isNaN(serverDate.getTime())) {
    throw new Error('Format waktu server tidak valid.');
  }
  return {
    ...formatJakartaClockFromDate(serverDate),
    source: 'http-date',
  };
}
