import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser } from '@bizops/shared';
import { apiRequest, setApiCsrfToken, setOnUnauthorized } from '../lib/api';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const clearAuth = useCallback(() => {
    setApiCsrfToken(null);
    setUser(null);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiRequest<{ user: AuthUser; csrfToken: string }>('/api/auth/me');
      setApiCsrfToken(res.csrfToken);
      setUser(res.user);
    } catch {
      clearAuth();
    } finally {
      setLoading(false);
    }
  }, [clearAuth]);

  useEffect(() => {
    setOnUnauthorized(clearAuth);
    void refreshSession();
  }, [clearAuth, refreshSession]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiRequest<{ user: AuthUser; csrfToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setApiCsrfToken(res.csrfToken);
    setUser(res.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      clearAuth();
    }
  }, [clearAuth]);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
