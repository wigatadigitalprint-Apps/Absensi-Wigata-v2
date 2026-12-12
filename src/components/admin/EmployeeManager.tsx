import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { Plus, Search, Pencil, Trash2, UserCheck, UserX, X, AlertCircle } from 'lucide-react';
import { createEmployeeAuthAccount, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { parseFriendlyError } from '../../lib/utils';
import type { UserProfile, UserRole } from '../../types';

interface EmployeeManagerProps {
  currentAdminUid: string;
  employees: UserProfile[];
  onChanged: () => void;
}

export const EmployeeManager: React.FC<EmployeeManagerProps> = ({
  currentAdminUid,
  employees,
  onChanged,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [position, setPosition] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<UserRole>('employee');
  const [isActive, setIsActive] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((u) => {
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'inactive' && u.isActive) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.employeeCode.toLowerCase().includes(q) ||
        u.position.toLowerCase().includes(q)
      );
    });
  }, [employees, search, statusFilter]);

  const openCreateModal = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingUser(null);
    setName('');
    setEmail('');
    setPassword('');
    const nextNum = employees.filter((e) => e.role === 'employee').length + 1;
    setEmployeeCode(`WGD-${String(nextNum).padStart(3, '0')}`);
    setPosition('Operator Digitalprint');
    setPhone('');
    setRole('employee');
    setIsActive(true);
    setModalMode('create');
  };

  const openEditModal = (user: UserProfile) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingUser(user);
    setName(user.name);
    setEmail(user.email);
    setPassword('');
    setEmployeeCode(user.employeeCode);
    setPosition(user.position);
    setPhone(user.phone);
    setRole(user.role);
    setIsActive(user.isActive);
    setModalMode('edit');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const cleanName = name.trim().slice(0, 100);
      const cleanEmail = email.trim().toLowerCase().slice(0, 150);
      const cleanCode = employeeCode.trim().slice(0, 30);
      const cleanPos = position.trim().slice(0, 80);
      const cleanPhone = phone.trim().slice(0, 30);

      if (cleanName.length < 2) {
        throw new Error('Nama minimal 2 karakter.');
      }

      if (modalMode === 'create') {
        if (!cleanEmail || password.length < 6) {
          throw new Error('Email valid dan kata sandi minimal 6 karakter wajib diisi.');
        }
        const newUid = await createEmployeeAuthAccount(cleanEmail, password);
        try {
          await setDoc(doc(db, 'users', newUid), {
            uid: newUid,
            name: cleanName,
            email: cleanEmail,
            role,
            position: cleanPos || 'Karyawan',
            phone: cleanPhone || '-',
            employeeCode: cleanCode || 'WGD-001',
            isActive,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${newUid}`);
        }
        setSuccessMsg(`Akun karyawan ${cleanName} (${cleanEmail}) berhasil dibuat.`);
      } else if (modalMode === 'edit' && editingUser) {
        try {
          await updateDoc(doc(db, 'users', editingUser.uid), {
            name: cleanName,
            role,
            position: cleanPos || 'Karyawan',
            phone: cleanPhone || '-',
            employeeCode: cleanCode || editingUser.employeeCode,
            isActive,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${editingUser.uid}`);
        }
        setSuccessMsg(`Data ${cleanName} berhasil diperbarui.`);
      }

      setModalMode(null);
      onChanged();
    } catch (err) {
      setErrorMsg(parseFriendlyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (user: UserProfile) => {
    if (user.uid === currentAdminUid) return;
    setErrorMsg(null);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        isActive: !user.isActive,
        updatedAt: serverTimestamp(),
      });
      onChanged();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteTarget.uid === currentAdminUid) return;
    setSubmitting(true);
    try {
      await deleteDoc(doc(db, 'users', deleteTarget.uid));
      setSuccessMsg(`Profil ${deleteTarget.name} berhasil dihapus dari daftar.`);
      setDeleteTarget(null);
      onChanged();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${deleteTarget.uid}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Manajemen Karyawan</h2>
          <p className="text-xs text-slate-500">
            Kelola akun login email/password karyawan, jabatan, kode induk, dan status aktif.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Tambah Karyawan</span>
        </button>
      </div>

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {successMsg}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, kode, atau email..."
              className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            {[
              { key: 'all', label: 'Semua' },
              { key: 'active', label: 'Aktif' },
              { key: 'inactive', label: 'Nonaktif' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setStatusFilter(item.key as typeof statusFilter)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === item.key
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {filteredEmployees.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700">Belum ada karyawan ditemukan</p>
            <p className="mt-1 text-xs text-slate-500">
              Klik "Tambah Karyawan" untuk mendaftarkan akun login karyawan baru.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-3">Nama & Email</th>
                  <th className="px-4 py-3">Kode</th>
                  <th className="px-4 py-3">Jabatan</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEmployees.map((u) => {
                  const isSelf = u.uid === currentAdminUid;
                  return (
                    <tr key={u.uid} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-slate-900">{u.name}</p>
                        <p className="text-xs text-slate-500">{u.email} · {u.phone}</p>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-700">
                        {u.employeeCode}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">{u.position}</td>
                      <td className="px-4 py-3.5 text-xs font-semibold text-[#0B1F3A]">
                        {u.role === 'admin' ? 'Admin' : 'Karyawan'}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`text-xs font-semibold ${
                            u.isActive ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {u.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]"
                            title="Edit karyawan"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          {!isSelf && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(u)}
                                className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]"
                                title={u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                              >
                                {u.isActive ? (
                                  <UserX className="h-4 w-4 text-amber-600" />
                                ) : (
                                  <UserCheck className="h-4 w-4 text-emerald-600" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(u)}
                                className="rounded-lg p-2 text-slate-600 hover:bg-red-50 hover:text-red-600"
                                title="Hapus karyawan"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {modalMode === 'create' ? 'Tambah Karyawan Baru' : 'Edit Data Karyawan'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-semibold">{errorMsg}</p>
                  {errorMsg.includes('Firebase Console') && (
                    <p className="mt-1">
                      Buka Firebase Console &rarr; Authentication &rarr; Sign-in method &rarr; Aktifkan Email/Password agar pembuatan akun karyawan berfungsi.
                    </p>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">Nama Lengkap</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: Budi Santoso"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">Kode Karyawan</label>
                  <input
                    type="text"
                    required
                    value={employeeCode}
                    onChange={(e) => setEmployeeCode(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">Jabatan</label>
                  <input
                    type="text"
                    required
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="Desainer / Operator"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">No. HP / WhatsApp</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0812xxxxxxxx"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">Peran (Role)</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                  >
                    <option value="employee">Karyawan</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>

                {modalMode === 'create' && (
                  <>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700">Email Login</label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="budi@wigatadigitalprint.com"
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Kata Sandi Awal (min. 6 karakter)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimal 6 karakter"
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
                      />
                    </div>
                  </>
                )}

                <div className="sm:col-span-2 flex items-center gap-2.5 pt-1">
                  <input
                    id="emp-active"
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0B1F3A]"
                  />
                  <label htmlFor="emp-active" className="text-sm font-medium text-slate-700">
                    Akun Aktif (dapat melakukan absensi)
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-[#0B1F3A] px-5 py-2 text-xs font-semibold text-white hover:bg-[#143056] disabled:opacity-60"
                >
                  {submitting ? 'Menyimpan...' : 'Simpan Data'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Hapus Data Karyawan?</h3>
            <p className="mt-2 text-sm text-slate-600">
              Profil <strong>{deleteTarget.name}</strong> ({deleteTarget.employeeCode}) akan dihapus dari database. Karyawan tersebut tidak akan dapat melakukan absensi lagi.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmDelete}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {submitting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
