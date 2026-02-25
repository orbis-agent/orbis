/**
 * useConnectionHealth — Single source of truth for backend availability.
 *
 * Polls /api/health with exponential backoff until the backend responds.
 * Once connected, heartbeats every 30s to detect mid-session drops.
 *
 * States:
 * - "connecting"    — never connected yet (initial load or backend not started)
 * - "connected"     — /api/health returned 200
 * - "disconnected"  — was connected, then lost connection
 */

import { useState, useEffect, useRef, useCallback } from "react";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface HealthData {
    status: string;
    version: string;
    provider: string;
    database: string;
    plugins: number;
}

export interface UseConnectionHealthReturn {
    status: ConnectionStatus;
    healthData: HealthData | null;
    retry: () => void;
}

const INITIAL_DELAY = 1000;
const MAX_DELAY = 30_000;
const HEARTBEAT_INTERVAL = 30_000;

export function useConnectionHealth(): UseConnectionHealthReturn {
    const [status, setStatus] = useState<ConnectionStatus>("connecting");
    const [healthData, setHealthData] = useState<HealthData | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const delayRef = useRef(INITIAL_DELAY);
    const wasConnected = useRef(false);
    const mountedRef = useRef(true);

    const checkHealth = useCallback(async () => {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 5000);

            const res = await fetch("/api/health", {
                method: "GET",
                signal: controller.signal,
            });
            clearTimeout(timeout);

            if (res.ok && mountedRef.current) {
                const data = await res.json();
                setHealthData(data);
                setStatus("connected");
                wasConnected.current = true;
                delayRef.current = INITIAL_DELAY;

                // Heartbeat
                timerRef.current = setTimeout(checkHealth, HEARTBEAT_INTERVAL);
                return;
            }
        } catch {
            // Network error or timeout — backend is down
        }

        if (!mountedRef.current) return;

        setStatus(wasConnected.current ? "disconnected" : "connecting");

        // Retry with exponential backoff
        timerRef.current = setTimeout(checkHealth, delayRef.current);
        delayRef.current = Math.min(delayRef.current * 2, MAX_DELAY);
    }, []);

    const retry = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        delayRef.current = INITIAL_DELAY;
        checkHealth();
    }, [checkHealth]);

    useEffect(() => {
        mountedRef.current = true;
        checkHealth();
        return () => {
            mountedRef.current = false;
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, [checkHealth]);

    return { status, healthData, retry };
}
