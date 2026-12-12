import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Crosshair, Save, Clock, MapPin, Search } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getBestEffortPosition } from '../../lib/geolocation';
import { generateStoreQrToken, parseFriendlyError, sha256Hex } from '../../lib/utils';
import type { StoreSettings } from '../../types';

interface StoreSettingsViewProps {
  adminUid: string;
  storeSettings: StoreSettings | null;
  onSaved: () => void;
}

interface SearchAddressItem {
  address: string;
  latitude: number;
  longitude: number;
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

  const [addressQuery, setAddressQuery] = useState('');
  const [searchingAddress, setSearchingAddress] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchAddressItem[]>([]);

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

  const handleUseCurrentGps = async () => {
    setLocating(true);
    setMessage(null);
    try {
      const fix = await getBestEffortPosition();
      setLatitude(fix.lat.toFixed(6));
      setLongitude(fix.lng.toFixed(6));

      // Auto-fill street address via server reverse geocoding
      let resolvedAddress = '';
      try {
        const res = await fetch(
          `/api/geocode/reverse?lat=${encodeURIComponent(fix.lat)}&lng=${encodeURIComponent(fix.lng)}`
        );
        if (res.ok) {
          const text = await res.text();
          const data = text ? (JSON.parse(text) as { address?: string }) : {};
          if (data.address) {
            resolvedAddress = data.address;
            setAddress(data.address);
          }
        }
      } catch {
        // Keep manual address editable if reverse lookup fails
      }

      setMessage({
        type: 'ok',
        text: resolvedAddress
          ? `Lokasi & alamat GPS berhasil diambil (${fix.source === 'gps' ? 'GPS' : 'Wi-Fi/Jaringan'}, akurasi ±${fix.accuracy}m). Klik Simpan Pengaturan.`
          : `Koordinat GPS berhasil diambil (akurasi ±${fix.accuracy}m). Lengkapi alamat jika perlu, lalu klik Simpan Pengaturan.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mendapatkan lokasi GPS perangkat.',
      });
    } finally {
      setLocating(false);
    }
  };

  const handleSearchAddress = async () => {
    const q = addressQuery.trim();
    if (q.length < 3) {
      setMessage({ type: 'err', text: 'Ketik minimal 3 huruf nama jalan, kelurahan, atau kota.' });
      return;
    }
    setSearchingAddress(true);
    setMessage(null);
    setSearchResults([]);
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(q)}`);
      const rawText = await res.text();
      let data: { results?: SearchAddressItem[]; error?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as { results?: SearchAddressItem[]; error?: string }) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Gagal mencari alamat.' });
        return;
      }
      const list = data.results ?? [];
      setSearchResults(list);
      if (list.length === 0) {
        setMessage({ type: 'err', text: 'Alamat tidak ditemukan. Coba kata kunci jalan/kota yang lebih umum.' });
      }
    } catch {
      setMessage({ type: 'err', text: 'Gagal menghubungi layanan pencarian alamat.' });
    } finally {
      setSearchingAddress(false);
    }
  };

  const handleSelectAddress = (item: SearchAddressItem) => {
    setAddress(item.address);
    setLatitude(item.latitude.toFixed(6));
    setLongitude(item.longitude.toFixed(6));
    setSearchResults([]);
    setMessage({
      type: 'ok',
      text: 'Alamat dan koordinat dipilih. Periksa kembali lalu klik Simpan Pengaturan.',
    });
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
      setMessage({ type: 'ok', text: 'Pengaturan toko, alamat GPS, dan jam kerja berhasil disimpan.' });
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
        <h2 className="text-lg font-bold text-slate-900">Pengaturan Toko, Alamat GPS & Jam Kerja</h2>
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-[#0B1F3A]">
              <MapPin className="h-5 w-5 text-red-600" />
              <h3 className="text-base font-bold">Lokasi Toko & Radius GPS</h3>
            </div>
            <button
              type="button"
              disabled={locating}
              onClick={handleUseCurrentGps}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143056] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Crosshair className="h-4 w-4" />
              <span>{locating ? 'Mengambil GPS...' : 'Ambil Lokasi & Alamat GPS'}</span>
            </button>
          </div>

          {/* Address Search Helper */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="block text-xs font-semibold text-slate-700">
              Cari Alamat Toko Otomatis (opsional jika tidak sedang di lokasi toko)
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                type="text"
                value={addressQuery}
                onChange={(e) => setAddressQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSearchAddress();
                  }
                }}
                placeholder="Ketik nama jalan / kecamatan / kota..."
                className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
              <button
                type="button"
                disabled={searchingAddress}
                onClick={handleSearchAddress}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Search className="h-3.5 w-3.5" />
                <span>{searchingAddress ? 'Mencari...' : 'Cari'}</span>
              </button>
            </div>
            {searchResults.length > 0 && (
              <div className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                {searchResults.map((item, idx) => (
                  <button
                    key={`${item.latitude}-${item.longitude}-${idx}`}
                    type="button"
                    onClick={() => handleSelectAddress(item)}
                    className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <p className="font-medium text-slate-900">{item.address}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {item.latitude.toFixed(6)}, {item.longitude.toFixed(6)}
                    </p>
                  </button>
                ))}
              </div>
            )}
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
