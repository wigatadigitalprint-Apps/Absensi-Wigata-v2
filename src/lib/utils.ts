export async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateStoreQrToken(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `WGD-STORE-${hex}`;
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function formatIndonesianDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function getJakartaDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

export function getWeekStartDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const day = date.getUTCDay(); // 0 = Sun, 1 = Mon
  const diffToMon = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diffToMon);
  return date.toISOString().slice(0, 10);
}

export function getMonthPrefix(dateKey: string): string {
  return dateKey.slice(0, 7); // YYYY-MM
}

export function parseFriendlyError(error: unknown): string {
  if (!error) return 'Terjadi kesalahan yang tidak diketahui.';
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error) return parsed.error;
    } catch {
      // ignore
    }
  }
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const combined = `${code} ${raw}`.toLowerCase();

  if (combined.includes('auth/invalid-credential') || combined.includes('auth/wrong-password') || combined.includes('auth/user-not-found')) {
    return 'Email atau kata sandi salah. Periksa kembali kredensial Anda.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'Email sudah terdaftar pada sistem.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Kata sandi terlalu lemah. Gunakan minimal 6 karakter.';
  }
  if (combined.includes('auth/operation-not-allowed')) {
    return 'Metode login Email/Password belum diaktifkan di Firebase Console.';
  }
  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Jendela login Google ditutup sebelum selesai.';
  }
  if (combined.includes('unauthenticated') || combined.includes('auth/user-token-expired')) {
    return 'Sesi login Anda sudah berakhir atau belum terautentikasi. Silakan keluar lalu login ulang.';
  }
  if (combined.includes('permission-denied') || combined.includes('missing or insufficient permissions')) {
    return 'Akses ditolak oleh aturan keamanan database (permission-denied). Pastikan akun aktif, QR toko aktif, dan tanggal HP/server sesuai.';
  }
  if (combined.includes('invalid-argument')) {
    return 'Format data absensi tidak valid (invalid-argument). Muat ulang halaman lalu coba scan ulang.';
  }
  if (combined.includes('failed-precondition')) {
    return 'Kondisi penyimpanan database belum terpenuhi (failed-precondition). Muat ulang halaman lalu coba lagi.';
  }
  if (combined.includes('resource-exhausted')) {
    return 'Batas kuota harian database tercapai sementara (resource-exhausted). Hubungi Admin.';
  }
  if (combined.includes('deadline-exceeded') || combined.includes('unavailable') || combined.includes('client is offline')) {
    return 'Koneksi ke database sedang terputus atau sibuk. Periksa internet Anda lalu coba scan ulang.';
  }
  return raw;
}
