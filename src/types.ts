import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'employee';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  position: string;
  phone: string;
  employeeCode: string;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface StoreSettings {
  storeName: string;
  address: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  workStartTime: string; // HH:mm e.g. "08:30"
  workEndTime: string;   // HH:mm e.g. "17:00"
  timezone: string;      // "Asia/Jakarta"
  activeQrHash: string;
  qrEnabled: boolean;
  qrVersion: number;
  updatedAt?: Timestamp | null;
  updatedBy: string;
}

export interface StoreQrSecret {
  activeQrToken: string;
  qrEnabled: boolean;
  qrLabel: string;
  qrVersion: number;
  updatedAt?: Timestamp | null;
  updatedBy: string;
}

export type AttendanceStatus = 'hadir' | 'terlambat';

export interface AttendanceRecord {
  id: string;
  userId: string;
  userName: string;
  employeeCode: string;
  dateKey: string; // YYYY-MM-DD (WIB)
  checkInAt?: Timestamp | null;
  checkInTimeWib: string; // HH:mm:ss
  checkInLat: number;
  checkInLng: number;
  checkInDistanceMeters: number;
  status: AttendanceStatus;
  lateMinutes: number;
  checkOutAt?: Timestamp | null;
  checkOutTimeWib: string | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkOutDistanceMeters: number | null;
  notes: string;
  updatedAt?: Timestamp | null;
}

export type LeaveType = 'izin' | 'sakit' | 'cuti';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export interface LeaveRequest {
  id: string;
  userId: string;
  userName: string;
  employeeCode: string;
  type: LeaveType;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  reason: string;
  status: LeaveStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}
