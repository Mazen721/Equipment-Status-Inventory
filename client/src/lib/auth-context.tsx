import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { UserRole } from 'shared';
// Dexie (~33 KB gz) loads lazily: only logout needs the wipe, and the
// offline queue itself lives on the handover route.
const wipeOfflineDatabase = async (): Promise<void> => {
  const { wipeOfflineDatabase: wipe } = await import('../offline/db.js');
  await wipe();
};
import { apiGet, apiPost, clearStoredToken, getStoredToken, storeToken } from './api-client.js';
import {
  clearReferenceData,
  getBuildings,
  getSystems,
  getUserDirectory,
  getVendors,
} from './reference-data.js';

export interface SessionUser {
  id: string;
  username: string;
  fullNameAr: string;
  titleAr: string;
  role: UserRole;
  mustChangePassword: boolean;
}

interface AuthContextValue {
  user: SessionUser | null;
  isRestoring: boolean;
  unreadCount: number;
  login: (identifier: string, password: string) => Promise<SessionUser>;
  demoLogin: (role: UserRole) => Promise<SessionUser>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  refreshUnreadCount: () => Promise<void>;
  decrementUnreadCount: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface SessionResponse {
  user: SessionUser;
  unreadNotifications?: number;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);

  // Marking one notification read decrements locally instead of paying a
  // full /auth/me round trip to recount (second-pass audit).
  const decrementUnreadCount = useCallback(() => {
    setUnreadCount((count) => Math.max(0, count - 1));
  }, []);

  const refreshUnreadCount = useCallback(async () => {
    try {
      const session = await apiGet<SessionResponse>('/auth/me');
      setUnreadCount(session.unreadNotifications ?? 0);
    } catch {
      setUnreadCount(0);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function restoreSession() {
      if (getStoredToken() == null) {
        setIsRestoring(false);
        return;
      }
      // Overlap reference-data fetches with session restore: pages block
      // on isRestoring, so without this the first screen pays the auth
      // round trip and THEN the reference round trips sequentially.
      // Failures are swallowed here; pages surface their own errors and
      // the cache evicts failed promises.
      for (const load of [getBuildings, getSystems, getVendors, getUserDirectory]) {
        void load().catch(() => undefined);
      }
      try {
        const session = await apiGet<SessionResponse>('/auth/me');
        if (!cancelled) {
          setUser(session.user);
          setUnreadCount(session.unreadNotifications ?? 0);
        }
      } catch {
        clearStoredToken();
        clearReferenceData();
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setIsRestoring(false);
      }
    }
    void restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  const prewarmReferenceData = useCallback(() => {
    for (const load of [getBuildings, getSystems, getVendors, getUserDirectory]) {
      void load().catch(() => undefined);
    }
  }, []);

  const login = useCallback(
    async (identifier: string, password: string): Promise<SessionUser> => {
      const response = await apiPost<{
        token: string;
        user: SessionUser;
        unreadNotifications?: number;
      }>('/auth/login', { identifier, password });
      storeToken(response.token);
      setUser(response.user);
      setUnreadCount(response.unreadNotifications ?? 0);
      prewarmReferenceData();
      return response.user;
    },
    [prewarmReferenceData],
  );

  // Showcase sign-in: the server only honours this when it runs with
  // ENABLE_DEMO_LOGIN=true (the login page hides the buttons otherwise).
  const demoLogin = useCallback(
    async (role: UserRole): Promise<SessionUser> => {
      const response = await apiPost<{
        token: string;
        user: SessionUser;
        unreadNotifications?: number;
      }>('/auth/demo-login', { role });
      storeToken(response.token);
      setUser(response.user);
      setUnreadCount(response.unreadNotifications ?? 0);
      prewarmReferenceData();
      return response.user;
    },
    [prewarmReferenceData],
  );

  const logout = useCallback(async () => {
    try {
      await apiPost('/auth/logout');
    } catch {
      // Local logout always wins: token and offline data are wiped regardless.
    }
    clearStoredToken();
    clearReferenceData();
    await wipeOfflineDatabase();
    setUser(null);
    setUnreadCount(0);
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const response = await apiPost<{ user: SessionUser }>('/auth/change-password', {
      currentPassword,
      newPassword,
    });
    setUser(response.user);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isRestoring,
      unreadCount,
      login,
      demoLogin,
      logout,
      changePassword,
      refreshUnreadCount,
      decrementUnreadCount,
    }),
    [user, isRestoring, unreadCount, login, demoLogin, logout, changePassword, refreshUnreadCount, decrementUnreadCount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context == null) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
