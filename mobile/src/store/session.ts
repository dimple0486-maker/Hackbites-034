import { create } from 'zustand';

export type SessionStatus = 'loading' | 'signedOut' | 'passwordChangeRequired' | 'signedIn';

type SessionState = {
  status: SessionStatus;
  userId: string | null;
  /** False when the app opened from the saved session without reaching the server. */
  verifiedOnline: boolean;
  /** Why the user was signed out (server error code or local reason), shown on the login screen. */
  signOutReason: string | null;

  setSignedIn: (userId: string, verifiedOnline: boolean) => void;
  setPasswordChangeRequired: (userId: string) => void;
  setSignedOut: (reason: string | null) => void;
  setVerified: () => void;
};

export const useSession = create<SessionState>((set) => ({
  status: 'loading',
  userId: null,
  verifiedOnline: false,
  signOutReason: null,
  setSignedIn: (userId, verifiedOnline) =>
    set({ status: 'signedIn', userId, verifiedOnline, signOutReason: null }),
  setPasswordChangeRequired: (userId) =>
    set({ status: 'passwordChangeRequired', userId, verifiedOnline: true, signOutReason: null }),
  setSignedOut: (reason) => set({ status: 'signedOut', userId: null, verifiedOnline: false, signOutReason: reason }),
  setVerified: () => set({ verifiedOnline: true }),
}));

const REASONS: Record<string, string> = {
  SESSION_EXPIRED: 'Your session has expired. Please sign in again.',
  SESSION_REVOKED: 'You were signed out of this device. Please sign in again.',
  SESSION_INVALID: 'Please sign in again.',
  ACCOUNT_INACTIVE: 'This account is not active. Contact your supervisor.',
  UNAUTHORIZED: 'Please sign in again.',
  OFFLINE_NO_PROFILE: 'Connect to the network to finish signing in.',
  PASSWORD_CHANGE_OFFLINE: 'Connect to the network to set your new password.',
  STORAGE_ERROR: 'This device could not open the app’s secure storage. Restart the app; if it continues, contact support.',
};

export function describeSignOutReason(reason: string | null): string | null {
  if (!reason || reason === 'SIGNED_OUT') return null;
  return REASONS[reason] ?? 'Please sign in again.';
}
