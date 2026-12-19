import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import { Home, QrCode, History, FileText, LogOut, Clock, CheckCircle2 } from 'lucide-react';
import { EmployeeHistoryView } from '../components/employee/EmployeeHistoryView';
import { EmployeeLeaveView } from '../components/employee/EmployeeLeaveView';
import { QrScannerView } from '../components/employee/QrScannerView';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { fetchAuthoritativeJakartaClock, formatJakartaClockFromDate } from '../lib/serverClock';
import { formatIndonesianDate, getJakartaDateKey } from '../lib/utils';
import type { AttendanceRecord, LeaveRequest, StoreSettings } from '../types';

type EmployeeTab = 'home' | 'scan' | 'history' | 'leave';

export const EmployeeDashboard: React.FC = () => {
  const { profile, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<EmployeeTab>('home');
  const [todayKey, setTodayKey] = useState(getJakartaDateKey());
  const [serverTimeWib, setServerTimeWib] = useState<string>('--:--:--');
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [attendanceList, setAttendanceList] = useState<AttendanceRecord[]>([]);
  const [todayDocRecord, setTodayDocRecord] = useState<AttendanceRecord | null>(null);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const serverBaseRef = useRef<{ serverEpochMs: number; perfNowMs: number } | null>(null);

  const syncServerClock = useCallback(async () => {
    try {
      const clock = await fetchAuthoritativeJakartaClock();
      serverBaseRef.current = {
        serverEpochMs: clock.epochMs,
        perfNowMs: performance.now(),
      };
      setTodayKey(clock.dateKey);
      setServerTimeWib(clock.timeWib);
    } catch {
      // Fallback gracefully if offline
    }
  }, []);

  useEffect(() => {
    syncServerClock();
    const syncTimer = setInterval(syncServerClock, 30000);
    const tickTimer = setInterval(() => {
      if (!serverBaseRef.current) return;
      const elapsed = performance.now() - serverBaseRef.current.perfNowMs;
      const liveServerDate = new Date(serverBaseRef.current.serverEpochMs + elapsed);
      const formatted = formatJakartaClockFromDate(liveServerDate);
      setTodayKey(formatted.dateKey);
      setServerTimeWib(formatted.timeWib);
    }, 1000);
    return () => {
      clearInterval(syncTimer);
      clearInterval(tickTimer);
    };
  }, [syncServerClock]);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'storeSettings', 'main'),
      (snap) => {
        setStoreSettings(snap.exists() ? (snap.data() as StoreSettings) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'storeSettings/main')
    );
    return unsub;
  }, []);

  const loadLeaveRequests = useCallback(async () => {
    if (!profile) return;
    try {
      const q = query(
        collection(db, 'leaveRequests'),
        where('userId', '==', profile.uid),
        limit(100)
      );
      const snap = await getDocs(q);
      const rows = snap.docs
        .map((d) => ({ ...(d.data() as Omit<LeaveRequest, 'id'>), id: d.id }))
        .sort((a, b) => b.startDate.localeCompare(a.startDate));
      setLeaveRequests(rows);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'leaveRequests');
    }
  }, [profile]);

  useEffect(() => {
    loadLeaveRequests();
  }, [loadLeaveRequests]);

  // Live subscription to employee's own attendance records
  useEffect(() => {
    if (!profile) return;
    const q = query(
      collection(db, 'attendance'),
      where('userId', '==', profile.uid),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs
          .map((d) => d.data() as AttendanceRecord)
          .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
        setAttendanceList(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'attendance')
    );
    return unsub;
  }, [profile]);

  // Dedicated single-doc listener for today's attendance (never dropped when history > 100 rows)
  useEffect(() => {
    if (!profile || !todayKey) {
      setTodayDocRecord(null);
      return;
    }
    const docId = `${profile.uid}_${todayKey}`;
    const unsub = onSnapshot(
      doc(db, 'attendance', docId),
      (snap) => {
        setTodayDocRecord(snap.exists() ? (snap.data() as AttendanceRecord) : null);
      },
      (err) => {
        // Ignore transient offline/unauthenticated snapshot errors during logout transitions
        console.warn('[EmployeeDashboard] today attendance listener:', err?.message || err);
      }
    );
    return unsub;
  }, [profile, todayKey]);

  const todayRecord = useMemo(
    () => todayDocRecord ?? attendanceList.find((a) => a.dateKey === todayKey) ?? null,
    [todayDocRecord, attendanceList, todayKey]
  );

  if (!profile) return null;

  const navItems: { key: EmployeeTab; label: string; icon: React.ReactNode }[] = [
    { key: 'home', label: 'Beranda', icon: <Home className="h-5 w-5" /> },
    { key: 'scan', label: 'Scan QR', icon: <QrCode className="h-5 w-5" /> },
    { key: 'history', label: 'Riwayat', icon: <History className="h-5 w-5" /> },
    { key: 'leave', label: 'Izin', icon: <FileText className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-100 pb-20 md:pb-8">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B1F3A] text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/icon.svg"
              alt="Wigata Digitalprint"
              className="h-9 w-9 rounded-lg border border-white/15 shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold tracking-tight text-white">
                WIGATA DIGITALPRINT
              </p>
              <p className="truncate text-[11px] text-slate-300">
                {profile.name} · {profile.employeeCode}
              </p>
            </div>
          </div>

          <nav className="hidden items-center gap-6 text-xs font-semibold text-slate-200 md:flex">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === item.key ? 'text-white underline decoration-red-500 decoration-2 underline-offset-8' : 'hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={logout}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        {activeTab === 'home' && (
          <>
            {/* Employee Welcome & Server Time Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <p className="text-xs font-semibold text-red-600">{profile.position}</p>
                  <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
                    Halo, {profile.name}
                  </h1>
                  <p className="mt-1 text-sm text-slate-600">{formatIndonesianDate(todayKey)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left sm:text-right">
                  <p className="text-[11px] font-semibold text-slate-500">Waktu Server (WIB)</p>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1F3A]">
                    {serverTimeWib}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Jam Kerja {storeSettings?.workStartTime ?? '08:30'} – {storeSettings?.workEndTime ?? '17:00'} WIB
                  </p>
                </div>
              </div>
            </div>

            {/* Today's Check-in & Check-out Status */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-xs font-semibold">Absen Masuk</span>
                  <Clock className="h-4 w-4 text-[#0B1F3A]" />
                </div>
                <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
                  {todayRecord ? `${todayRecord.checkInTimeWib} WIB` : 'Belum Masuk'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {todayRecord
                    ? todayRecord.status === 'terlambat'
                      ? `Terlambat ${todayRecord.lateMinutes} menit`
                      : 'Tepat waktu'
                    : `Batas masuk ${storeSettings?.workStartTime ?? '08:30'} WIB`}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-xs font-semibold">Absen Pulang</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                </div>
                <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
                  {todayRecord?.checkOutTimeWib ? `${todayRecord.checkOutTimeWib} WIB` : 'Belum Pulang'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {todayRecord?.checkOutTimeWib
                    ? 'Kehadiran hari ini lengkap'
                    : `Jam pulang ${storeSettings?.workEndTime ?? '17:00'} WIB`}
                </p>
              </div>

              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-[#0B1F3A] p-5 text-white">
                <div>
                  <p className="text-xs font-semibold text-red-400">Aksi Cepat</p>
                  <p className="mt-1 text-base font-bold">
                    {!todayRecord
                      ? 'Scan QR untuk Masuk'
                      : !todayRecord.checkOutTimeWib
                      ? 'Scan QR untuk Pulang'
                      : 'Absensi Selesai'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('scan')}
                  className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Buka Scanner QR</span>
                </button>
              </div>
            </div>

            {/* Quick Recent History */}
            <EmployeeHistoryView records={attendanceList.slice(0, 7)} />
          </>
        )}

        {activeTab === 'scan' && (
          <QrScannerView
            todayAttendance={todayRecord}
            storeSettings={storeSettings}
            onScanSuccess={syncServerClock}
          />
        )}

        {activeTab === 'history' && <EmployeeHistoryView records={attendanceList} />}

        {activeTab === 'leave' && (
          <EmployeeLeaveView
            profile={profile}
            todayKey={todayKey}
            leaveRequests={leaveRequests}
            onChanged={loadLeaveRequests}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Navigation (<= 15% viewport height) */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 border-t border-slate-200 bg-white/95 backdrop-blur-md md:hidden">
        {navItems.map((item) => {
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-semibold transition-colors ${
                active ? 'text-red-600' : 'text-slate-500 hover:text-[#0B1F3A]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
