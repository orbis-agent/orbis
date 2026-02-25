/**
 * useGenome — React hook for Genome Evolution Dashboard data.
 *
 * Fetches genome health, genes, evolution log, and experiments.
 * Subscribes to WebSocket genome.* events for real-time updates.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { apiFetch } from "../auth/api.js";

// ─── Types ──────────────────────────────────────────────

export interface GenomeHealth {
    geneCount: number;
    variantCount: number;
    avgFitness: number;
    adaptiveEpsilon: number;
    model: string;
    explorationEra: boolean;
}

export interface GeneSummary {
    gene: string;
    variantCount: number;
    activeCount: number;
    bestFitness: number;
    bestVariant: string;
    generations: number;
}

export interface GeneAllele {
    id: number;
    gene: string;
    variant: string;
    content: string;
    fitness: number;
    sampleCount: number;
    isDefault: boolean;
    parentVariant: string | null;
    generation: number;
    status: "active" | "retired" | "immune_blocked";
    modelFitness: Record<string, number>;
    taskFitness: Record<string, number>;
    temporalFitness: Record<string, number>;
    splicedFrom: string[] | null;
    createdAt: string;
    updatedAt: string;
}

export interface EvolutionEvent {
    id: number;
    gene: string;
    variant: string;
    event_type: string;
    model: string | null;
    task_type: string | null;
    details: Record<string, unknown>;
    created_at: string;
}

export interface Experiment {
    id: number;
    gene: string;
    controlVariant: string;
    treatmentVariant: string;
    status: "running" | "significant" | "completed" | "cancelled";
    minSamples: number;
    confidenceLevel: number;
    result: {
        winner?: string;
        pValue?: number;
        effectSize?: number;
        controlMean?: number;
        treatmentMean?: number;
        controlN?: number;
        treatmentN?: number;
    };
    createdAt: string;
    completedAt: string | null;
}

export interface TemporalEntry {
    variant: string;
    windows: Record<string, number>;
}

// ─── Hook ───────────────────────────────────────────────

export function useGenome() {
    const [health, setHealth] = useState<GenomeHealth | null>(null);
    const [genes, setGenes] = useState<GeneSummary[]>([]);
    const [events, setEvents] = useState<EvolutionEvent[]>([]);
    const [experiments, setExperiments] = useState<Experiment[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const mountedRef = useRef(true);

    const fetchAll = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            const [h, g, e, exp] = await Promise.all([
                apiFetch<GenomeHealth>("/api/genome/health").catch(() => null),
                apiFetch<GeneSummary[]>("/api/genome/genes").catch(() => []),
                apiFetch<EvolutionEvent[]>("/api/genome/evolution-log?limit=50").catch(() => []),
                apiFetch<Experiment[]>("/api/genome/experiments").catch(() => []),
            ]);

            if (!mountedRef.current) return;

            if (h) setHealth(h);
            setGenes(g);
            setEvents(e);
            setExperiments(exp);
        } catch (err) {
            if (mountedRef.current) {
                setError((err as Error).message);
            }
        } finally {
            if (mountedRef.current) setLoading(false);
        }
    }, []);

    // Initial fetch
    useEffect(() => {
        mountedRef.current = true;
        fetchAll();
        return () => { mountedRef.current = false; };
    }, [fetchAll]);

    // Gene detail fetch
    const fetchGeneDetail = useCallback(async (gene: string): Promise<GeneAllele[]> => {
        return apiFetch<GeneAllele[]>(`/api/genome/genes/${encodeURIComponent(gene)}`);
    }, []);

    // Lineage fetch
    const fetchLineage = useCallback(async (gene: string, variant: string): Promise<GeneAllele[]> => {
        return apiFetch<GeneAllele[]>(
            `/api/genome/genes/${encodeURIComponent(gene)}/lineage/${encodeURIComponent(variant)}`,
        );
    }, []);

    // Temporal fitness fetch
    const fetchTemporal = useCallback(async (gene: string): Promise<TemporalEntry[]> => {
        return apiFetch<TemporalEntry[]>(`/api/genome/temporal/${encodeURIComponent(gene)}`);
    }, []);

    // Experiment detail fetch
    const fetchExperiment = useCallback(async (id: number) => {
        return apiFetch(`/api/genome/experiments/${id}`);
    }, []);

    // Rollback
    const rollbackVariant = useCallback(async (gene: string, variant: string) => {
        await apiFetch(`/api/genome/genes/${encodeURIComponent(gene)}/rollback/${encodeURIComponent(variant)}`, {
            method: "POST",
        });
        await fetchAll();
    }, [fetchAll]);

    // Splice
    const spliceVariants = useCallback(async (gene: string, variantA: string, variantB: string) => {
        const result = await apiFetch(`/api/genome/genes/${encodeURIComponent(gene)}/splice`, {
            method: "POST",
            body: { variantA, variantB },
        });
        await fetchAll();
        return result;
    }, [fetchAll]);

    // Export
    const exportGenome = useCallback(async () => {
        return apiFetch("/api/genome/export", { method: "POST" });
    }, []);

    // Import
    const importGenome = useCallback(async (data: Record<string, unknown>) => {
        const result = await apiFetch("/api/genome/import", {
            method: "POST",
            body: data,
        });
        await fetchAll();
        return result;
    }, [fetchAll]);

    // Append real-time event to feed
    const appendEvent = useCallback((event: EvolutionEvent) => {
        setEvents(prev => [event, ...prev].slice(0, 100));
    }, []);

    return {
        health,
        genes,
        events,
        experiments,
        loading,
        error,
        refresh: fetchAll,
        fetchGeneDetail,
        fetchLineage,
        fetchTemporal,
        fetchExperiment,
        rollbackVariant,
        spliceVariants,
        exportGenome,
        importGenome,
        appendEvent,
    };
}
