import React, { useState } from 'react';
import { Download, ExternalLink, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'banner';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, install } = usePWAInstall();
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

  return (
    <>
      <button onClick={() => setShowGuide(true)} className={buttonClass} type="button">
        <Smartphone className="h-4 w-4 shrink-0" />
        <span>{isIOS ? 'Install di iOS' : 'Install di HP'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isIOS ? 'Pasang di Layar Utama iOS' : 'Pasang Aplikasi ke Layar Utama HP'}
              </h3>
              <button
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                type="button"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-semibold">Buka di Tab Chrome/Safari Langsung</p>
                <p className="mt-1">
                  Browser Android tidak memunculkan tombol instalasi otomatis jika halaman masih dibuka di dalam pratinjau/iframe.
                </p>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2.5 inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#143056]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Buka di Tab Browser Penuh</span>
                </a>
              </div>
            )}

            {isIOS ? (
              <ol className="mt-3 space-y-2 text-sm text-slate-600">
                <li>1. Buka halaman ini di <strong>Safari</strong> (bukan browser dalam aplikasi).</li>
                <li>2. Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah Safari.</li>
                <li>3. Pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong> lalu ketuk <strong>Tambah</strong>.</li>
              </ol>
            ) : (
              <ol className="mt-3 space-y-2 text-sm text-slate-600">
                <li>1. Pastikan membuka link aplikasi ini menggunakan <strong>Google Chrome</strong> di Android.</li>
                <li>2. Ketuk ikon <strong>titik tiga (⋮)</strong> di pojok kanan atas Chrome.</li>
                <li>3. Pilih <strong>Tambahkan ke Layar Utama</strong> &rarr; <strong>Install</strong>.</li>
                {isAndroid && (
                  <li className="text-xs text-slate-500">
                    Jika Anda sudah membuka langsung di Chrome, tunggu beberapa detik lalu muat ulang halaman agar tombol Install otomatis aktif.
                  </li>
                )}
              </ol>
            )}

            <button
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[42px] rounded-xl bg-slate-100 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-200"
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
