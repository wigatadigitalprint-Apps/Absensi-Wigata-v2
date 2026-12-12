import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Crosshair, Save, Clock, MapPin } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { generateStoreQrToken, parseFriendlyError, sha256Hex } from '../../lib/utils';
import type { StoreSettings } from '../../types';

interface StoreSettingsViewProps {
  adminUid: string;
  storeSettings: StoreSettings | null;
  onSaved: () => void;
}

export const StoreSettingsView: React.FC<StoreSettingsViewProps> = ({
  adminUid,
  storeSettings,
  onSaved,
}) => {
  const [storeName, setStoreName] = useState(storeSettings?.storeName ?? 'Wigata Digitalprint');
  const [address, setAddress] = useState(storeSettings?.address ?? '');
  const [latitude, setLatitude] = useState(String(storeSettings?.latitude ?? -6.2));
  const [longitude, setLongitude] = useState(String(storeSettings?.longitude ?? 106.816666));
  const [radiusMeters, setRadiusMeters] = useState(String(storeSettings?.radiusMeters ?? 100));
  const [workStartTime, setWorkStartTime] = useState(storeSettings?.workStartTime ?? '08:30');
  const [workEndTime, setWorkEndTime] = useState(storeSettings?.workEndTime ?? '17:00');

  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (storeSettings) {
      setStoreName(storeSettings.storeName);
      setAddress(storeSettings.address);
      setLatitude(String(storeSettings.latitude));
      setLongitude(String(storeSettings.longitude));
      setRadiusMeters(String(storeSettings.radiusMeters));
      setWorkStartTime(storeSettings.workStartTime);
      setWorkEndTime(storeSettings.workEndTime);
    }
  }, [storeSettings]);

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      setMessage({ type: 'err', text: 'Perangkat tidak mendukung fitur GPS.' });
      return;
    }
    setLocating(true);
    setMessage(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(6));
        setLongitude(pos.coords.longitude.toFixed(6));
        setLocating(false);
        setMessage({
          type: 'ok',
          text: `Koordinat GPS berhasil diambil (akurasi ±${Math.round(pos.coords.accuracy)} meter). Klik Simpan Pengaturan.`,
        });
      },
      (err) => {
        setLocating(false);
        setMessage({
          type: 'err',
          text: `Gagal mendapatkan lokasi GPS: ${err.message}. Pastikan izin lokasi diaktifkan.`,
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const lat = Number(latitude);
    const lng = Number(longitude);
    const radius = Number(radiusMeters);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setMessage({ type: 'err', text: 'Latitude harus berupa angka antara -90 hingga 90.' });
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setMessage({ type: 'err', text: 'Longitude harus berupa angka antara -180 hingga 180.' });
      return;
    }
    if (!Number.isFinite(radius) || radius < 10 || radius > 10000) {
      setMessage({ type: 'err', text: 'Radius absensi harus antara 10 hingga 10.000 meter.' });
      return;
    }

    setSaving(true);
    try {
      if (storeSettings) {
        await updateDoc(doc(db, 'storeSettings', 'main'), {
          storeName: storeName.trim().slice(0, 100),
          address: address.trim().slice(0, 250),
          latitude: lat,
          longitude: lng,
          radiusMeters: radius,
          workStartTime,
          workEndTime,
          timezone: 'Asia/Jakarta',
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
      } else {
        const token = generateStoreQrToken();
        const hash = await sha256Hex(token);
        await setDoc(doc(db, 'storeSettings', 'main'), {
          storeName: storeName.trim().slice(0, 100),
          address: address.trim().slice(0, 250),
          latitude: lat,
          longitude: lng,
          radiusMeters: radius,
          workStartTime,
          workEndTime,
          timezone: 'Asia/Jakarta',
          activeQrHash: hash,
          qrEnabled: true,
          qrVersion: 1,
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
        await setDoc(doc(db, 'storeSettings', 'qrSecret'), {
          activeQrToken: token,
          qrEnabled: true,
          qrLabel: 'QR Resmi Toko Wigata Digitalprint',
          qrVersion: 1,
          updatedAt: serverTimestamp(),
          updatedBy: adminUid,
        });
      }
      setMessage({ type: 'ok', text: 'Pengaturan toko, GPS, dan jam kerja berhasil disimpan.' });
      onSaved();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, 'storeSettings/main');
      } catch (wrapped) {
        setMessage({ type: 'err', text: parseFriendlyError(wrapped) });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">Pengaturan Toko, GPS & Jam Kerja</h2>
        <p className="text-xs text-slate-500">
          Seluruh validasi absensi server menggunakan koordinat, radius, dan jam kerja WIB dari konfigurasi ini.
        </p>
      </div>

      {message && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {message.text}
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Store & GPS Card */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-[#0B1F3A]">
              <MapPin className="h-5 w-5 text-red-600" />
              <h3 className="text-base font-bold">Lokasi Toko & Radius GPS</h3>
            </div>
            <button
              type="button"
              disabled={locating}
              onClick={handleUseCurrentGps}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#143056] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Crosshair className="h-4 w-4" />
              <span>{locating ? 'Mengambil GPS...' : 'Gunakan GPS Saya'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">Nama Toko</label>
              <input
                type="text"
                required
                maxLength={100}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">Alamat Toko</label>
              <input
                type="text"
                maxLength={250}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Jl. ..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Latitude</label>
              <input
                type="number"
                step="any"
                required
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Longitude</label>
              <input
                type="number"
                step="any"
                required
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">
                Radius Maksimal Absensi (meter)
              </label>
              <input
                type="number"
                min={10}
                max={10000}
                required
                value={radiusMeters}
                onChange={(e) => setRadiusMeters(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Rekomendasi toko percetakan: 50 – 150 meter dari titik kasir/printer utama.
              </p>
            </div>
          </div>
        </div>

        {/* Work Hours Card */}
        <div className="flex flex-col justify-between space-y-5 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-[#0B1F3A]">
              <Clock className="h-5 w-5 text-red-600" />
              <h3 className="text-base font-bold">Jam Kerja (Asia/Jakarta WIB)</h3>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Jam Masuk (WIB)</label>
              <input
                type="time"
                required
                value={workStartTime}
                onChange={(e) => setWorkStartTime(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Karyawan yang absen masuk setelah jam ini otomatis berstatus Terlambat.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Jam Pulang (WIB)</label>
              <input
                type="time"
                required
                value={workEndTime}
                onChange={(e) => setWorkEndTime(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
              Zona waktu dikunci pada <strong>Asia/Jakarta (WIB)</strong> di server backend untuk mencegah manipulasi jam perangkat.
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
