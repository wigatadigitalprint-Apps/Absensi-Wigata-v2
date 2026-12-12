import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { FileSpreadsheet } from 'lucide-react';
import { getMonthPrefix, getWeekStartDateKey } from '../../lib/utils';
import type { AttendanceRecord, UserProfile } from '../../types';

interface ReportsViewProps {
  todayKey: string;
  allAttendance: AttendanceRecord[];
  employees: UserProfile[];
}

type RecapMode = 'daily' | 'weekly' | 'monthly';

export const ReportsView: React.FC<ReportsViewProps> = ({
  todayKey,
  allAttendance,
  employees,
}) => {
  const [mode, setMode] = useState<RecapMode>('daily');
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [selectedMonth, setSelectedMonth] = useState(getMonthPrefix(todayKey));
  const [selectedEmployee, setSelectedEmployee] = useState<string>('all');
  const [exporting, setExporting] = useState(false);

  const periodRange = useMemo(() => {
    if (mode === 'daily') {
      return { start: selectedDate, end: selectedDate, label: `Harian (${selectedDate})` };
    }
    if (mode === 'weekly') {
      const start = getWeekStartDateKey(selectedDate);
      const [y, m, d] = start.split('-').map(Number);
      const endDate = new Date(Date.UTC(y, m - 1, d + 6, 12, 0, 0));
      const end = endDate.toISOString().slice(0, 10);
      return { start, end, label: `Mingguan (${start} s/d ${end})` };
    }
    return {
      start: `${selectedMonth}-01`,
      end: `${selectedMonth}-31`,
      label: `Bulanan (${selectedMonth})`,
    };
  }, [mode, selectedDate, selectedMonth]);

  const filteredRecords = useMemo(() => {
    return allAttendance.filter((r) => {
      if (r.dateKey < periodRange.start || r.dateKey > periodRange.end) return false;
      if (selectedEmployee !== 'all' && r.userId !== selectedEmployee) return false;
      return true;
    });
  }, [allAttendance, periodRange, selectedEmployee]);

  const employeeSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        userId: string;
        name: string;
        code: string;
        totalDays: number;
        onTimeDays: number;
        lateDays: number;
        totalLateMinutes: number;
        completedCheckOutDays: number;
      }
    >();

    for (const rec of filteredRecords) {
      const cur = map.get(rec.userId) ?? {
        userId: rec.userId,
        name: rec.userName,
        code: rec.employeeCode,
        totalDays: 0,
        onTimeDays: 0,
        lateDays: 0,
        totalLateMinutes: 0,
        completedCheckOutDays: 0,
      };
      cur.totalDays += 1;
      if (rec.status === 'hadir') cur.onTimeDays += 1;
      else cur.lateDays += 1;
      cur.totalLateMinutes += rec.lateMinutes || 0;
      if (rec.checkOutTimeWib) cur.completedCheckOutDays += 1;
      map.set(rec.userId, cur);
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [filteredRecords]);

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'ABSENSI WIGATA DIGITALPRINT';
      workbook.created = new Date();

      // Sheet 1: Detail Absensi
      const detailSheet = workbook.addWorksheet('Detail Absensi');
      detailSheet.mergeCells('A1:I1');
      detailSheet.getCell('A1').value = `LAPORAN ABSENSI WIGATA DIGITALPRINT — ${periodRange.label}`;
      detailSheet.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF0B1F3A' } };

      detailSheet.addRow([]);
      const headerRow = detailSheet.addRow([
        'Tanggal',
        'Kode Karyawan',
        'Nama Karyawan',
        'Jam Masuk (WIB)',
        'Jam Pulang (WIB)',
        'Status',
        'Terlambat (Menit)',
        'Jarak Masuk (m)',
        'Jarak Pulang (m)',
      ]);
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      });

      for (const rec of filteredRecords) {
        detailSheet.addRow([
          rec.dateKey,
          rec.employeeCode,
          rec.userName,
          rec.checkInTimeWib,
          rec.checkOutTimeWib ?? '-',
          rec.status === 'terlambat' ? 'Terlambat' : 'Tepat Waktu',
          rec.lateMinutes,
          rec.checkInDistanceMeters,
          rec.checkOutDistanceMeters ?? '-',
        ]);
      }

      detailSheet.columns.forEach((col) => {
        col.width = 18;
      });
      if (detailSheet.columns[2]) detailSheet.columns[2].width = 26;

      // Sheet 2: Rekap Per Karyawan
      const summarySheet = workbook.addWorksheet('Rekap Karyawan');
      summarySheet.mergeCells('A1:G1');
      summarySheet.getCell('A1').value = `REKAPITULASI KEHADIRAN — ${periodRange.label}`;
      summarySheet.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF0B1F3A' } };
      summarySheet.addRow([]);
      const sumHeader = summarySheet.addRow([
        'Kode',
        'Nama Karyawan',
        'Total Hadir',
        'Tepat Waktu',
        'Terlambat',
        'Total Menit Telat',
        'Lengkap Masuk & Pulang',
      ]);
      sumHeader.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      });
      for (const row of employeeSummary) {
        summarySheet.addRow([
          row.code,
          row.name,
          row.totalDays,
          row.onTimeDays,
          row.lateDays,
          row.totalLateMinutes,
          row.completedCheckOutDays,
        ]);
      }
      summarySheet.columns.forEach((col) => {
        col.width = 20;
      });
      if (summarySheet.columns[1]) summarySheet.columns[1].width = 26;

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Laporan-Absensi-Wigata-${mode}-${mode === 'monthly' ? selectedMonth : selectedDate}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 lg:flex-row lg:items-center">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Laporan & Rekapitulasi Absensi</h2>
          <p className="text-xs text-slate-500">
            Periode aktif: <span className="font-semibold text-slate-700">{periodRange.label}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            {[
              { key: 'daily', label: 'Harian' },
              { key: 'weekly', label: 'Mingguan' },
              { key: 'monthly', label: 'Bulanan' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setMode(item.key as RecapMode)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mode === item.key ? 'bg-[#0B1F3A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {mode === 'monthly' ? (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-800"
            />
          ) : (
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-800"
            />
          )}

          <select
            value={selectedEmployee}
            onChange={(e) => setSelectedEmployee(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
          >
            <option value="all">Semua Karyawan</option>
            {employees
              .filter((e) => e.role === 'employee')
              .map((emp) => (
                <option key={emp.uid} value={emp.uid}>
                  {emp.name} ({emp.employeeCode})
                </option>
              ))}
          </select>

          <button
            type="button"
            disabled={exporting || filteredRecords.length === 0}
            onClick={handleExportExcel}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-4 w-4" />
            <span>{exporting ? 'Menyiapkan...' : 'Export Excel (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {/* Summary Per Employee */}
      <div className="rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-bold text-slate-900">Ringkasan Per Karyawan</h3>
        </div>
        {employeeSummary.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            Tidak ada data absensi pada rentang periode yang dipilih.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-3">Karyawan</th>
                  <th className="px-4 py-3 text-right">Total Hadir</th>
                  <th className="px-4 py-3 text-right">Tepat Waktu</th>
                  <th className="px-4 py-3 text-right">Terlambat</th>
                  <th className="px-4 py-3 text-right">Akumulasi Telat</th>
                  <th className="px-5 py-3 text-right">Absen Pulang</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employeeSummary.map((row) => (
                  <tr key={row.userId} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{row.name}</p>
                      <p className="font-mono text-xs text-slate-500">{row.code}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {row.totalDays} hari
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-emerald-700">
                      {row.onTimeDays}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-red-600">
                      {row.lateDays}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">
                      {row.totalLateMinutes} menit
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700">
                      {row.completedCheckOutDays}/{row.totalDays}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Detailed Log Table */}
      <div className="rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-bold text-slate-900">Log Detail Harian</h3>
        </div>
        {filteredRecords.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            Belum ada catatan detail pada periode ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-3">Tanggal</th>
                  <th className="px-4 py-3">Karyawan</th>
                  <th className="px-4 py-3">Masuk</th>
                  <th className="px-4 py-3">Pulang</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Jarak</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-slate-700">{rec.dateKey}</td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-900">{rec.userName}</span>
                      <span className="ml-2 font-mono text-xs text-slate-500">{rec.employeeCode}</span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-900">
                      {rec.checkInTimeWib} WIB
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700">
                      {rec.checkOutTimeWib ? `${rec.checkOutTimeWib} WIB` : '-'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold ${
                          rec.status === 'terlambat' ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {rec.status === 'terlambat' ? `Telat ${rec.lateMinutes} mnt` : 'Tepat Waktu'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-600">
                      {rec.checkInDistanceMeters} m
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
