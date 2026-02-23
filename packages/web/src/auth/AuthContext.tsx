/**
 * AuthContext — Secure authentication state management.
 *
 * Security:
 * - Access token lives only in memory (never persisted)
 * - Refresh token in httpOnly cookie (set by server, immune to XSS)
 * - Auto-refresh 5 minutes before access token expires
 * - On mount: attempts silent refresh via cookie to restore session
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { apiFetch, setAccessToken, clearAuth, setOnAuthFailure, ApiError } from "./api.js";

// ─── Types ──────────────────────────────────────────────

interface AuthUser {
    id: string;
    email: string;
    name: string | null;
    role: string;
}

interface AuthContextValue {
    user: AuthUser | null;
    isAuthenticated: boolean;
    isLoading: boolean;
    login: (email: string, password: string) => Promise<void>;
    register: (email: string, password: string, name: string) => Promise<void>;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// ─── Provider ───────────────────────────────────────────

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Schedule auto-refresh 5 minutes before expiry
    const scheduleRefresh = useCallback((expiresIn: number) => {
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);

        // Refresh 5 minutes before expiry (or at half-life if TTL < 10 min)
        const refreshInMs = Math.max((expiresIn - 300) * 1000, (expiresIn / 2) * 1000);

        refreshTimerRef.current = setTimeout(async () => {
            try {
                const tokens = await apiFetch<{ accessToken: string; expiresIn: number }>(
                    "/api/auth/refresh",
                    { method: "POST", body: {} },
                );
                setAccessToken(tokens.accessToken);
                scheduleRefresh(tokens.expiresIn);
            } catch {
                // Refresh failed — session expired
                setUser(null);
                clearAuth();
            }
        }, refreshInMs);
    }, []);

    // Handle auth failure from API client (e.g., 401 after refresh fails)
    const handleAuthFailure = useCallback(() => {
        setUser(null);
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    }, []);

    // Register the failure handler
    useEffect(() => {
        setOnAuthFailure(handleAuthFailure);
    }, [handleAuthFailure]);

    // On mount: try silent refresh via httpOnly cookie
    useEffect(() => {
        (async () => {
            try {
                // Browser auto-sends the httpOnly cookie
                const res = await fetch("/api/auth/refresh", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({}),
                });

                if (res.ok) {
                    const tokens = await res.json();
                    setAccessToken(tokens.accessToken);
                    scheduleRefresh(tokens.expiresIn);

                    // Fetch user profile
                    const userData = await apiFetch<AuthUser>("/api/auth/me");
                    setUser(userData);
                }
            } catch {
                // No valid session — user needs to log in
            } finally {
                setIsLoading(false);
            }
        })();

        return () => {
            if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
        };
    }, [scheduleRefresh]);

    // ─── Actions ────────────────────────────────────────

    const login = useCallback(async (email: string, password: string) => {
        const result = await apiFetch<{
            user: AuthUser;
            tokens: { accessToken: string; expiresIn: number };
        }>("/api/auth/login", {
            method: "POST",
            body: { email, password },
        });

        setAccessToken(result.tokens.accessToken);
        setUser(result.user);
        scheduleRefresh(result.tokens.expiresIn);
    }, [scheduleRefresh]);

    const register = useCallback(async (email: string, password: string, name: string) => {
        // Register the account
        await apiFetch("/api/auth/register", {
            method: "POST",
            body: { email, password, name },
        });

        // Auto-login after registration
        await login(email, password);
    }, [login]);

    const logout = useCallback(async () => {
        try {
            await apiFetch("/api/auth/logout", { method: "POST" });
        } catch {
            // Even if server call fails, clear local state
        }
        setUser(null);
        clearAuth();
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    }, []);

    return (
        <AuthContext.Provider value={{
            user,
            isAuthenticated: !!user,
            isLoading,
            login,
            register,
            logout,
        }}>
            {children}
        </AuthContext.Provider>
    );
}

// ─── Hook ───────────────────────────────────────────────

export function useAuth(): AuthContextValue {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
}
