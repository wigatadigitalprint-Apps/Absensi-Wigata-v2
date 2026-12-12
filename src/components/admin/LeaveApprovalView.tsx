import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Check, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatShortDate } from '../../lib/utils';
import type { LeaveRequest } from '../../types';

interface LeaveApprovalViewProps {
  adminUid: string;
  leaveRequests: LeaveRequest[];
  onChanged: () => void;
}

export const LeaveApprovalView: React.FC<LeaveApprovalViewProps> = ({
  adminUid,
  leaveRequests,
  onChanged,
}) => {
  const [filter, setFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [actionTarget, setActionTarget] = useState<{
    item: LeaveRequest;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [adminNote, setAdminNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(() => {
    if (filter === 'all') return leaveRequests;
    return leaveRequests.filter((r) => r.status === filter);
  }, [leaveRequests, filter]);

  const handleSubmitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget) return;
    setSubmitting(true);
    try {
      await updateDoc(doc(db, 'leaveRequests', actionTarget.item.id), {
        status: actionTarget.decision,
        adminNote: adminNote.trim().slice(0, 300),
        reviewedBy: adminUid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setActionTarget(null);
      setAdminNote('');
      onChanged();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `leaveRequests/${actionTarget.item.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Persetujuan Pengajuan Izin</h2>
          <p className="text-xs text-slate-500">
            Setujui atau tolak permohonan izin, sakit, dan cuti karyawan Wigata Digitalprint.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
          {[
            { key: 'pending', label: 'Menunggu' },
            { key: 'approved', label: 'Disetujui' },
            { key: 'rejected', label: 'Ditolak' },
            { key: 'all', label: 'Semua' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key as typeof filter)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.key
                  ? 'bg-[#0B1F3A] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700">Tidak ada pengajuan izin pada kategori ini</p>
            <p className="mt-1 text-xs text-slate-500">
              Pengajuan baru dari karyawan akan muncul di sini secara otomatis.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="text-sm font-bold text-slate-900">{item.userName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{item.employeeCode}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold capitalize text-[#0B1F3A]">{item.type}</span>
                    <span aria-hidden="true">·</span>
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
                  <p className="font-mono text-xs font-medium text-slate-700">
                    Tanggal: {formatShortDate(item.startDate)}
                    {item.endDate !== item.startDate ? ` s/d ${formatShortDate(item.endDate)}` : ''}
                  </p>
                  <p className="text-sm text-slate-700">{item.reason}</p>
                  {item.adminNote && (
                    <p className="text-xs text-slate-500">Catatan Admin: {item.adminNote}</p>
                  )}
                </div>

                {item.status === 'pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setAdminNote('');
                        setActionTarget({ item, decision: 'approved' });
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Check className="h-4 w-4" />
                      <span>Setujui</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminNote('');
                        setActionTarget({ item, decision: 'rejected' });
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      <X className="h-4 w-4" />
                      <span>Tolak</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {actionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitDecision}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <h3 className="text-base font-bold text-slate-900">
              {actionTarget.decision === 'approved' ? 'Setujui Pengajuan Izin?' : 'Tolak Pengajuan Izin?'}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {actionTarget.item.userName} · {formatShortDate(actionTarget.item.startDate)}
            </p>
            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700">
                Catatan Admin (opsional)
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="Tambahkan catatan singkat untuk karyawan..."
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setActionTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 ${
                  actionTarget.decision === 'approved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {submitting
                  ? 'Menyimpan...'
                  : actionTarget.decision === 'approved'
                  ? 'Konfirmasi Setujui'
                  : 'Konfirmasi Tolak'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
