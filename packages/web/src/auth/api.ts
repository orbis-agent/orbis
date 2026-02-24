/**
 * Secure API Client — Authenticated fetch wrapper.
 *
 * Security:
 * - Access token stored in module-level closure (never in localStorage/sessionStorage)
 * - Auto-attaches Authorization header to all requests
 * - Auto-refreshes on 401 using httpOnly cookie (browser auto-sends it)
 * - Refresh mutex prevents race conditions when multiple requests fail simultaneously
 * - On refresh failure: clears state and redirects to login
 */

// ─── Token Storage (in-memory only — immune to XSS) ────

let accessToken: string | null = null;
let onAuthFailure: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
    accessToken = token;
}

export function getAccessToken(): string | null {
    return accessToken;
}

export function setOnAuthFailure(callback: () => void): void {
    onAuthFailure = callback;
}

export function clearAuth(): void {
    accessToken = null;
}

// ─── Refresh Mutex ──────────────────────────────────────
// Only one refresh request at a time. Others wait for the result.

let refreshPromise: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
    // If a refresh is already in progress, wait for it
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
        try {
            // Cookie is sent automatically by browser (httpOnly, SameSite=Strict)
            const res = await fetch("/api/auth/refresh", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({}),
            });

            if (!res.ok) return false;

            const data = await res.json();
            accessToken = data.accessToken;
            return true;
        } catch {
            return false;
        } finally {
            refreshPromise = null;
        }
    })();

    return refreshPromise;
}

// ─── Authenticated Fetch ────────────────────────────────

interface ApiFetchOptions {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
}

export async function apiFetch<T = unknown>(
    path: string,
    options: ApiFetchOptions = {},
): Promise<T> {
    const { method = "GET", body, headers = {} } = options;

    const reqHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        ...headers,
    };

    if (accessToken) {
        reqHeaders["Authorization"] = `Bearer ${accessToken}`;
    }

    let res = await fetch(path, {
        method,
        headers: reqHeaders,
        credentials: "include",
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // On 401, try to refresh and retry once
    if (res.status === 401 && accessToken) {
        const refreshed = await refreshAccessToken();
        if (refreshed) {
            reqHeaders["Authorization"] = `Bearer ${accessToken}`;
            res = await fetch(path, {
                method,
                headers: reqHeaders,
                credentials: "include",
                body: body !== undefined ? JSON.stringify(body) : undefined,
            });
        } else {
            // Refresh failed — session expired
            clearAuth();
            onAuthFailure?.();
            throw new AuthError("Session expired");
        }
    }

    if (!res.ok) {
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new ApiError(data.error || `HTTP ${res.status}`, res.status);
    }

    return res.json();
}

// ─── File Upload (multipart/form-data) ───────────────────

export async function apiUpload<T = unknown>(
    path: string,
    formData: FormData,
): Promise<T> {
    // Do NOT set Content-Type — browser auto-sets it with the correct boundary
    const headers: Record<string, string> = {};
    if (accessToken) {
        headers["Authorization"] = `Bearer ${accessToken}`;
    }

    let res = await fetch(path, {
        method: "POST",
        headers,
        credentials: "include",
        body: formData,
    });

    // On 401, try to refresh and retry once
    if (res.status === 401 && accessToken) {
        const refreshed = await refreshAccessToken();
        if (refreshed) {
            headers["Authorization"] = `Bearer ${accessToken}`;
            res = await fetch(path, {
                method: "POST",
                headers,
                credentials: "include",
                body: formData,
            });
        } else {
            clearAuth();
            onAuthFailure?.();
            throw new AuthError("Session expired");
        }
    }

    if (!res.ok) {
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new ApiError(data.error || `HTTP ${res.status}`, res.status);
    }

    return res.json();
}

// ─── Error Types ────────────────────────────────────────

export class ApiError extends Error {
    constructor(message: string, public status: number) {
        super(message);
        this.name = "ApiError";
    }
}

export class AuthError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "AuthError";
    }
}
