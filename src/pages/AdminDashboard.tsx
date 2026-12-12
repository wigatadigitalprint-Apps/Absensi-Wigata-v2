import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  LayoutDashboard,
  Users,
  QrCode,
  FileCheck2,
  FileSpreadsheet,
  Settings,
  LogOut,
} from 'lucide-react';
import { AdminOverview } from '../components/admin/AdminOverview';
import { EmployeeManager } from '../components/admin/EmployeeManager';
import { QrGeneratorView } from '../components/admin/QrGeneratorView';
import { LeaveApprovalView } from '../components/admin/LeaveApprovalView';
import { ReportsView } from '../components/admin/ReportsView';
import { StoreSettingsView } from '../components/admin/StoreSettingsView';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getJakartaDateKey } from '../lib/utils';
import type { AttendanceRecord, LeaveRequest, StoreSettings, UserProfile } from '../types';

type AdminTab = 'overview' | 'employees' | 'qr' | 'leaves' | 'reports' | 'settings';

export const AdminDashboard: React.FC = () => {
  const { profile, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [todayKey, setTodayKey] = useState(getJakartaDateKey());

  const [employees, setEmployees] = useState<UserProfile[]>([]);
  const [todayAttendance, setTodayAttendance] = useState<AttendanceRecord[]>([]);
  const [allAttendance, setAllAttendance] = useState<AttendanceRecord[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);

  // Sync authoritative server dateKey
  useEffect(() => {
    fetch('/api/server-time')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { dateKey?: string } | null) => {
        if (data?.dateKey) setTodayKey(data.dateKey);
      })
      .catch(() => {});
  }, []);

  const loadStoreSettings = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'storeSettings', 'main'));
      setStoreSettings(snap.exists() ? (snap.data() as StoreSettings) : null);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, 'storeSettings/main');
    }
  }, []);

  const loadEmployees = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'users'), limit(150)));
      const list = snap.docs
        .map((d) => d.data() as UserProfile)
        .sort((a, b) => a.name.localeCompare(b.name));
      setEmployees(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  }, []);

  const loadAllAttendance = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'attendance'), limit(500)));
      const list = snap.docs
        .map((d) => d.data() as AttendanceRecord)
        .sort((a, b) => {
          if (a.dateKey !== b.dateKey) return b.dateKey.localeCompare(a.dateKey);
          return b.checkInTimeWib.localeCompare(a.checkInTimeWib);
        });
      setAllAttendance(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'attendance');
    }
  }, []);

  const loadLeaveRequests = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'leaveRequests'), limit(150)));
      const list = snap.docs
        .map((d) => ({ ...(d.data() as Omit<LeaveRequest, 'id'>), id: d.id }))
        .sort((a, b) => b.startDate.localeCompare(a.startDate));
      setLeaveRequests(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'leaveRequests');
    }
  }, []);

  useEffect(() => {
    loadStoreSettings();
    loadEmployees();
    loadAllAttendance();
    loadLeaveRequests();
  }, [loadStoreSettings, loadEmployees, loadAllAttendance, loadLeaveRequests]);

  // Live listener for today's attendance so admin sees check-ins/outs immediately
  useEffect(() => {
    const q = query(
      collection(db, 'attendance'),
      where('dateKey', '==', todayKey),
      limit(150)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs
          .map((d) => d.data() as AttendanceRecord)
          .sort((a, b) => b.checkInTimeWib.localeCompare(a.checkInTimeWib));
        setTodayAttendance(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'attendance')
    );
    return unsub;
  }, [todayKey]);

  // Live listener for pending leave requests
  useEffect(() => {
    const q = query(collection(db, 'leaveRequests'), limit(150));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Omit<LeaveRequest, 'id'>), id: d.id }))
          .sort((a, b) => b.startDate.localeCompare(a.startDate));
        setLeaveRequests(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'leaveRequests')
    );
    return unsub;
  }, []);

  const pendingLeaves = useMemo(
    () => leaveRequests.filter((l) => l.status === 'pending'),
    [leaveRequests]
  );

  const navItems: { key: AdminTab; label: string; shortLabel: string; icon: React.ReactNode; badge?: number }[] = [
    { key: 'overview', label: 'Dashboard', shortLabel: 'Beranda', icon: <LayoutDashboard className="h-4 w-4" /> },
    { key: 'employees', label: 'Karyawan', shortLabel: 'Karyawan', icon: <Users className="h-4 w-4" /> },
    { key: 'qr', label: 'QR Toko', shortLabel: 'QR Toko', icon: <QrCode className="h-4 w-4" /> },
    {
      key: 'leaves',
      label: 'Pengajuan Izin',
      shortLabel: 'Izin',
      icon: <FileCheck2 className="h-4 w-4" />,
      badge: pendingLeaves.length,
    },
    { key: 'reports', label: 'Laporan & Excel', shortLabel: 'Laporan', icon: <FileSpreadsheet className="h-4 w-4" /> },
    { key: 'settings', label: 'Pengaturan Toko', shortLabel: 'Setelan', icon: <Settings className="h-4 w-4" /> },
  ];

  const handleTabChange = (tab: AdminTab) => {
    setActiveTab(tab);
    if (tab === 'reports') {
      loadAllAttendance();
    }
  };

  if (!profile) return null;

  return (
    <div className="min-h-screen bg-slate-100 pb-20 lg:flex lg:pb-0">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-64 shrink-0 flex-col justify-between bg-[#0B1F3A] text-white lg:flex">
        <div>
          <div className="flex items-center gap-3 border-b border-white/10 px-5 py-5">
            <img
              src="/icon.svg"
              alt="Wigata Digitalprint"
              className="h-9 w-9 rounded-lg border border-white/15"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold tracking-tight text-white">
                WIGATA DIGITALPRINT
              </p>
              <p className="text-[11px] text-slate-300">Panel Admin Absensi</p>
            </div>
          </div>

          <nav className="space-y-1 p-3">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleTabChange(item.key)}
                  className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-red-600 text-white'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="font-mono text-xs font-bold text-white/90">{item.badge}</span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t border-white/10 p-4">
          <PWAInstallButton variant="header" />
          <div className="rounded-xl bg-white/5 p-3">
            <p className="truncate text-xs font-bold text-white">{profile.name}</p>
            <p className="truncate text-[11px] text-slate-300">{profile.email}</p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/icon.svg"
              alt="Logo"
              className="h-8 w-8 rounded-lg lg:hidden"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                {navItems.find((i) => i.key === activeTab)?.label ?? 'Dashboard'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton variant="banner" />
            </div>
            <span className="hidden text-xs text-slate-500 sm:inline">
              {profile.name} · <strong className="text-[#0B1F3A]">Admin</strong>
            </span>
            <button
              type="button"
              onClick={logout}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 lg:hidden"
            >
              <LogOut className="h-4 w-4" />
              <span>Keluar</span>
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6 lg:p-8">
          {activeTab === 'overview' && (
            <AdminOverview
              todayKey={todayKey}
              employees={employees}
              todayAttendance={todayAttendance}
              pendingLeaves={pendingLeaves}
              storeSettings={storeSettings}
              onNavigate={(tab) => handleTabChange(tab)}
            />
          )}
          {activeTab === 'employees' && (
            <EmployeeManager
              currentAdminUid={profile.uid}
              employees={employees}
              onChanged={loadEmployees}
            />
          )}
          {activeTab === 'qr' && (
            <QrGeneratorView
              adminUid={profile.uid}
              storeSettings={storeSettings}
              onSettingsUpdated={loadStoreSettings}
            />
          )}
          {activeTab === 'leaves' && (
            <LeaveApprovalView
              adminUid={profile.uid}
              leaveRequests={leaveRequests}
              onChanged={loadLeaveRequests}
            />
          )}
          {activeTab === 'reports' && (
            <ReportsView
              todayKey={todayKey}
              allAttendance={allAttendance}
              employees={employees}
            />
          )}
          {activeTab === 'settings' && (
            <StoreSettingsView
              adminUid={profile.uid}
              storeSettings={storeSettings}
              onSaved={loadStoreSettings}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav Bar */}
      <nav className="no-print fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden">
        {navItems.map((item) => {
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleTabChange(item.key)}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-semibold transition-colors ${
                active ? 'text-red-600' : 'text-slate-500 hover:text-[#0B1F3A]'
              }`}
            >
              {item.icon}
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
