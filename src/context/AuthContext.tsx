import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateStoreQrToken, parseFriendlyError, sha256Hex } from '../lib/utils';
import type { UserProfile } from '../types';

const BOOTSTRAP_ADMIN_EMAIL = 'wigatadigitalprint@gmail.com';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  profile: UserProfile | null;
  loadingProfile: boolean;
  unregisteredUser: boolean;
  authError: string | null;
  clearAuthError: () => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function ensureDefaultStoreSettings(adminUid: string) {
  const mainRef = doc(db, 'storeSettings', 'main');
  let mainSnap;
  try {
    mainSnap = await getDoc(mainRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'storeSettings/main');
  }
  if (mainSnap && !mainSnap.exists()) {
    const initialToken = generateStoreQrToken();
    const initialHash = await sha256Hex(initialToken);
    try {
      await setDoc(mainRef, {
        storeName: 'Wigata Digitalprint',
        address: 'Jl. Percetakan Digitalprint No. 1 (Atur alamat & GPS di Pengaturan)',
        latitude: -6.2,
        longitude: 106.816666,
        radiusMeters: 100,
        workStartTime: '08:30',
        workEndTime: '17:00',
        timezone: 'Asia/Jakarta',
        activeQrHash: initialHash,
        qrEnabled: true,
        qrVersion: 1,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'storeSettings/main');
    }

    const secretRef = doc(db, 'storeSettings', 'qrSecret');
    try {
      await setDoc(secretRef, {
        activeQrToken: initialToken,
        qrEnabled: true,
        qrLabel: 'QR Resmi Toko Wigata Digitalprint',
        qrVersion: 1,
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'storeSettings/qrSecret');
    }
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [unregisteredUser, setUnregisteredUser] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadUserProfile = useCallback(async (user: User) => {
    setLoadingProfile(true);
    setUnregisteredUser(false);
    try {
      const userDocRef = doc(db, 'users', user.uid);
      let snap;
      try {
        snap = await getDoc(userDocRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }

      if (snap && snap.exists()) {
        const data = snap.data() as UserProfile;
        setProfile(data);
        if (data.role === 'admin' && data.isActive) {
          await ensureDefaultStoreSettings(user.uid);
        }
      } else if (
        user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL &&
        user.emailVerified
      ) {
        const adminProfile: UserProfile = {
          uid: user.uid,
          name: user.displayName?.trim() || 'Admin Wigata Digitalprint',
          email: user.email,
          role: 'admin',
          position: 'Administrator Toko',
          phone: '-',
          employeeCode: 'ADM-001',
          isActive: true,
        };
        try {
          await setDoc(userDocRef, {
            ...adminProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
        }
        await ensureDefaultStoreSettings(user.uid);
        const createdSnap = await getDoc(userDocRef);
        setProfile(createdSnap.data() as UserProfile);
      } else {
        setProfile(null);
        setUnregisteredUser(true);
      }
    } catch (err) {
      setAuthError(parseFriendlyError(err));
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    getRedirectResult(auth).catch((err) => {
      const msg = parseFriendlyError(err);
      if (msg && !msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    });

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        await loadUserProfile(user);
      } else {
        setProfile(null);
        setUnregisteredUser(false);
      }
    });
    return unsubscribe;
  }, [loadUserProfile]);

  const loginWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const msg = parseFriendlyError(err);
      setAuthError(msg);
      throw err;
    }
  };

  const loginWithGoogle = async () => {
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(auth, provider);
        return;
      }
      const msg = parseFriendlyError(err);
      setAuthError(msg);
      throw err;
    }
  };

  const logout = async () => {
    setAuthError(null);
    await signOut(auth);
    setProfile(null);
    setUnregisteredUser(false);
  };

  const refreshProfile = async () => {
    if (firebaseUser) {
      await loadUserProfile(firebaseUser);
    }
  };

  const clearAuthError = () => setAuthError(null);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        firebaseUser,
        profile,
        loadingProfile,
        unregisteredUser,
        authError,
        clearAuthError,
        loginWithEmail,
        loginWithGoogle,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus digunakan di dalam AuthProvider.');
  return ctx;
}
