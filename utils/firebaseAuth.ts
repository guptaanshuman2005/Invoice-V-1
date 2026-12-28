/**
 * InvoiceProIn - Firebase Authentication Service
 * Seamless in-app authentication, 1-click Google Sign-In, and automated password reset emails.
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  getAdditionalUserInfo,
  browserPopupRedirectResolver,
  User as FirebaseUser
} from 'firebase/auth';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  photoURL?: string;
  emailVerified?: boolean;
  requiresEmailVerification?: boolean;
}

const AUTH_STORAGE_KEY = 'invoicepro_auth_session';

// Helper to sanitize environment variables
const clean = (val: string | undefined, fallback: string) => {
  if (!val) return fallback;
  const sanitized = val.trim().replace(/^["']|["']$/g, '').trim();
  return sanitized || fallback;
};

// Default Firebase credentials for invoicein-c8046
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyC2YFO9JFiJOCspzyVmSbga8Z_Fe1ZDfY8",
  authDomain: "invoicein-c8046.firebaseapp.com",
  projectId: "invoicein-c8046",
  storageBucket: "invoicein-c8046.firebasestorage.app",
  messagingSenderId: "1003608237028",
  appId: "1:1003608237028:web:49462aa028146bdc799df1"
};

// Configuration read from environment variables with fallback
const firebaseConfig = {
  apiKey: clean(import.meta.env.VITE_FIREBASE_API_KEY, DEFAULT_FIREBASE_CONFIG.apiKey),
  authDomain: clean(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN, DEFAULT_FIREBASE_CONFIG.authDomain),
  projectId: clean(import.meta.env.VITE_FIREBASE_PROJECT_ID, DEFAULT_FIREBASE_CONFIG.projectId),
  storageBucket: clean(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET, DEFAULT_FIREBASE_CONFIG.storageBucket),
  messagingSenderId: clean(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID, DEFAULT_FIREBASE_CONFIG.messagingSenderId),
  appId: clean(import.meta.env.VITE_FIREBASE_APP_ID, DEFAULT_FIREBASE_CONFIG.appId)
};

// Check if Firebase configuration is provided
export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && 
  firebaseConfig.projectId
);

// Safe initialization
const app = getApps().length > 0 
  ? getApp() 
  : initializeApp(firebaseConfig);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

type AuthListener = (user: AuthUser | null) => void;
const listeners = new Set<AuthListener>();

function notifyListeners(user: AuthUser | null) {
  listeners.forEach(fn => fn(user));
}

function mapFirebaseUser(user: FirebaseUser): AuthUser {
  const isPasswordUser = user.providerData.some((p) => p.providerId === 'password');
  const emailVerified = Boolean(user.emailVerified);
  return {
    id: user.uid,
    email: user.email || '',
    name: user.displayName || (user.email ? user.email.split('@')[0] : 'User'),
    photoURL: user.photoURL || undefined,
    emailVerified,
    requiresEmailVerification: isPasswordUser && !emailVerified
  };
}

function persistAuthUser(authUser: AuthUser): void {
  sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
}

/**
 * Reload current Firebase user from server, refresh ID token if newly verified,
 * and broadcast updated verification state to listeners.
 */
export async function reloadFirebaseUser(): Promise<{ user: AuthUser | null; verified: boolean; error: string | null }> {
  if (!isFirebaseConfigured || !auth.currentUser) {
    return { user: null, verified: false, error: 'Please sign in again to check verification status.' };
  }
  try {
    await auth.currentUser.reload();
    if (auth.currentUser.emailVerified) {
      // Force-refresh ID token so backend JWT immediately carries email_verified: true
      await auth.currentUser.getIdToken(true);
    }
    const updated = mapFirebaseUser(auth.currentUser);
    persistAuthUser(updated);
    notifyListeners(updated);
    return { user: updated, verified: Boolean(updated.emailVerified), error: null };
  } catch (err: any) {
    return { user: null, verified: false, error: err?.message || 'Could not check verification status. Please try again.' };
  }
}

/**
 * Resend Firebase email verification link to the currently signed-in user.
 */
export async function resendVerificationEmail(): Promise<{ sent: boolean; error: string | null }> {
  if (!isFirebaseConfigured || !auth.currentUser) {
    return { sent: false, error: 'Please sign in again to resend the verification email.' };
  }
  if (auth.currentUser.emailVerified) {
    return { sent: false, error: 'Your email is already verified. Click "I\'ve Verified — Continue".' };
  }
  try {
    await sendEmailVerification(auth.currentUser);
    return { sent: true, error: null };
  } catch (err: any) {
    if (err?.code === 'auth/too-many-requests') {
      return { sent: false, error: 'Too many requests. Please wait a minute before trying again.' };
    }
    return { sent: false, error: err?.message || 'Could not send verification email right now.' };
  }
}

/**
 * Sign up a new user with Name, Email & Password directly in-app
 */
export async function signUpWithFirebase(
  name: string,
  email: string,
  password: string
): Promise<{ user: AuthUser | null; error: string | null; verificationEmailSent?: boolean }> {
  try {
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    if (!trimmedName) return { user: null, error: 'Please enter your full name.' };
    if (!trimmedEmail) return { user: null, error: 'Please enter a valid email address.' };
    if (!password || password.length < 6) return { user: null, error: 'Password must be at least 6 characters.' };

    if (!isFirebaseConfigured) {
      // Offline / Demo fallback if Firebase credentials are not yet entered in .env
      const demoUser: AuthUser = {
        id: `usr_${Date.now()}`,
        email: trimmedEmail,
        name: trimmedName
      };
      sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(demoUser));
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(demoUser));
      notifyListeners(demoUser);
      return { user: demoUser, error: null, verificationEmailSent: false };
    }

    const userCredential = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
    if (trimmedName && userCredential.user) {
      await updateProfile(userCredential.user, { displayName: trimmedName });
    }

    // Automatically dispatch verification email via Firebase Auth SMTP (Resend → noreply@invoiceproin.com)
    let verificationEmailSent = false;
    try {
      await sendEmailVerification(userCredential.user);
      verificationEmailSent = true;
    } catch (verifyErr) {
      console.warn('[Firebase Auth] Verification email could not be sent:', verifyErr);
    }

    const authUser = mapFirebaseUser(userCredential.user);
    sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
    notifyListeners(authUser);
    return { user: authUser, error: null, verificationEmailSent };
  } catch (err: any) {
    let friendlyMessage = err.message;
    if (err.code === 'auth/email-already-in-use') {
      friendlyMessage = 'An account with this email already exists. Please sign in instead.';
    } else if (err.code === 'auth/weak-password') {
      friendlyMessage = 'Password is too weak. Please use at least 6 characters.';
    } else if (err.code === 'auth/invalid-email') {
      friendlyMessage = 'Please enter a valid email address.';
    }
    return { user: null, error: friendlyMessage };
  }
}

/**
 * Sign in user with Email & Password
 */
export async function signInWithFirebase(
  email: string,
  password: string
): Promise<{ user: AuthUser | null; error: string | null }> {
  try {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) return { user: null, error: 'Please enter your email address.' };
    if (!password) return { user: null, error: 'Please enter your password.' };

    if (!isFirebaseConfigured) {
      // Development fallback
      const demoUser: AuthUser = {
        id: `usr_${Date.now()}`,
        email: trimmedEmail,
        name: trimmedEmail.split('@')[0] || 'User'
      };
      sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(demoUser));
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(demoUser));
      notifyListeners(demoUser);
      return { user: demoUser, error: null };
    }

    const userCredential = await signInWithEmailAndPassword(auth, trimmedEmail, password);
    const authUser = mapFirebaseUser(userCredential.user);
    sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
    notifyListeners(authUser);
    return { user: authUser, error: null };
  } catch (err: any) {
    let friendlyMessage = err.message;
    if (err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
      friendlyMessage = 'Invalid email or password. Please verify and try again.';
    } else if (err.code === 'auth/too-many-requests') {
      friendlyMessage = 'Too many failed login attempts. Please reset your password or try again later.';
    }
    return { user: null, error: friendlyMessage };
  }
}

/**
 * 1-Click Google Sign-In with popup
 * No redirects, no redirect_uri_mismatch errors.
 */
export async function signInWithGoogle(): Promise<{ user: AuthUser | null; error: string | null; isNewUser?: boolean }> {
  try {
    const result = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    const isNewUser = Boolean(getAdditionalUserInfo(result)?.isNewUser);
    const authUser = mapFirebaseUser(result.user);
    sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authUser));
    notifyListeners(authUser);
    return { user: authUser, error: null, isNewUser };
  } catch (err: any) {
    console.error('[Google Auth Error]', err);
    if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
      return { user: null, error: null }; // User closed the popup, cancel gracefully
    }
    if (err.code === 'auth/popup-blocked') {
      return { user: null, error: 'Google Sign-In popup was blocked by your browser. Please allow popups for this site and try again.' };
    }
    if (err.code === 'auth/unauthorized-domain') {
      const hostname = typeof window !== 'undefined' ? window.location.hostname : 'your domain';
      return { 
        user: null, 
        error: `Domain "${hostname}" is not authorized in Firebase Console. Please add "${hostname}" to Firebase Console -> Authentication -> Settings -> Authorized Domains.` 
      };
    }
    return { user: null, error: err.message || 'Failed to sign in with Google.' };
  }
}

/**
 * Send automated password reset email via Firebase
 */
export async function sendPasswordReset(
  email: string
): Promise<{ success: boolean; error: string | null }> {
  try {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) return { success: false, error: 'Please enter your email address.' };

    if (!isFirebaseConfigured) {
      return { success: true, error: null };
    }

    await sendPasswordResetEmail(auth, trimmedEmail);
    return { success: true, error: null };
  } catch (err: any) {
    let friendlyMessage = err.message;
    if (err.code === 'auth/user-not-found') {
      friendlyMessage = 'No registered account found with this email address.';
    }
    return { success: false, error: friendlyMessage };
  }
}

/**
 * Sign out current user
 */
export async function signOutFirebase(): Promise<void> {
  try {
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if (isFirebaseConfigured) {
      await signOut(auth);
    }
    notifyListeners(null);
  } catch {
    notifyListeners(null);
  }
}

/**
 * Get current session from Firebase or local storage
 */
export async function getFirebaseSession(): Promise<AuthUser | null> {
  if (auth.currentUser) {
    return mapFirebaseUser(auth.currentUser);
  }
  try {
    const saved = sessionStorage.getItem(AUTH_STORAGE_KEY) || localStorage.getItem(AUTH_STORAGE_KEY);
    if (saved) return JSON.parse(saved);
  } catch {}
  return null;
}

/**
 * Retrieve a fresh Firebase ID token for authenticated backend API calls.
 */
export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  try {
    if (!isFirebaseConfigured || !auth.currentUser) return null;
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

/**
 * Update the signed-in Firebase user's display name.
 */
export async function updateFirebaseUserProfile(name: string): Promise<{ success: boolean; error: string | null }> {
  const cleanName = name.trim();
  if (!cleanName) return { success: false, error: 'Name is required.' };
  if (!isFirebaseConfigured || !auth.currentUser) {
    return { success: false, error: 'Please sign in again to update your profile.' };
  }
  try {
    await updateProfile(auth.currentUser, { displayName: cleanName });
    const mapped = mapFirebaseUser(auth.currentUser);
    sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(mapped));
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(mapped));
    return { success: true, error: null };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not update profile.' };
  }
}

/**
 * Re-authenticate and update password via Firebase Auth.
 */
export async function updateFirebasePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; error: string | null }> {
  if (!isFirebaseConfigured || !auth.currentUser) {
    return { success: false, error: 'Please sign in again to change your password.' };
  }
  const user = auth.currentUser;
  const usesPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  if (!usesPasswordProvider || !user.email) {
    return {
      success: false,
      error: 'Password changes are managed by your Google account (you signed in with Google).',
    };
  }
  if (!currentPassword) {
    return { success: false, error: 'Please enter your current password to verify your identity.' };
  }
  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
    return { success: true, error: null };
  } catch (err: any) {
    if (err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential') {
      return { success: false, error: 'Current password is incorrect.' };
    }
    if (err?.code === 'auth/requires-recent-login') {
      return { success: false, error: 'Please sign out and sign back in before changing your password.' };
    }
    if (err?.code === 'auth/weak-password') {
      return { success: false, error: 'Please choose a stronger password.' };
    }
    return { success: false, error: err?.message || 'Could not update password.' };
  }
}

/**
 * Subscribe to authentication state changes
 */
export function onFirebaseAuthStateChange(callback: AuthListener): () => void {
  listeners.add(callback);

  let unsubscribeFirebase: (() => void) | null = null;
  if (isFirebaseConfigured) {
    unsubscribeFirebase = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser) {
        const user = mapFirebaseUser(firebaseUser);
        sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
        callback(user);
      } else {
        // Firebase is the single source of truth — always clear cached session on sign-out/revocation
        sessionStorage.removeItem(AUTH_STORAGE_KEY);
        localStorage.removeItem(AUTH_STORAGE_KEY);
        callback(null);
      }
    });
  }

  return () => {
    listeners.delete(callback);
    if (unsubscribeFirebase) unsubscribeFirebase();
  };
}
