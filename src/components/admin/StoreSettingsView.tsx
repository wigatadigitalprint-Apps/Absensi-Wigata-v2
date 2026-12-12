import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Crosshair, Save, Clock, MapPin, Search, ExternalLink, Link2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getBestEffortPosition, parseGoogleMapsCoordinates } from '../../lib/geolocation';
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
  const [mapsLinkInput, setMapsLinkInput] = useState('');
  const [searchingAddress, setSearchingAddress] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchAddressItem[]>([]);

  const [locating, setLocating] = useState(false);
  const [liveAccuracy, setLiveAccuracy] = useState<number | null>(null);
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

  const reverseLookupAddress = async (lat: number, lng: number): Promise<string> => {
    try {
      const res = await fetch(
        `/api/geocode/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      );
      if (res.ok) {
        const text = await res.text();
        const data = text ? (JSON.parse(text) as { address?: string }) : {};
        if (data.address) {
          setAddress(data.address);
          return data.address;
        }
      }
    } catch {
      // Keep manual address editable if reverse lookup fails
    }
    return '';
  };

  const handleUseCurrentGps = async () => {
    setLocating(true);
    setLiveAccuracy(null);
    setMessage(null);
    try {
      const fix = await getBestEffortPosition({
        targetAccuracyMeters: 20,
        timeoutMs: 12000,
        onProgress: (progressFix) => {
          setLiveAccuracy(progressFix.accuracy);
          setLatitude(progressFix.lat.toFixed(6));
          setLongitude(progressFix.lng.toFixed(6));
        },
      });
      setLiveAccuracy(fix.accuracy);
      setLatitude(fix.lat.toFixed(6));
      setLongitude(fix.lng.toFixed(6));

      const resolvedAddress = await reverseLookupAddress(fix.lat, fix.lng);
      const lowAccuracyWarning =
        fix.accuracy > 80
          ? ` Perhatian: akurasi saat ini ±${fix.accuracy}m (sinyal GPS lemah di dalam ruangan). Untuk titik paling tepat, buka di dekat pintu atau tempel link Google Maps toko.`
          : '';

      setMessage({
        type: fix.accuracy > 150 ? 'err' : 'ok',
        text: resolvedAddress
          ? `Lokasi & alamat diambil (${fix.source === 'gps' ? 'GPS Satelit' : 'Jaringan'}, akurasi ±${fix.accuracy}m).${lowAccuracyWarning} Klik Simpan Pengaturan.`
          : `Koordinat diambil (akurasi ±${fix.accuracy}m).${lowAccuracyWarning} Lengkapi alamat lalu klik Simpan Pengaturan.`,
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

  const handleApplyMapsLink = async () => {
    const parsed = parseGoogleMapsCoordinates(mapsLinkInput);
    if (!parsed) {
      setMessage({
        type: 'err',
        text: 'Format koordinat/link Google Maps tidak terbaca. Tempel link Google Maps lengkap atau ketik langsung misal: -6.200000, 106.816666',
      });
      return;
    }
    setLatitude(parsed.lat.toFixed(6));
    setLongitude(parsed.lng.toFixed(6));
    setLiveAccuracy(null);
    setMapsLinkInput('');
    const resolved = await reverseLookupAddress(parsed.lat, parsed.lng);
    setMessage({
      type: 'ok',
      text: resolved
        ? `Titik koordinat & alamat berhasil diterapkan dari Google Maps (${parsed.lat.toFixed(6)}, ${parsed.lng.toFixed(6)}). Periksa peta di bawah lalu klik Simpan Pengaturan.`
        : `Koordinat berhasil diterapkan (${parsed.lat.toFixed(6)}, ${parsed.lng.toFixed(6)}). Klik Simpan Pengaturan.`,
    });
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
    setLiveAccuracy(null);
    setSearchResults([]);
    setMessage({
      type: 'ok',
      text: 'Alamat dan koordinat dipilih. Periksa titik pada peta lalu klik Simpan Pengaturan.',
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

  const parsedLat = Number(latitude);
  const parsedLng = Number(longitude);
  const hasValidPreviewCoords =
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLng) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLng >= -180 &&
    parsedLng <= 180;

  const osmDelta = 0.0022;
  const osmEmbedUrl = hasValidPreviewCoords
    ? `https://www.openstreetmap.org/export/embed.html?bbox=${(parsedLng - osmDelta).toFixed(6)}%2C${(
        parsedLat - osmDelta
      ).toFixed(6)}%2C${(parsedLng + osmDelta).toFixed(6)}%2C${(parsedLat + osmDelta).toFixed(
        6
      )}&layer=mapnik&marker=${parsedLat.toFixed(6)}%2C${parsedLng.toFixed(6)}`
    : '';
  const googleMapsUrl = hasValidPreviewCoords
    ? `https://www.google.com/maps?q=${parsedLat.toFixed(6)},${parsedLng.toFixed(6)}`
    : '#';

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">Pengaturan Toko, Alamat GPS &amp; Jam Kerja</h2>
        <p className="text-xs text-slate-500">
          Pastikan titik koordinat berada tepat di gedung toko Wigata Digitalprint agar validasi radius GPS karyawan akurat.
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
              <h3 className="text-base font-bold">Lokasi Toko &amp; Radius GPS</h3>
            </div>
            <button
              type="button"
              disabled={locating}
              onClick={handleUseCurrentGps}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143056] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Crosshair className="h-4 w-4" />
              <span>
                {locating
                  ? liveAccuracy !== null
                    ? `Mengunci GPS (±${liveAccuracy}m)...`
                    : 'Mengunci GPS Akurat...'
                  : 'Ambil GPS Akurat Sekarang'}
              </span>
            </button>
          </div>

          {/* Paste Google Maps Link / Coordinate Helper */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Tempel Link Google Maps atau Koordinat (Paling Akurat)
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  type="text"
                  value={mapsLinkInput}
                  onChange={(e) => setMapsLinkInput(e.target.value)}
                  placeholder="https://www.google.com/maps/@-6.200,106.816,19z atau -6.200, 106.816"
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleApplyMapsLink}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>Terapkan</span>
                </button>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-2.5">
              <label className="block text-xs font-semibold text-slate-700">
                Atau Cari Nama Jalan / Alamat Toko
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
                Rekomendasi toko percetakan dalam ruangan: 75 – 150 meter dari titik kasir/printer utama.
              </p>
            </div>
          </div>

          {/* Visual Pin Map Verification */}
          {hasValidPreviewCoords && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3.5 py-2 text-xs">
                <span className="font-semibold text-slate-700">
                  Pratinjau Titik Peta ({parsedLat.toFixed(5)}, {parsedLng.toFixed(5)})
                </span>
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#0B1F3A] hover:underline"
                >
                  <span>Cek di Google Maps</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
              <iframe
                title="Pratinjau Peta Toko Wigata Digitalprint"
                src={osmEmbedUrl}
                className="h-48 w-full border-0"
                loading="lazy"
              />
            </div>
          )}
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

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 space-y-1.5">
              <p>
                Zona waktu dikunci pada <strong>Asia/Jakarta (WIB)</strong> di server backend untuk mencegah manipulasi jam perangkat.
              </p>
              <p>
                Jika akurasi GPS HP di dalam toko kurang stabil, ambil koordinat di depan pintu toko lalu salin link titik dari Google Maps agar jarak karyawan terbaca tepat.
              </p>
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
