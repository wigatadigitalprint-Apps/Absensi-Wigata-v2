import React, { useMemo, useState } from 'react';
import { formatShortDate } from '../../lib/utils';
import type { AttendanceRecord } from '../../types';

interface EmployeeHistoryViewProps {
  records: AttendanceRecord[];
}

export const EmployeeHistoryView: React.FC<EmployeeHistoryViewProps> = ({ records }) => {
  const [filter, setFilter] = useState<'all' | 'hadir' | 'terlambat'>('all');

  const filtered = useMemo(() => {
    if (filter === 'all') return records;
    return records.filter((r) => r.status === filter);
  }, [records, filter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Riwayat Absensi Pribadi</h2>
          <p className="text-xs text-slate-500">
            Catatan kehadiran resmi yang terverifikasi oleh server Wigata Digitalprint.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          {[
            { key: 'all', label: 'Semua' },
            { key: 'hadir', label: 'Tepat Waktu' },
            { key: 'terlambat', label: 'Terlambat' },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key as typeof filter)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                filter === item.key ? 'bg-[#0B1F3A] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700">Belum ada riwayat absensi</p>
            <p className="mt-1 text-xs text-slate-500">
              Gunakan menu Scan QR untuk mencatat kehadiran harian Anda.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">{formatShortDate(rec.dateKey)}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span
                      className={`font-semibold ${
                        rec.status === 'terlambat' ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {rec.status === 'terlambat' ? `Terlambat ${rec.lateMinutes} mnt` : 'Tepat Waktu'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">Jarak {rec.checkInDistanceMeters}m</span>
                  </div>
                </div>
                <div className="flex items-center gap-6 font-mono text-xs tabular-nums">
                  <div>
                    <span className="block text-[11px] text-slate-400">Masuk</span>
                    <span className="font-semibold text-slate-900">{rec.checkInTimeWib} WIB</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Pulang</span>
                    <span className="font-semibold text-slate-900">
                      {rec.checkOutTimeWib ? `${rec.checkOutTimeWib} WIB` : '-'}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
