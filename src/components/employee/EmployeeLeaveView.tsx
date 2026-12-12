import React, { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp } from 'firebase/firestore';
import { Send, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatShortDate, parseFriendlyError } from '../../lib/utils';
import type { LeaveRequest, LeaveType, UserProfile } from '../../types';

interface EmployeeLeaveViewProps {
  profile: UserProfile;
  todayKey: string;
  leaveRequests: LeaveRequest[];
  onChanged: () => void;
}

export const EmployeeLeaveView: React.FC<EmployeeLeaveViewProps> = ({
  profile,
  todayKey,
  leaveRequests,
  onChanged,
}) => {
  const [type, setType] = useState<LeaveType>('izin');
  const [startDate, setStartDate] = useState(todayKey);
  const [endDate, setEndDate] = useState(todayKey);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setMessage({ type: 'err', text: 'Alasan izin minimal 5 karakter.' });
      return;
    }
    if (endDate < startDate) {
      setMessage({ type: 'err', text: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' });
      return;
    }

    setSubmitting(true);
    try {
      await addDoc(collection(db, 'leaveRequests'), {
        userId: profile.uid,
        userName: profile.name,
        employeeCode: profile.employeeCode,
        type,
        startDate,
        endDate,
        reason: cleanReason.slice(0, 500),
        status: 'pending',
        adminNote: '',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReason('');
      setMessage({ type: 'ok', text: 'Pengajuan izin berhasil dikirim dan menunggu persetujuan Admin.' });
      onChanged();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'leaveRequests');
      } catch (wrapped) {
        setMessage({ type: 'err', text: parseFriendlyError(wrapped) });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async (leaveId: string) => {
    try {
      await deleteDoc(doc(db, 'leaveRequests', leaveId));
      onChanged();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `leaveRequests/${leaveId}`);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Submission Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5"
      >
        <div>
          <h2 className="text-lg font-bold text-slate-900">Pengajuan Izin / Sakit / Cuti</h2>
          <p className="text-xs text-slate-500">
            Pengajuan akan ditinjau dan disetujui atau ditolak oleh Admin toko.
          </p>
        </div>

        {message && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              message.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {message.text}
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700">Jenis Pengajuan</label>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as LeaveType)}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
          >
            <option value="izin">Izin Keperluan</option>
            <option value="sakit">Sakit</option>
            <option value="cuti">Cuti</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Dari Tanggal</label>
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Sampai Tanggal</label>
            <input
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">Alasan</label>
          <textarea
            rows={4}
            required
            minLength={5}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Jelaskan alasan izin secara singkat dan jelas..."
            className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0B1F3A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#143056] disabled:opacity-60"
        >
          <Send className="h-4 w-4" />
          <span>{submitting ? 'Mengirim...' : 'Kirim Pengajuan'}</span>
        </button>
      </form>

      {/* Personal Leave History */}
      <div className="rounded-2xl border border-slate-200 bg-white lg:col-span-7">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-bold text-slate-900">Status Pengajuan Izin Saya</h3>
        </div>
        {leaveRequests.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700">Belum ada pengajuan izin</p>
            <p className="mt-1 text-xs text-slate-500">
              Gunakan formulir di samping untuk mengajukan izin, sakit, atau cuti.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {leaveRequests.map((item) => (
              <div key={item.id} className="flex items-start justify-between gap-4 p-5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold capitalize text-[#0B1F3A]">{item.type}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-slate-600">
                      {formatShortDate(item.startDate)}
                      {item.endDate !== item.startDate ? ` – ${formatShortDate(item.endDate)}` : ''}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span
                      className={`font-semibold ${
                        item.status === 'approved'
                          ? 'text-emerald-700'
                          : item.status === 'rejected'
                          ? 'text-red-600'
                          : 'text-amber-600'
                      }`}
                    >
                      {item.status === 'approved'
                        ? 'Disetujui'
                        : item.status === 'rejected'
                        ? 'Ditolak'
                        : 'Menunggu Review'}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700">{item.reason}</p>
                  {item.adminNote && (
                    <p className="text-xs text-slate-500">Catatan Admin: {item.adminNote}</p>
                  )}
                </div>
                {item.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => handleCancelPending(item.id)}
                    className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 shrink-0"
                    title="Batalkan pengajuan"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
