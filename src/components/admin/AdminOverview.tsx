import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, AlertTriangle, Users, FileClock, QrCode, MapPin } from 'lucide-react';
import { isDefaultStoreCoords } from '../../lib/geolocation';
import { formatIndonesianDate } from '../../lib/utils';
import type { AttendanceRecord, LeaveRequest, StoreSettings, UserProfile } from '../../types';

interface AdminOverviewProps {
  todayKey: string;
  employees: UserProfile[];
  todayAttendance: AttendanceRecord[];
  pendingLeaves: LeaveRequest[];
  storeSettings: StoreSettings | null;
  onNavigate: (tab: 'employees' | 'qr' | 'leaves' | 'reports' | 'settings') => void;
}

export const AdminOverview: React.FC<AdminOverviewProps> = ({
  todayKey,
  employees,
  todayAttendance,
  pendingLeaves,
  storeSettings,
  onNavigate,
}) => {
  const [filter, setFilter] = useState<'all' | 'hadir' | 'terlambat' | 'not_checked_out'>('all');

  const activeEmployees = useMemo(
    () => employees.filter((u) => u.role === 'employee' && u.isActive),
    [employees]
  );

  const stats = useMemo(() => {
    const onTimeCount = todayAttendance.filter((a) => a.status === 'hadir').length;
    const lateCount = todayAttendance.filter((a) => a.status === 'terlambat').length;
    const checkedOutCount = todayAttendance.filter((a) => Boolean(a.checkOutTimeWib)).length;
    const checkedInIds = new Set(todayAttendance.map((a) => a.userId));
    const notCheckedInCount = activeEmployees.filter((emp) => !checkedInIds.has(emp.uid)).length;
    return {
      totalActiveEmployees: activeEmployees.length,
      presentTotal: todayAttendance.length,
      onTimeCount,
      lateCount,
      checkedOutCount,
      notCheckedInCount,
    };
  }, [activeEmployees, todayAttendance]);

  const filteredRows = useMemo(() => {
    if (filter === 'hadir') return todayAttendance.filter((r) => r.status === 'hadir');
    if (filter === 'terlambat') return todayAttendance.filter((r) => r.status === 'terlambat');
    if (filter === 'not_checked_out') return todayAttendance.filter((r) => !r.checkOutTimeWib);
    return todayAttendance;
  }, [todayAttendance, filter]);

  return (
    <div className="space-y-6">
      {storeSettings && isDefaultStoreCoords(storeSettings.latitude, storeSettings.longitude) && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">Lokasi GPS toko belum diatur (masih titik default Jakarta)</p>
              <p className="mt-0.5 text-amber-900">
                Segera perbarui koordinat asli Wigata Digitalprint agar karyawan dapat melakukan absensi QR tanpa kendala di luar lokasi.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex min-h-[38px] items-center justify-center rounded-xl bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143056] whitespace-nowrap shrink-0"
          >
            Atur Lokasi Toko
          </button>
        </div>
      )}

      {/* Top Hero Strip */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-semibold text-red-600">Ringkasan Operasional Hari Ini</p>
          <h2 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">
            {formatIndonesianDate(todayKey)}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Jam Kerja {storeSettings?.workStartTime ?? '08:30'} – {storeSettings?.workEndTime ?? '17:00'} WIB</span>
            <span aria-hidden="true">·</span>
            <span>Radius {storeSettings?.radiusMeters ?? 100} m</span>
            <span aria-hidden="true">·</span>
            <span className={storeSettings?.qrEnabled ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>
              QR Toko {storeSettings?.qrEnabled ? 'Aktif' : 'Nonaktif'}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('qr')}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#143056] whitespace-nowrap shrink-0"
          >
            <QrCode className="h-4 w-4" />
            <span>QR Code Toko</span>
          </button>
          {pendingLeaves.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('leaves')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
            >
              <FileClock className="h-4 w-4" />
              <span>{pendingLeaves.length} Izin Menunggu</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Karyawan Aktif</span>
            <Users className="h-4 w-4 text-[#0B1F3A]" />
          </div>
          <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-slate-900">
            {stats.totalActiveEmployees}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            <span className="tabular-nums font-medium text-slate-700">{stats.notCheckedInCount}</span> belum absen masuk
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Hadir Tepat Waktu</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-emerald-700">
            {stats.onTimeCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Masuk &le; {storeSettings?.workStartTime ?? '08:30'} WIB
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Terlambat</span>
            <AlertTriangle className="h-4 w-4 text-red-600" />
          </div>
          <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-red-600">
            {stats.lateCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Melewati jam masuk {storeSettings?.workStartTime ?? '08:30'} WIB
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Sudah Absen Pulang</span>
            <Clock className="h-4 w-4 text-[#0B1F3A]" />
          </div>
          <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-slate-900">
            {stats.checkedOutCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Dari <span className="tabular-nums font-medium text-slate-700">{stats.presentTotal}</span> yang sudah masuk
          </p>
        </div>
      </div>

      {/* Live Daily Attendance Table */}
      <div className="rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="text-base font-bold text-slate-900">Daftar Kehadiran Hari Ini</h3>
            <p className="text-xs text-slate-500">Tercatat otomatis berdasarkan waktu server Asia/Jakarta</p>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {[
              { key: 'all', label: 'Semua' },
              { key: 'hadir', label: 'Tepat Waktu' },
              { key: 'terlambat', label: 'Terlambat' },
              { key: 'not_checked_out', label: 'Belum Pulang' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key as typeof filter)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  filter === item.key
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700">Belum ada data absensi pada filter ini</p>
            <p className="mt-1 text-xs text-slate-500">
              Data akan muncul secara real-time saat karyawan melakukan scan QR toko.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-3">Karyawan</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Jam Masuk</th>
                  <th className="px-4 py-3">Jam Pulang</th>
                  <th className="px-4 py-3 text-right">Jarak GPS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{row.userName}</p>
                      <p className="font-mono text-xs text-slate-500">{row.employeeCode}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      {row.status === 'terlambat' ? (
                        <span className="text-xs font-semibold text-red-600">
                          Terlambat ({row.lateMinutes} mnt)
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-emerald-700">Tepat Waktu</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs font-semibold tabular-nums text-slate-900">
                      {row.checkInTimeWib} WIB
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-slate-700">
                      {row.checkOutTimeWib ? `${row.checkOutTimeWib} WIB` : 'Belum pulang'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600">
                      {row.checkInDistanceMeters} m
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
