# Security Specification — ABSENSI WIGATA DIGITALPRINT

## 1. Data Invariants
1. **Role Integrity**: Only a verified Admin (`wigatadigitalprint@gmail.com` with `email_verified == true` or an existing `/users/{uid}` document with `role == 'admin' && isActive == true`) can create/modify employee roles, store settings, QR secrets, or approve/reject leave requests. Employees can never escalate their `role` or `isActive` status.
2. **Attendance Immutability & Temporal Integrity**:
   - Attendance document IDs must strictly follow `{uid}_{YYYY-MM-DD}`.
   - `checkInAt` on create and `checkOutAt` on update must equal Firestore server `request.time`.
   - Employees can perform at most one check-in (`create`) and one check-out (`update` while `checkOutAt == null`) per day.
   - Once checked out, an employee can never modify or delete their attendance record.
3. **QR Secret Isolation**: The plaintext `activeQrToken` in `/storeSettings/qrSecret` is strictly readable/writable only by Admins. Employees only read `/storeSettings/main`, which holds a one-way SHA-256 `activeQrHash` verified server-side.
4. **PII & Query Isolation**: Employees can only `get` and `list` their own `/users/{uid}`, `/attendance`, and `/leaveRequests` records (`resource.data.userId == request.auth.uid`).

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Role Escalation on Self-Create**: Non-admin user creating `/users/{uid}` with `role: "admin"`.
2. **Role Escalation on Update**: Employee updating own `/users/{uid}` changing `role` from `"employee"` to `"admin"`.
3. **Spoofed Admin Email**: Unverified auth token (`email_verified: false`) with `email: "wigatadigitalprint@gmail.com"` attempting admin read/write.
4. **Backdated Check-In**: Employee creating `/attendance/{uid}_2026-12-12` with client-forged `checkInAt` instead of `request.time`.
5. **Double Check-In / Spoofed Target User**: Employee creating `/attendance/{otherUid}_2026-12-12` or using arbitrary doc ID `randomId`.
6. **Tampered Check-In After Fact**: Employee updating `checkInTimeWib` or `status` from `"terlambat"` to `"hadir"` during checkout.
7. **Double Check-Out**: Employee updating `/attendance/{uid}_2026-12-12` after `checkOutAt` is already non-null.
8. **Attendance Deletion**: Employee attempting to delete own `/attendance/{uid}_2026-12-12`.
9. **QR Secret Leak**: Employee attempting `get` on `/storeSettings/qrSecret`.
10. **Self-Approved Leave**: Employee creating `/leaveRequests/{id}` with `status: "approved"` or updating `status` from `"pending"` to `"approved"`.
11. **Shadow Field Injection**: Writing an unexpected key `isVerified: true` on `/users`, `/attendance`, or `/leaveRequests`.
12. **Resource Poisoning**: Writing a >500 character string in `reason` or a >128 char invalid ID path segment.
