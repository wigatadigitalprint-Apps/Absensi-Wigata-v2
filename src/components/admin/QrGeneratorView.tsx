import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { Download, Power, Printer, RefreshCw, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { generateStoreQrToken, sha256Hex } from '../../lib/utils';
import type { StoreQrSecret, StoreSettings } from '../../types';

interface QrGeneratorViewProps {
  adminUid: string;
  storeSettings: StoreSettings | null;
  onSettingsUpdated: () => void;
}

export const QrGeneratorView: React.FC<QrGeneratorViewProps> = ({
  adminUid,
  storeSettings,
  onSettingsUpdated,
}) => {
  const [qrSecret, setQrSecret] = useState<StoreQrSecret | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [qrHashMismatch, setQrHashMismatch] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadQrSecret = async () => {
    setLoading(true);
    try {
      const [snap, mainSnap] = await Promise.all([
        getDoc(doc(db, 'storeSettings', 'qrSecret')),
        getDoc(doc(db, 'storeSettings', 'main')),
      ]);
      if (snap.exists()) {
        const secretData = snap.data() as StoreQrSecret;
        setQrSecret(secretData);
        const cleanToken = secretData.activeQrToken.trim();
        const expectedHash = await sha256Hex(cleanToken);
        const storedHash = mainSnap.exists()
          ? String((mainSnap.data() as StoreSettings).activeQrHash || '').trim().toLowerCase()
          : '';
        setQrHashMismatch(!mainSnap.exists() || expectedHash.toLowerCase() !== storedHash);

        const url = await QRCode.toDataURL(cleanToken, {
          width: 640,
          margin: 4,
          color: { dark: '#000000', light: '#FFFFFF' },
          errorCorrectionLevel: 'H',
        });
        setQrDataUrl(url);
      } else {
        setQrSecret(null);
        setQrHashMismatch(false);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, 'storeSettings/qrSecret');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQrSecret();
  }, []);

  const handleGenerateOrRotate = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const newToken = generateStoreQrToken();
      const newHash = await sha256Hex(newToken);
      const nextVersion = (qrSecret?.qrVersion ?? storeSettings?.qrVersion ?? 0) + 1;

      const mainSnap = await getDoc(doc(db, 'storeSettings', 'main'));
      const batch = writeBatch(db);
      if (!mainSnap.exists()) {
        batch.set(doc(db, 'storeSettings', 'main'), {
          storeName: 'Wigata Digitalprint',
          address: 'Jl. Percetakan Digitalprint No. 1',
          latitude: -6.2,
          longitude: 106.816666,
          radiusMeters: 100,
          workStartTime: '08:30',
          workEndTime: '17:00',
          timezone: 'Asia/Jakarta',
          activeQrHash: newHash,
          qrEnabled: true,
          qrVersion: nextVersion,
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
      } else {
        batch.update(doc(db, 'storeSettings', 'main'), {
          activeQrHash: newHash,
          qrEnabled: true,
          qrVersion: nextVersion,
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
      }
      batch.set(doc(db, 'storeSettings', 'qrSecret'), {
        activeQrToken: newToken,
        qrEnabled: true,
        qrLabel: 'QR Resmi Toko Wigata Digitalprint',
        qrVersion: nextVersion,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
      await batch.commit();

      setConfirmRotate(false);
      setStatusMsg(`QR Code toko versi #${nextVersion} berhasil dibuat dan disimpan aman di Firestore.`);
      await loadQrSecret();
      onSettingsUpdated();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'storeSettings/qrSecret');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncQrHash = async () => {
    if (!qrSecret) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const syncedHash = await sha256Hex(qrSecret.activeQrToken.trim());
      const mainSnap = await getDoc(doc(db, 'storeSettings', 'main'));
      if (!mainSnap.exists()) {
        await setDoc(doc(db, 'storeSettings', 'main'), {
          storeName: 'Wigata Digitalprint',
          address: 'Jl. Percetakan Digitalprint No. 1',
          latitude: -6.2,
          longitude: 106.816666,
          radiusMeters: 100,
          workStartTime: '08:30',
          workEndTime: '17:00',
          timezone: 'Asia/Jakarta',
          activeQrHash: syncedHash,
          qrEnabled: qrSecret.qrEnabled,
          qrVersion: qrSecret.qrVersion,
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
      } else {
        const batch = writeBatch(db);
        batch.update(doc(db, 'storeSettings', 'main'), {
          activeQrHash: syncedHash,
          qrEnabled: qrSecret.qrEnabled,
          qrVersion: qrSecret.qrVersion,
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
        await batch.commit();
      }
      setQrHashMismatch(false);
      setStatusMsg('Hash validasi QR berhasil disinkronkan dengan poster QR aktif tanpa mengganti kode QR.');
      onSettingsUpdated();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'storeSettings/main');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async () => {
    if (!qrSecret) return;
    setSaving(true);
    setStatusMsg(null);
    const nextEnabled = !qrSecret.qrEnabled;
    try {
      const mainSnap = await getDoc(doc(db, 'storeSettings', 'main'));
      if (!mainSnap.exists()) {
        setQrHashMismatch(true);
        setStatusMsg('Pengaturan toko belum tersinkron. Klik "Sinkronkan Hash QR" terlebih dahulu.');
        return;
      }
      const batch = writeBatch(db);
      batch.update(doc(db, 'storeSettings', 'main'), {
        qrEnabled: nextEnabled,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
      batch.update(doc(db, 'storeSettings', 'qrSecret'), {
        qrEnabled: nextEnabled,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
      await batch.commit();
      setStatusMsg(nextEnabled ? 'QR Code toko telah diaktifkan kembali.' : 'QR Code toko dinonaktifkan sementara.');
      await loadQrSecret();
      onSettingsUpdated();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'storeSettings/qrSecret');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPng = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `QR-Absensi-Wigata-Digitalprint-v${qrSecret?.qrVersion ?? 1}.png`;
    link.click();
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-slate-900">QR Code Resmi Toko Wigata Digitalprint</h2>
          <p className="text-xs text-slate-500">
            Cetak poster QR untuk ditempel di meja kasir/produksi. Hanya berlaku untuk toko ini.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {qrSecret && (
            <button
              type="button"
              disabled={saving}
              onClick={handleToggleEnabled}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                qrSecret.qrEnabled
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <Power className="h-4 w-4" />
              <span>{qrSecret.qrEnabled ? 'Nonaktifkan QR' : 'Aktifkan QR'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => (qrSecret ? setConfirmRotate(true) : handleGenerateOrRotate())}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{qrSecret ? 'Ganti QR Baru' : 'Buat QR Toko'}</span>
          </button>
        </div>
      </div>

      {qrHashMismatch && qrSecret && (
        <div className="no-print flex flex-col justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center">
          <p className="font-semibold">
            Peringatan: Hash validasi di pengaturan toko tidak cocok dengan poster QR aktif ini, sehingga karyawan akan ditolak saat scan.
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={handleSyncQrHash}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143056] whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sinkronkan Hash QR</span>
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {statusMsg}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          Memuat QR Code toko...
        </div>
      ) : !qrSecret ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-base font-bold text-slate-900">QR Code Toko Belum Dibuat</p>
          <p className="mt-1 text-sm text-slate-600">
            Klik tombol "Buat QR Toko" untuk menghasilkan QR Code tetap khusus Wigata Digitalprint.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Printable Poster Card */}
          <div className="lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
              <div className="mx-auto max-w-md border-2 border-[#0B1F3A] p-6">
                <div className="flex items-center justify-center gap-3">
                  <img
                    src="/icon.svg"
                    alt="Wigata Digitalprint"
                    className="h-10 w-10 rounded-lg"
                    referrerPolicy="no-referrer"
                  />
                  <div className="text-left">
                    <p className="text-base font-extrabold tracking-tight text-[#0B1F3A]">
                      {storeSettings?.storeName ?? 'WIGATA DIGITALPRINT'}
                    </p>
                    <p className="text-xs font-semibold text-red-600">ABSENSI RESMI KARYAWAN</p>
                  </div>
                </div>

                <div className="my-5 border-y border-slate-200 py-5">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="QR Code Absensi Wigata Digitalprint"
                      className={`mx-auto h-64 w-64 ${!qrSecret.qrEnabled ? 'opacity-30 grayscale' : ''}`}
                    />
                  )}
                  {!qrSecret.qrEnabled && (
                    <p className="mt-2 text-xs font-bold text-red-600">
                      QR CODE SEDANG DINONAKTIFKAN OLEH ADMIN
                    </p>
                  )}
                </div>

                <div className="space-y-1 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900">
                    Jam Kerja: {storeSettings?.workStartTime ?? '08:30'} – {storeSettings?.workEndTime ?? '17:00'} WIB
                  </p>
                  <p>Scan 1 untuk Absen Masuk · Scan 2 untuk Absen Pulang</p>
                  <p className="font-mono text-[11px] text-slate-400">
                    Versi QR #{qrSecret.qrVersion} · {storeSettings?.address}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Info & Print Controls */}
          <div className="no-print space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-center gap-2.5 text-[#0B1F3A]">
                <ShieldCheck className="h-5 w-5 text-red-600" />
                <h3 className="text-base font-bold">Keamanan & Status QR</h3>
              </div>

              <dl className="space-y-3 text-sm">
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">Status QR</dt>
                  <dd className={`font-semibold ${qrSecret.qrEnabled ? 'text-emerald-700' : 'text-red-600'}`}>
                    {qrSecret.qrEnabled ? 'Aktif Digunakan' : 'Nonaktif'}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">Versi QR</dt>
                  <dd className="font-mono font-semibold text-slate-900">#{qrSecret.qrVersion}</dd>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">ID Token Toko</dt>
                  <dd className="font-mono text-xs font-semibold text-slate-700">
                    {qrSecret.activeQrToken.slice(0, 14)}••••
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Radius Validasi</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {storeSettings?.radiusMeters ?? 100} meter
                  </dd>
                </div>
              </dl>

              <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0B1F3A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#143056]"
                >
                  <Printer className="h-4 w-4" />
                  <span>Cetak Poster QR</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-4 w-4" />
                  <span>Unduh PNG</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rotate Confirmation Modal */}
      {confirmRotate && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Ganti QR Code Toko?</h3>
            <p className="mt-2 text-sm text-slate-600">
              QR Code lama yang sudah dicetak tidak akan berlaku lagi. Pastikan Anda mencetak ulang QR Code baru untuk ditempel di toko.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmRotate(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleGenerateOrRotate}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {saving ? 'Memproses...' : 'Ya, Ganti QR Baru'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
