import React from 'react';
import { LogOut, ShieldAlert } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminDashboard } from './pages/AdminDashboard';
import { EmployeeDashboard } from './pages/EmployeeDashboard';
import { LoginPage } from './pages/LoginPage';

const AppRouter: React.FC = () => {
  const { authReady, firebaseUser, profile, loadingProfile, unregisteredUser, logout } = useAuth();

  if (!authReady || (firebaseUser && loadingProfile)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#0B1F3A] text-white">
        <img
          src="/icon.svg"
          alt="Wigata Digitalprint"
          className="h-14 w-14 rounded-2xl border border-white/15"
          referrerPolicy="no-referrer"
        />
        <p className="text-sm font-semibold tracking-wide">Memuat ABSENSI WIGATA DIGITALPRINT...</p>
      </div>
    );
  }

  if (!firebaseUser) {
    return <LoginPage />;
  }

  if (unregisteredUser || !profile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">Akun Belum Terdaftar</h1>
          <p className="mt-2 text-sm text-slate-600">
            Akun <strong>{firebaseUser.email}</strong> belum terdaftar di database karyawan Wigata Digitalprint. Hubungi Admin untuk mendaftarkan akun Anda.
          </p>
          <button
            type="button"
            onClick={logout}
            className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#143056]"
          >
            <LogOut className="h-4 w-4" />
            <span>Kembali ke Halaman Login</span>
          </button>
        </div>
      </div>
    );
  }

  if (!profile.isActive) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">Akun Dinonaktifkan</h1>
          <p className="mt-2 text-sm text-slate-600">
            Status akun Anda ({profile.employeeCode}) saat ini dinonaktifkan oleh Admin Wigata Digitalprint.
          </p>
          <button
            type="button"
            onClick={logout}
            className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#143056]"
          >
            <LogOut className="h-4 w-4" />
            <span>Keluar</span>
          </button>
        </div>
      </div>
    );
  }

  if (profile.role === 'admin') {
    return <AdminDashboard />;
  }

  return <EmployeeDashboard />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRouter />
        <OfflineIndicator />
      </AuthProvider>
    </ErrorBoundary>
  );
}
