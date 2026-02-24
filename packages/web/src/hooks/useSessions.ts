/**
 * useSessions — Hook for listing and managing conversation sessions.
 */

import { useState, useCallback, useEffect } from "react";
import { apiFetch } from "../auth/api.js";

export interface SessionSummary {
    id: string;
    title: string;
    channel: string;
    status: string;
    createdAt: Date;
    updatedAt: Date;
}

interface UseSessionsReturn {
    list: SessionSummary[];
    isLoading: boolean;
    refresh: () => Promise<void>;
}

export function useSessions(): UseSessionsReturn {
    const [list, setList] = useState<SessionSummary[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    const refresh = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await apiFetch<any[]>("/api/sessions?limit=50");
            setList(data.map(s => ({
                id: s.id,
                title: s.title || "New chat",
                channel: s.channel,
                status: s.status,
                createdAt: new Date(s.createdAt),
                updatedAt: new Date(s.updatedAt),
            })));
        } catch (err) {
            console.error("Failed to load sessions:", err);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh]);

    return { list, isLoading, refresh };
}
