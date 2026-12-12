import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, Mail, MapPin, QrCode, Clock, ShieldCheck, AlertCircle } from 'lucide-react';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { fetchAuthoritativeJakartaClock } from '../lib/serverClock';

interface ServerClockResponse {
  dateKey: string;
  timeWib: string;
}

export const LoginPage: React.FC = () => {
  const { loginWithEmail, loginWithGoogle, authError, clearAuthError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverTime, setServerTime] = useState<ServerClockResponse | null>(null);

  useEffect(() => {
    let active = true;
    const syncTime = async () => {
      try {
        const clock = await fetchAuthoritativeJakartaClock();
        if (active) {
          setServerTime({ dateKey: clock.dateKey, timeWib: clock.timeWib });
        }
      } catch {
        // Silent fallback if offline
      }
    };
    syncTime();
    const timer = setInterval(syncTime, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    try {
      await loginWithEmail(email, password);
    } catch {
      // Error surfaced via authError
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    clearAuthError();
    setSubmitting(true);
    try {
      await loginWithGoogle();
    } catch {
      // Error surfaced via authError
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 lg:grid lg:grid-cols-12">
      {/* Left Brand Panel */}
      <div className="relative flex flex-col justify-between bg-[#0B1F3A] px-6 py-8 text-white lg:col-span-5 lg:px-12 lg:py-12">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/icon.svg"
              alt="Logo Wigata Digitalprint"
              className="h-10 w-10 rounded-xl border border-white/15 bg-[#0B1F3A]"
              referrerPolicy="no-referrer"
            />
            <div>
              <p className="text-sm font-bold tracking-tight text-white">WIGATA DIGITALPRINT</p>
              <p className="text-xs text-slate-300">Sistem Absensi Karyawan</p>
            </div>
          </div>
          <PWAInstallButton variant="header" />
        </div>

        <div className="my-10 space-y-6 lg:my-0">
          <div className="h-1 w-12 bg-red-600" />
          <h1 className="text-3xl font-extrabold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
            ABSENSI WIGATA DIGITALPRINT
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-slate-300">
            Portal kehadiran terintegrasi untuk tim produksi, desain, dan operasional toko percetakan Wigata Digitalprint.
          </p>

          <div className="space-y-4 border-t border-white/15 pt-6">
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
              <div>
                <p className="text-sm font-semibold text-white">Jam Kerja 08.30 – 17.00 WIB</p>
                <p className="text-xs text-slate-300">
                  Waktu dicatat langsung dari server Asia/Jakarta, bukan jam perangkat.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
              <div>
                <p className="text-sm font-semibold text-white">Validasi QR Resmi Toko</p>
                <p className="text-xs text-slate-300">
                  Scan pertama mencatat Absen Masuk, scan kedua mencatat Absen Pulang.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
              <div>
                <p className="text-sm font-semibold text-white">Verifikasi Radius GPS Toko</p>
                <p className="text-xs text-slate-300">
                  Kehadiran diverifikasi melalui koordinat lokasi toko di sisi server.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-4 text-xs text-slate-300">
          <span className="font-mono tabular-nums">
            {serverTime ? `${serverTime.dateKey} · ${serverTime.timeWib} WIB` : 'Zona Waktu Asia/Jakarta (WIB)'}
          </span>
          <span>Akses Terenkripsi</span>
        </div>
      </div>

      {/* Right Login Form Panel */}
      <div className="flex items-center justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <h2 className="text-xl font-bold text-slate-900">Masuk ke Akun Anda</h2>
            <p className="mt-1 text-sm text-slate-600">
              Gunakan email dan kata sandi karyawan atau akun Google Admin terdaftar.
            </p>
          </div>

          {authError && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div className="space-y-1">
                <p className="font-medium">{authError}</p>
                {authError.includes('Firebase Console') && (
                  <p className="text-xs text-red-700">
                    Admin dapat membuka Firebase Console &rarr; Authentication &rarr; Sign-in method &rarr; aktifkan penyedia Email/Password, atau masuk sementara dengan Google Admin di bawah.
                  </p>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700">
                Email
              </label>
              <div className="relative mt-1.5">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@wigatadigitalprint.com"
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/15"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
                Kata Sandi
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#132E54] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Memproses...' : 'Masuk dengan Email'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-xs font-medium text-slate-400">atau</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleLogin}
            className="flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <ShieldCheck className="h-4 w-4 text-red-600" />
            <span>Masuk dengan Google (Admin)</span>
          </button>

          <p className="mt-6 text-center text-xs text-slate-500">
            Belum memiliki akun karyawan? Hubungi Admin Wigata Digitalprint untuk pembuatan akun resmi.
          </p>
        </div>
      </div>
    </div>
  );
};
