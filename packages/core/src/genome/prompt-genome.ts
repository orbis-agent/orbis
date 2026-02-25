/**
 * PromptGenome — Infraestructura Cognitiva Evolutiva.
 *
 * Each prompt section is a "gene" with multiple "alleles" (variants).
 * The genome evolves through 7 mechanisms:
 *
 * 1. Multi-dimensional fitness (per-model + per-task-type)
 * 2. Adaptive mutation rate (epsilon adjusts to plateau/improvement)
 * 3. Immune system (auto-rollback on sudden fitness drops)
 * 4. Gene lineage tracking (parent → child → grandchild tree)
 * 5. Cross-pollination ready (workspace-level allele sharing)
 * 6. Model drift detection (triggers exploration era on provider changes)
 * 7. Specialization tracking (contextual selection by task type)
 *
 * Selection: epsilon-greedy with contextual fitness.
 * Fitness: EMA with per-model and per-task dimensions.
 * Immune: rollback if last N scores drop > threshold.
 * Backward compatible: returns null when genome empty → file fallback.
 */

import type { DatabaseClient } from "../db/client.js";
import type { ABTestingEngine } from "./ab-testing.js";
import { eventBus } from "../events/event-bus.js";

// ─── Types ──────────────────────────────────────────────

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
    recentScores: number[];
    temporalFitness: Record<string, number>;
    splicedFrom: string[] | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface UserGenomeOverride {
    id: number;
    userId: string;
    gene: string;
    preferredVariant: string | null;
    customEpsilon: number | null;
    customStrategy: string | null;
    enabled: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface GenomeConfig {
    enabled: boolean;
    selectionStrategy: "best" | "weighted_random" | "epsilon_greedy";
    epsilonExplore: number;
    minSamples: number;
    /** Number of recent scores to track for immune system */
    immuneWindowSize: number;
    /** Fitness drop threshold to trigger immune rollback (e.g., 0.2 = 20%) */
    immuneDropThreshold: number;
    /** Minimum epsilon floor (adaptive won't go below this) */
    epsilonMin: number;
    /** Maximum epsilon ceiling (adaptive won't go above this) */
    epsilonMax: number;
    /** Epsilon in exploration era (triggered by model drift) */
    epsilonDrift: number;
}

export interface GenomeSelectionContext {
    model?: string;
    taskType?: string;
    userId?: string;
    timeWindow?: string;
}

/** Time windows for temporal fitness tracking */
export type TimeWindow = "morning" | "afternoon" | "evening" | "night" | "weekday" | "weekend";

export function getCurrentTimeWindows(): TimeWindow[] {
    const now = new Date();
    const hour = now.getHours();
    const day = now.getDay();
    const windows: TimeWindow[] = [];

    if (hour >= 6 && hour < 12) windows.push("morning");
    else if (hour >= 12 && hour < 18) windows.push("afternoon");
    else if (hour >= 18 && hour < 22) windows.push("evening");
    else windows.push("night");

    windows.push(day >= 1 && day <= 5 ? "weekday" : "weekend");
    return windows;
}

/** Tracks which allele is active per gene for the current request */
export type ActiveAlleles = Map<string, string>;

/** Stats about genome health */
export interface GenomeHealth {
    geneCount: number;
    variantCount: number;
    avgFitness: number;
    adaptiveEpsilon: number;
    model: string;
    explorationEra: boolean;
}

// ─── Constants ──────────────────────────────────────────

const DEFAULT_CONFIG: GenomeConfig = {
    enabled: false,
    selectionStrategy: "epsilon_greedy",
    epsilonExplore: 0.1,
    minSamples: 5,
    immuneWindowSize: 5,
    immuneDropThreshold: 0.2,
    epsilonMin: 0.05,
    epsilonMax: 0.5,
    epsilonDrift: 0.4,
};

const CACHE_TTL = 60_000; // 1 minute
const MAX_RECENT_SCORES = 10;
const DRIFT_CHECK_INTERVAL = 300_000; // 5 minutes
const PLATEAU_WINDOW = 20; // evaluations to detect plateau

// ─── PromptGenome ───────────────────────────────────────

export class PromptGenome {
    private config: GenomeConfig;
    private cache = new Map<string, GeneAllele[]>();
    private cacheExpiry = 0;

    /** Adaptive epsilon — adjusts based on fitness trends */
    private adaptiveEpsilon: number;

    /** Model drift: true = exploration era active */
    private explorationEra = false;
    private explorationEraEnd = 0;

    /** Last known model for drift detection */
    private lastModel: string | null = null;
    private lastDriftCheck = 0;

    /** A/B testing engine (optional, set after construction) */
    private abTesting: ABTestingEngine | null = null;

    constructor(
        private db: DatabaseClient,
        config?: Partial<GenomeConfig>,
    ) {
        this.config = { ...DEFAULT_CONFIG, ...config };
        this.adaptiveEpsilon = this.config.epsilonExplore;
    }

    /** Set the A/B testing engine (called from server.ts after construction) */
    setABTesting(engine: ABTestingEngine): void {
        this.abTesting = engine;
    }

    /** Get the A/B testing engine */
    getABTesting(): ABTestingEngine | null {
        return this.abTesting;
    }

    isEnabled(): boolean {
        return this.config.enabled;
    }

    // ─── Selection ──────────────────────────────────────

    /**
     * Select the best allele for a gene, considering model + task context.
     * Returns null if genome has no entries (backward compat → file fallback).
     */
    async selectAllele(
        gene: string,
        context?: GenomeSelectionContext,
    ): Promise<{ content: string; variant: string } | null> {
        if (!this.config.enabled) return null;

        // Detect model drift
        if (context?.model) {
            await this.checkModelDrift(context.model);
        }

        // Check per-user overrides
        if (context?.userId) {
            const override = await this.getUserOverrideForGene(context.userId, gene);
            if (override) {
                if (!override.enabled) return null; // User disabled genome for this gene
                if (override.preferredVariant) {
                    // User pinned a specific variant
                    const alleles = await this.getAlleles(gene);
                    const pinned = alleles.find(a => a.variant === override.preferredVariant);
                    if (pinned) {
                        this.emitSelection(gene, pinned.variant, pinned.fitness, context);
                        return { content: pinned.content, variant: pinned.variant };
                    }
                }
            }
        }

        const alleles = await this.getActiveAlleles(gene);
        if (alleles.length === 0) return null;

        // Filter eligible (enough samples or default)
        const eligible = alleles.filter(
            a => a.isDefault || a.sampleCount >= this.config.minSamples,
        );

        if (eligible.length === 0) {
            const def = alleles.find(a => a.isDefault);
            return def ? { content: def.content, variant: def.variant } : null;
        }

        // Get user-specific epsilon if set
        let effectiveEpsilon = this.adaptiveEpsilon;
        if (context?.userId) {
            const override = await this.getUserOverrideForGene(context.userId, gene);
            if (override?.customEpsilon != null) {
                effectiveEpsilon = override.customEpsilon;
            }
        }

        // Rank by contextual fitness
        const ranked = this.rankByContextualFitness(eligible, context);
        const selected = this.selectByStrategy(ranked, effectiveEpsilon);

        // Log selection event (non-blocking)
        const fitness = this.getContextualFitness(selected, context);
        this.logEvolution(gene, selected.variant, "selection", {
            model: context?.model,
            taskType: context?.taskType,
            userId: context?.userId,
            fitness,
            strategy: this.explorationEra ? "exploration_era" : this.config.selectionStrategy,
        }).catch(() => {});

        // Emit event
        this.emitSelection(gene, selected.variant, fitness, context);

        return { content: selected.content, variant: selected.variant };
    }

    /** Emit allele selection event */
    private emitSelection(gene: string, variant: string, fitness: number, context?: GenomeSelectionContext): void {
        eventBus.emit({
            type: "genome.allele_selected",
            userId: context?.userId || "system",
            gene,
            variant,
            fitness,
        } as any);
    }

    // ─── Performance Recording ──────────────────────────

    /**
     * Record a performance observation with multi-dimensional tracking.
     * Updates global fitness (EMA), model-specific fitness, and task-type fitness.
     * Triggers immune check and adaptive epsilon adjustment.
     */
    async recordPerformance(
        gene: string,
        variant: string,
        score: number,
        context?: GenomeSelectionContext,
    ): Promise<void> {
        if (!this.config.enabled) return;

        try {
            // Get current allele state
            const alleles = await this.getAlleles(gene);
            const allele = alleles.find(a => a.variant === variant);
            if (!allele) return;

            // Update recent scores window
            const recentScores = [...allele.recentScores, score].slice(-MAX_RECENT_SCORES);

            // Build model fitness update
            const modelFitness = { ...allele.modelFitness };
            if (context?.model) {
                const prev = modelFitness[context.model] ?? 0.5;
                modelFitness[context.model] = Math.round((0.9 * prev + 0.1 * score) * 10000) / 10000;
            }

            // Build task fitness update
            const taskFitness = { ...allele.taskFitness };
            if (context?.taskType) {
                const prev = taskFitness[context.taskType] ?? 0.5;
                taskFitness[context.taskType] = Math.round((0.9 * prev + 0.1 * score) * 10000) / 10000;
            }

            // Build temporal fitness update
            const temporalFitness = { ...allele.temporalFitness };
            const windows = getCurrentTimeWindows();
            for (const w of windows) {
                const prev = temporalFitness[w] ?? 0.5;
                temporalFitness[w] = Math.round((0.9 * prev + 0.1 * score) * 10000) / 10000;
            }

            // Global EMA fitness update + temporal
            await this.db.query(
                `UPDATE prompt_genome
                 SET fitness = ROUND((0.9 * fitness + 0.1 * $3)::numeric, 4),
                     sample_count = sample_count + 1,
                     model_fitness = $4::jsonb,
                     task_fitness = $5::jsonb,
                     recent_scores = $6::jsonb,
                     temporal_fitness = $7::jsonb,
                     updated_at = NOW()
                 WHERE gene = $1 AND variant = $2`,
                [gene, variant, score, JSON.stringify(modelFitness), JSON.stringify(taskFitness), JSON.stringify(recentScores), JSON.stringify(temporalFitness)],
            );

            this.invalidateCache();

            // Emit performance event
            const newFitness = Math.round((0.9 * allele.fitness + 0.1 * score) * 10000) / 10000;
            eventBus.emit({
                type: "genome.performance_recorded",
                userId: context?.userId || "system",
                gene,
                variant,
                score,
                fitness: newFitness,
            } as any);

            // Fire-and-forget: record A/B observation
            if (this.abTesting) {
                this.abTesting.recordObservation(gene, variant, score, context?.model, context?.taskType)
                    .catch(() => {});
            }

            // Immune system check (fire-and-forget)
            this.checkImmune(gene, variant, recentScores, allele.fitness).catch(() => {});

            // Adaptive epsilon adjustment (periodic)
            if (allele.sampleCount % 5 === 0) {
                this.adjustEpsilon(gene).catch(() => {});
            }
        } catch (err) {
            console.warn("[GENOME] recordPerformance failed:", (err as Error).message);
        }
    }

    // ─── Mutation ───────────────────────────────────────

    /**
     * Register the default (file-based) allele for a gene.
     * Called once per gene on first use to seed the genome.
     */
    async registerDefault(gene: string, content: string): Promise<void> {
        if (!this.config.enabled) return;

        await this.db.query(
            `INSERT INTO prompt_genome (gene, variant, content, fitness, sample_count, is_default, generation, status)
             VALUES ($1, 'default', $2, 0.5000, 0, true, 0, 'active')
             ON CONFLICT (gene, variant) DO NOTHING`,
            [gene, content],
        ).catch(() => {});

        this.invalidateCache();
    }

    /**
     * Add a new variant (mutation) generated by MetaCognition/GenomeMutator.
     * Inherits parent's fitness and increments generation.
     */
    async addMutation(
        gene: string,
        variant: string,
        content: string,
        parentVariant: string,
    ): Promise<void> {
        if (!this.config.enabled) return;

        const parent = (await this.getAlleles(gene)).find(a => a.variant === parentVariant);
        const initialFitness = parent ? parent.fitness : 0.5;
        const generation = parent ? parent.generation + 1 : 1;

        await this.db.query(
            `INSERT INTO prompt_genome (gene, variant, content, fitness, sample_count, is_default, parent_variant, generation, status)
             VALUES ($1, $2, $3, $4, 0, false, $5, $6, 'active')
             ON CONFLICT (gene, variant) DO UPDATE SET content = $3, updated_at = NOW()`,
            [gene, variant, content, initialFitness, parentVariant, generation],
        ).catch(() => {});

        this.invalidateCache();

        // Log evolution
        await this.logEvolution(gene, variant, "mutation", {
            parentVariant,
            parentFitness: parent?.fitness,
            generation,
        }).catch(() => {});

        // Emit mutation event
        eventBus.emit({
            type: "genome.mutation_created",
            userId: "system",
            gene,
            variant,
            parentVariant,
            generation,
        } as any);

        console.log(`[GENOME] Mutation: ${gene}/${variant} (gen ${generation}, parent: ${parentVariant}, fitness: ${initialFitness})`);
    }

    // ─── Immune System ──────────────────────────────────

    /**
     * Check if a variant should be rolled back due to sudden fitness drop.
     * If the last N scores show a drop > threshold compared to the parent,
     * retire the variant and restore the parent.
     */
    private async checkImmune(
        gene: string,
        variant: string,
        recentScores: number[],
        currentFitness: number,
    ): Promise<void> {
        if (variant === "default") return; // Never retire the default
        if (recentScores.length < this.config.immuneWindowSize) return;

        const window = recentScores.slice(-this.config.immuneWindowSize);
        const windowAvg = window.reduce((s, v) => s + v, 0) / window.length;

        // Check: is the recent window significantly worse than the overall fitness?
        const drop = currentFitness - windowAvg;

        if (drop > this.config.immuneDropThreshold) {
            // Immune triggered — retire this variant
            await this.db.query(
                `UPDATE prompt_genome SET status = 'immune_blocked', retired_at = NOW()
                 WHERE gene = $1 AND variant = $2`,
                [gene, variant],
            );

            this.invalidateCache();

            await this.logEvolution(gene, variant, "immune_block", {
                windowAvg,
                currentFitness,
                drop,
                recentScores: window,
            }).catch(() => {});

            // Emit immune block event
            eventBus.emit({
                type: "genome.immune_block",
                userId: "system",
                gene,
                variant,
                drop,
            } as any);

            console.log(`[GENOME] IMMUNE: Retired ${gene}/${variant} (drop: ${drop.toFixed(3)}, avg: ${windowAvg.toFixed(3)} vs fitness: ${currentFitness.toFixed(3)})`);
        }
    }

    // ─── Adaptive Epsilon ───────────────────────────────

    /**
     * Adjust epsilon based on fitness trend:
     * - Plateau detected → increase epsilon (explore more)
     * - Improving → decrease epsilon (exploit more)
     * - Exploration era (model drift) → override to high epsilon
     */
    private async adjustEpsilon(gene: string): Promise<void> {
        // If in exploration era, use fixed high epsilon
        if (this.explorationEra && Date.now() < this.explorationEraEnd) {
            this.adaptiveEpsilon = this.config.epsilonDrift;
            return;
        }
        if (this.explorationEra && Date.now() >= this.explorationEraEnd) {
            this.explorationEra = false;
        }

        try {
            // Get recent evaluation scores across all variants of this gene
            const result = await this.db.query(
                `SELECT recent_scores FROM prompt_genome
                 WHERE gene = $1 AND status = 'active'
                 ORDER BY fitness DESC LIMIT 3`,
                [gene],
            );

            const allScores: number[] = [];
            for (const row of result.rows) {
                const scores = (row.recent_scores || []) as number[];
                allScores.push(...scores);
            }

            if (allScores.length < PLATEAU_WINDOW) return;

            // Split into halves and compare
            const mid = Math.floor(allScores.length / 2);
            const firstHalf = allScores.slice(0, mid);
            const secondHalf = allScores.slice(mid);
            const avgFirst = firstHalf.reduce((s, v) => s + v, 0) / firstHalf.length;
            const avgSecond = secondHalf.reduce((s, v) => s + v, 0) / secondHalf.length;
            const improvement = avgSecond - avgFirst;

            if (Math.abs(improvement) < 0.02) {
                // Plateau — increase epsilon to explore
                this.adaptiveEpsilon = Math.min(
                    this.adaptiveEpsilon + 0.02,
                    this.config.epsilonMax,
                );
            } else if (improvement > 0.05) {
                // Improving — decrease epsilon to exploit
                this.adaptiveEpsilon = Math.max(
                    this.adaptiveEpsilon - 0.01,
                    this.config.epsilonMin,
                );
            }
        } catch { /* ignore */ }
    }

    // ─── Model Drift Detection ──────────────────────────

    /**
     * Detect when the LLM provider/model changes and trigger exploration era.
     * Also checks for sudden global fitness drops (model update).
     */
    private async checkModelDrift(currentModel: string): Promise<void> {
        const now = Date.now();
        if (now - this.lastDriftCheck < DRIFT_CHECK_INTERVAL) return;
        this.lastDriftCheck = now;

        // Provider/model change detected
        if (this.lastModel && this.lastModel !== currentModel) {
            console.log(`[GENOME] MODEL DRIFT: ${this.lastModel} → ${currentModel}. Entering exploration era.`);

            this.explorationEra = true;
            this.explorationEraEnd = now + 30 * 60_000; // 30 min exploration era
            this.adaptiveEpsilon = this.config.epsilonDrift;

            await this.logEvolution("*", "*", "model_drift", {
                previousModel: this.lastModel,
                currentModel,
                explorationEraDurationMin: 30,
            }).catch(() => {});

            // Emit model drift event
            eventBus.emit({
                type: "genome.model_drift",
                userId: "system",
                previousModel: this.lastModel,
                currentModel,
            } as any);

            // Snapshot current health for comparison
            await this.snapshotHealth(currentModel).catch(() => {});
        }

        this.lastModel = currentModel;

        // Also check for sudden fitness drops (model update without name change)
        await this.checkFitnessDrop(currentModel).catch(() => {});
    }

    /**
     * Check if global fitness has dropped significantly (possible silent model update).
     */
    private async checkFitnessDrop(model: string): Promise<void> {
        try {
            const latest = await this.db.query(
                `SELECT avg_fitness FROM genome_health
                 WHERE model = $1 ORDER BY snapshot_at DESC LIMIT 1`,
                [model],
            );

            if (latest.rows.length === 0) {
                await this.snapshotHealth(model);
                return;
            }

            const previousAvg = parseFloat(latest.rows[0].avg_fitness);
            const currentAvg = await this.getCurrentAvgFitness();

            if (currentAvg > 0 && previousAvg > 0) {
                const drop = previousAvg - currentAvg;
                if (drop > 0.15 && !this.explorationEra) {
                    console.log(`[GENOME] FITNESS DROP: ${drop.toFixed(3)} (${previousAvg.toFixed(3)} → ${currentAvg.toFixed(3)}). Entering exploration era.`);
                    this.explorationEra = true;
                    this.explorationEraEnd = Date.now() + 20 * 60_000;
                    this.adaptiveEpsilon = this.config.epsilonDrift;

                    await this.logEvolution("*", "*", "model_drift", {
                        type: "fitness_drop",
                        previousAvg,
                        currentAvg,
                        drop,
                    }).catch(() => {});
                }
            }

            // Periodic health snapshot
            await this.snapshotHealth(model);
        } catch { /* ignore */ }
    }

    // ─── Contextual Fitness Ranking ─────────────────────

    /**
     * Rank alleles by contextual fitness.
     * Priority: task-specific > model-specific > global.
     */
    private rankByContextualFitness(
        alleles: GeneAllele[],
        context?: GenomeSelectionContext,
    ): GeneAllele[] {
        return [...alleles].sort((a, b) => {
            const fitA = this.getContextualFitness(a, context);
            const fitB = this.getContextualFitness(b, context);
            return fitB - fitA;
        });
    }

    /**
     * Get the most specific fitness for an allele.
     * Task-specific > model-specific > global (with blending).
     */
    private getContextualFitness(allele: GeneAllele, context?: GenomeSelectionContext): number {
        let fitness = allele.fitness;
        let specificity = 0;

        // Model-specific fitness (blend with global)
        if (context?.model && allele.modelFitness[context.model] !== undefined) {
            const modelFit = allele.modelFitness[context.model];
            fitness = 0.6 * modelFit + 0.4 * allele.fitness; // Model-weighted blend
            specificity = 1;
        }

        // Task-specific fitness (highest priority)
        if (context?.taskType && allele.taskFitness[context.taskType] !== undefined) {
            const taskFit = allele.taskFitness[context.taskType];
            if (specificity > 0) {
                // Both model + task available: blend all three
                fitness = 0.5 * taskFit + 0.3 * (allele.modelFitness[context.model!] ?? allele.fitness) + 0.2 * allele.fitness;
            } else {
                fitness = 0.6 * taskFit + 0.4 * allele.fitness;
            }
        }

        // Temporal fitness bonus (10% weight from current time windows)
        const windows = getCurrentTimeWindows();
        let temporalSum = 0;
        let temporalCount = 0;
        for (const w of windows) {
            if (allele.temporalFitness?.[w] !== undefined) {
                temporalSum += allele.temporalFitness[w];
                temporalCount++;
            }
        }
        if (temporalCount > 0) {
            const temporalAvg = temporalSum / temporalCount;
            fitness = 0.9 * fitness + 0.1 * temporalAvg;
        }

        return fitness;
    }

    // ─── Selection Strategy ─────────────────────────────

    private selectByStrategy(alleles: GeneAllele[], epsilonOverride?: number): GeneAllele {
        const epsilon = epsilonOverride ?? (this.explorationEra
            ? this.config.epsilonDrift
            : this.adaptiveEpsilon);

        switch (this.config.selectionStrategy) {
            case "best":
                return alleles[0];

            case "weighted_random": {
                const totalFitness = alleles.reduce((sum, a) => sum + a.fitness, 0);
                if (totalFitness === 0) return alleles[0];

                let random = Math.random() * totalFitness;
                for (const allele of alleles) {
                    random -= allele.fitness;
                    if (random <= 0) return allele;
                }
                return alleles[alleles.length - 1];
            }

            case "epsilon_greedy": {
                if (Math.random() < epsilon && alleles.length > 1) {
                    const nonBest = alleles.slice(1);
                    return nonBest[Math.floor(Math.random() * nonBest.length)];
                }
                return alleles[0];
            }

            default:
                return alleles[0];
        }
    }

    // ─── Lineage ────────────────────────────────────────

    /**
     * Get the full lineage (ancestry tree) for a variant.
     * Returns array from oldest ancestor to the target variant.
     */
    async getLineage(gene: string, variant: string): Promise<GeneAllele[]> {
        const allAlleles = await this.getAlleles(gene);
        const lineage: GeneAllele[] = [];
        let current = allAlleles.find(a => a.variant === variant);

        while (current) {
            lineage.unshift(current);
            if (!current.parentVariant) break;
            current = allAlleles.find(a => a.variant === current!.parentVariant);
        }

        return lineage;
    }

    // ─── Health & Stats ─────────────────────────────────

    /** Get current genome health stats */
    async getHealth(model?: string): Promise<GenomeHealth> {
        const avgFitness = await this.getCurrentAvgFitness();
        const genes = await this.listGenes();

        let variantCount = 0;
        for (const gene of genes) {
            const alleles = await this.getActiveAlleles(gene);
            variantCount += alleles.length;
        }

        return {
            geneCount: genes.length,
            variantCount,
            avgFitness,
            adaptiveEpsilon: this.adaptiveEpsilon,
            model: model || this.lastModel || "unknown",
            explorationEra: this.explorationEra,
        };
    }

    /** Get adaptive epsilon value (for external monitoring) */
    getAdaptiveEpsilon(): number {
        return this.adaptiveEpsilon;
    }

    /** Check if in exploration era */
    isExplorationEra(): boolean {
        return this.explorationEra && Date.now() < this.explorationEraEnd;
    }

    // ─── List & Query ───────────────────────────────────

    async listAlleles(gene: string): Promise<GeneAllele[]> {
        return this.getAlleles(gene);
    }

    async listGenes(): Promise<string[]> {
        const result = await this.db.query(
            `SELECT DISTINCT gene FROM prompt_genome ORDER BY gene`,
        );
        return result.rows.map((r: any) => r.gene);
    }

    clearCache(): void {
        this.cache.clear();
        this.cacheExpiry = 0;
    }

    // ─── Rollback ────────────────────────────────────────

    /**
     * Rollback: retire a variant and reactivate its parent.
     * Returns true if rollback succeeded.
     */
    async rollbackVariant(gene: string, variant: string): Promise<boolean> {
        const alleles = await this.getAlleles(gene);
        const target = alleles.find(a => a.variant === variant);
        if (!target || target.isDefault) return false;

        // Retire the target variant
        await this.db.query(
            `UPDATE prompt_genome SET status = 'retired', retired_at = NOW()
             WHERE gene = $1 AND variant = $2`,
            [gene, variant],
        );

        // Reactivate parent if it was retired
        if (target.parentVariant) {
            await this.db.query(
                `UPDATE prompt_genome SET status = 'active'
                 WHERE gene = $1 AND variant = $2 AND status != 'active'`,
                [gene, target.parentVariant],
            );
        }

        this.invalidateCache();

        await this.logEvolution(gene, variant, "rollback", {
            parentVariant: target.parentVariant,
        }).catch(() => {});

        console.log(`[GENOME] Rollback: ${gene}/${variant} → parent: ${target.parentVariant}`);
        return true;
    }

    // ─── Splice Support ──────────────────────────────────

    /**
     * Add a spliced variant (created by GeneSplicer).
     */
    async addSplice(
        gene: string,
        variant: string,
        content: string,
        parentVariants: [string, string],
        initialFitness: number,
        generation: number,
    ): Promise<void> {
        if (!this.config.enabled) return;

        await this.db.query(
            `INSERT INTO prompt_genome (gene, variant, content, fitness, sample_count, is_default, parent_variant, generation, status, spliced_from)
             VALUES ($1, $2, $3, $4, 0, false, $5, $6, 'active', $7)
             ON CONFLICT (gene, variant) DO UPDATE SET content = $3, updated_at = NOW()`,
            [gene, variant, content, initialFitness, parentVariants[0], generation, parentVariants],
        ).catch(() => {});

        this.invalidateCache();

        await this.logEvolution(gene, variant, "splice", {
            parents: parentVariants,
            initialFitness,
            generation,
        }).catch(() => {});

        // Emit splice event
        eventBus.emit({
            type: "genome.splice_created",
            userId: "system",
            gene,
            variant,
            parents: parentVariants,
        } as any);

        console.log(`[GENOME] Splice: ${gene}/${variant} from [${parentVariants.join(", ")}]`);
    }

    // ─── Export / Import ─────────────────────────────────

    /**
     * Export the full genome state as a JSON-serializable object.
     * Useful for backup, migration, or sharing genomes across instances.
     */
    async exportState(): Promise<Record<string, unknown>> {
        const genes = await this.listGenes();
        const geneData: Record<string, GeneAllele[]> = {};

        for (const gene of genes) {
            geneData[gene] = await this.getAlleles(gene);
        }

        return {
            version: 1,
            exportedAt: new Date().toISOString(),
            config: this.config,
            adaptiveEpsilon: this.adaptiveEpsilon,
            explorationEra: this.explorationEra,
            genes: geneData,
        };
    }

    /**
     * Import genome state from an exported JSON blob.
     * Merges with existing data (doesn't delete genes not in the import).
     */
    async importState(data: Record<string, unknown>): Promise<{ imported: number; skipped: number }> {
        const genes = data.genes as Record<string, GeneAllele[]> | undefined;
        if (!genes) return { imported: 0, skipped: 0 };

        let imported = 0;
        let skipped = 0;

        for (const [gene, alleles] of Object.entries(genes)) {
            for (const allele of alleles) {
                try {
                    await this.db.query(
                        `INSERT INTO prompt_genome (gene, variant, content, fitness, sample_count, is_default, parent_variant, generation, status, model_fitness, task_fitness, recent_scores, temporal_fitness, spliced_from)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14)
                         ON CONFLICT (gene, variant) DO NOTHING`,
                        [
                            gene, allele.variant, allele.content, allele.fitness,
                            allele.sampleCount, allele.isDefault, allele.parentVariant,
                            allele.generation, allele.status,
                            JSON.stringify(allele.modelFitness || {}),
                            JSON.stringify(allele.taskFitness || {}),
                            JSON.stringify(allele.recentScores || []),
                            JSON.stringify(allele.temporalFitness || {}),
                            allele.splicedFrom || null,
                        ],
                    );
                    imported++;
                } catch {
                    skipped++;
                }
            }
        }

        this.invalidateCache();
        console.log(`[GENOME] Import: ${imported} alleles imported, ${skipped} skipped`);
        return { imported, skipped };
    }

    // ─── Per-User Overrides ──────────────────────────────

    async getUserOverrides(userId: string): Promise<UserGenomeOverride[]> {
        const result = await this.db.query(
            `SELECT * FROM user_genome_overrides WHERE user_id = $1 ORDER BY gene`,
            [userId],
        );
        return result.rows.map(this.mapUserOverride);
    }

    async setUserOverride(
        userId: string,
        gene: string,
        override: { preferredVariant?: string | null; customEpsilon?: number | null; customStrategy?: string | null; enabled?: boolean },
    ): Promise<void> {
        await this.db.query(
            `INSERT INTO user_genome_overrides (user_id, gene, preferred_variant, custom_epsilon, custom_strategy, enabled)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (user_id, gene) DO UPDATE SET
                preferred_variant = COALESCE($3, user_genome_overrides.preferred_variant),
                custom_epsilon = COALESCE($4, user_genome_overrides.custom_epsilon),
                custom_strategy = COALESCE($5, user_genome_overrides.custom_strategy),
                enabled = COALESCE($6, user_genome_overrides.enabled),
                updated_at = NOW()`,
            [
                userId, gene,
                override.preferredVariant ?? null,
                override.customEpsilon ?? null,
                override.customStrategy ?? null,
                override.enabled ?? true,
            ],
        );
    }

    async deleteUserOverride(userId: string, gene: string): Promise<void> {
        await this.db.query(
            `DELETE FROM user_genome_overrides WHERE user_id = $1 AND gene = $2`,
            [userId, gene],
        );
    }

    // ─── Temporal Fitness Query ──────────────────────────

    /**
     * Get temporal fitness heatmap data for a gene.
     * Returns all variants' temporal fitness for dashboard visualization.
     */
    async getTemporalFitness(gene: string): Promise<{ variant: string; windows: Record<string, number> }[]> {
        const alleles = await this.getAlleles(gene);
        return alleles
            .filter(a => a.status === "active" && Object.keys(a.temporalFitness).length > 0)
            .map(a => ({
                variant: a.variant,
                windows: a.temporalFitness,
            }));
    }

    // ─── Private Helpers ────────────────────────────────

    /** Get a user's override for a specific gene */
    private async getUserOverrideForGene(userId: string, gene: string): Promise<UserGenomeOverride | null> {
        try {
            const result = await this.db.query(
                `SELECT * FROM user_genome_overrides WHERE user_id = $1 AND gene = $2`,
                [userId, gene],
            );
            return result.rows.length > 0 ? this.mapUserOverride(result.rows[0]) : null;
        } catch {
            return null;
        }
    }

    private mapUserOverride(row: any): UserGenomeOverride {
        return {
            id: row.id,
            userId: row.user_id,
            gene: row.gene,
            preferredVariant: row.preferred_variant,
            customEpsilon: row.custom_epsilon ? parseFloat(row.custom_epsilon) : null,
            customStrategy: row.custom_strategy,
            enabled: row.enabled,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        };
    }

    /** Get only active alleles for a gene */
    private async getActiveAlleles(gene: string): Promise<GeneAllele[]> {
        const all = await this.getAlleles(gene);
        return all.filter(a => a.status === "active");
    }

    /** Get all alleles for a gene (cached) */
    private async getAlleles(gene: string): Promise<GeneAllele[]> {
        if (Date.now() < this.cacheExpiry && this.cache.has(gene)) {
            return this.cache.get(gene)!;
        }

        const result = await this.db.query(
            `SELECT id, gene, variant, content, fitness, sample_count,
                    is_default, parent_variant, generation, status,
                    model_fitness, task_fitness, recent_scores,
                    temporal_fitness, spliced_from,
                    created_at, updated_at
             FROM prompt_genome
             WHERE gene = $1
             ORDER BY fitness DESC`,
            [gene],
        );

        const alleles: GeneAllele[] = result.rows.map((r: any) => ({
            id: r.id,
            gene: r.gene,
            variant: r.variant,
            content: r.content,
            fitness: parseFloat(r.fitness),
            sampleCount: parseInt(r.sample_count),
            isDefault: r.is_default,
            parentVariant: r.parent_variant,
            generation: r.generation || 0,
            status: r.status || "active",
            modelFitness: r.model_fitness || {},
            taskFitness: r.task_fitness || {},
            recentScores: r.recent_scores || [],
            temporalFitness: r.temporal_fitness || {},
            splicedFrom: r.spliced_from || null,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
        }));

        this.cache.set(gene, alleles);
        this.cacheExpiry = Date.now() + CACHE_TTL;

        return alleles;
    }

    private async getCurrentAvgFitness(): Promise<number> {
        try {
            const result = await this.db.query(
                `SELECT AVG(fitness) as avg_fitness FROM prompt_genome WHERE status = 'active'`,
            );
            return parseFloat(result.rows[0]?.avg_fitness) || 0;
        } catch {
            return 0;
        }
    }

    private async snapshotHealth(model: string): Promise<void> {
        try {
            const health = await this.getHealth(model);
            await this.db.query(
                `INSERT INTO genome_health (model, avg_fitness, gene_count, variant_count, exploration_rate)
                 VALUES ($1, $2, $3, $4, $5)`,
                [model, health.avgFitness, health.geneCount, health.variantCount, health.adaptiveEpsilon],
            );
        } catch { /* ignore */ }
    }

    private async logEvolution(
        gene: string,
        variant: string,
        eventType: string,
        details: Record<string, unknown>,
    ): Promise<void> {
        await this.db.query(
            `INSERT INTO genome_evolution_log (gene, variant, event_type, model, task_type, details)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                gene, variant, eventType,
                (details.model as string) || null,
                (details.taskType as string) || null,
                JSON.stringify(details),
            ],
        ).catch(() => {});
    }

    private invalidateCache(): void {
        this.cacheExpiry = 0;
    }
}
