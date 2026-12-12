import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'banner';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const buttonClass =
    variant === 'banner'
      ? 'inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 transition-colors whitespace-nowrap shrink-0 min-h-[44px]'
      : 'inline-flex items-center justify-center gap-2 rounded-lg border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors whitespace-nowrap shrink-0 min-h-[40px]';

  if (isInstallable) {
    return (
      <button onClick={install} className={buttonClass} type="button">
        <Download className="h-4 w-4 shrink-0" />
        <span>Install Aplikasi</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button onClick={() => setShowGuide(true)} className={buttonClass} type="button">
          <Smartphone className="h-4 w-4 shrink-0" />
          <span>Install di iOS</span>
        </button>
        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">Pasang di Layar Utama iOS</h3>
                <button
                  onClick={() => setShowGuide(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                  type="button"
                  aria-label="Tutup"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-slate-600">
                <li>1. Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah Safari.</li>
                <li>2. Gulir ke bawah dan pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.</li>
                <li>3. Ketuk <strong>Tambah</strong> untuk membuka aplikasi layar penuh.</li>
              </ol>
              <button
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full rounded-lg bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#143056]"
                type="button"
              >
                Mengerti
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  // Fallback guide button for Android/Desktop browsers when beforeinstallprompt hasn't fired yet
  return (
    <>
      <button onClick={() => setShowGuide(true)} className={buttonClass} type="button">
        <Smartphone className="h-4 w-4 shrink-0" />
        <span>Pasang di HP</span>
      </button>
      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Pasang Aplikasi ke Layar Utama</h3>
              <button
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                type="button"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Untuk memasang <strong>ABSENSI WIGATA DIGITALPRINT</strong> ke layar utama Android atau Desktop:
            </p>
            <ol className="mt-2 space-y-2 text-sm text-slate-600">
              <li>1. Buka menu browser (ikon titik tiga di pojok kanan atas Chrome).</li>
              <li>2. Pilih <strong>Tambahkan ke Layar Utama</strong> atau <strong>Install Aplikasi</strong>.</li>
              <li>3. Konfirmasi untuk akses cepat satu ketukan seperti aplikasi native.</li>
            </ol>
            <button
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#143056]"
              type="button"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </>
  );
};
