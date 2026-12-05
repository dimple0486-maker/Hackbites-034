import * as SecureStore from 'expo-secure-store';

/**
 * The refresh token lives only in the platform keystore (Android Keystore / iOS Keychain).
 * The short-lived access token is kept in memory and never written to disk.
 */
const REFRESH_KEY = 'navisync.refresh_token';
const USER_KEY = 'navisync.user_id';

export type StoredSession = { refreshToken: string; userId: string };

export const tokenStorage = {
  async save(refreshToken: string, userId: string): Promise<void> {
    await SecureStore.setItemAsync(REFRESH_KEY, refreshToken);
    await SecureStore.setItemAsync(USER_KEY, userId);
  },
  async load(): Promise<StoredSession | null> {
    const [refreshToken, userId] = await Promise.all([
      SecureStore.getItemAsync(REFRESH_KEY),
      SecureStore.getItemAsync(USER_KEY),
    ]);
    return refreshToken && userId ? { refreshToken, userId } : null;
  },
  async clear(): Promise<void> {
    await Promise.all([SecureStore.deleteItemAsync(REFRESH_KEY), SecureStore.deleteItemAsync(USER_KEY)]);
  },
};
