/**
 * LayeredGenome — Three-Layer PGA Architecture
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Implements the revolutionary Genomic Self-Evolving Prompts (PGA) system.
 *
 * Layer 0: Immutable DNA (Security & Ethics — never changes)
 * Layer 1: Operative Genes (Technical Skills — slow evolution)
 * Layer 2: Epigenomes (Preferences & Style — rapid evolution)
 */

import type { DatabaseClient } from "../db/client.js";
import type { PromptGenome } from "./prompt-genome.js";
import { eventBus } from "../events/event-bus.js";

// ─── Types ──────────────────────────────────────────────

export interface LayerAllele {
    id: number;
    layer: 0 | 1 | 2;
    gene: string;
    variant: string;
    content: string;
    fitness: number;
    sampleCount: number;
    mutationRate: "immutable" | "slow" | "fast";
    parentVariant: string | null;
    generation: number;
    status: "active" | "retired" | "immune_blocked";
    sandboxTested: boolean;
    sandboxScore: number | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface LayerConfig {
    layer: 0 | 1 | 2;
    enabled: boolean;
    mutationEnabled: boolean;
    minSamplesForMutation: number;
    mutationCooldownHours: number;
    sandboxRequired: boolean;
    immuneEnabled: boolean;
    epsilonExplore: number;
}

export interface SelectionContext {
    userId?: string;
    model?: string;
    taskType?: string;
    timeWindow?: string;
}

// Layer 0 genes (immutable)
const LAYER_0_GENES = ["security-gate", "core-identity", "ethics"];

// Layer 1 genes (operative, slow mutation)
const LAYER_1_GENES = [
    "tool-usage",
    "coding-patterns",
    "task-execution",
    "debugging-strategies",
    "file-operations",
];

// Layer 2 genes (epigenome, fast mutation)
const LAYER_2_GENES = [
    "user-preferences",
    "communication-style",
    "shortcuts",
    "temporal-patterns",
    "context-memory",
];

// ─── LayeredGenome ──────────────────────────────────────

export class LayeredGenome {
    private cache = new Map<string, LayerAllele[]>();
    private cacheExpiry = 0;
    private cacheTTL = 60_000; // 1 minute

    constructor(
        private db: DatabaseClient,
        private promptGenome: PromptGenome, // Existing genome system for compatibility
    ) {}

    /**
     * Check if PGA is enabled globally
     */
    isEnabled(): boolean {
        return process.env.PGA_ENABLED === "true";
    }

    /**
     * Select the best allele for a gene from a specific layer
     */
    async selectAllele(
        layer: 0 | 1 | 2,
        gene: string,
        context?: SelectionContext,
    ): Promise<{ content: string; variant: string } | null> {
        if (!this.isEnabled()) {
            // Fallback to existing prompt-genome system
            return this.promptGenome.selectAllele(gene, context);
        }

        // Validate gene belongs to layer
        if (!this.validateGeneLayer(layer, gene)) {
            console.warn(`[PGA] Gene "${gene}" does not belong to layer ${layer}`);
            return null;
        }

        const alleles = await this.getActiveAlleles(layer, gene);
        if (alleles.length === 0) return null;

        // For Layer 0 (immutable), always return default
        if (layer === 0) {
            const defaultAllele = alleles.find(a => a.variant === "default");
            return defaultAllele ? { content: defaultAllele.content, variant: defaultAllele.variant } : null;
        }

        // For Layer 1 & 2, use epsilon-greedy selection
        const config = await this.getLayerConfig(layer);
        const ranked = this.rankByFitness(alleles);
        const selected = this.selectByEpsilonGreedy(ranked, config.epsilonExplore);

        // Emit selection event
        eventBus.emit({
            type: "pga.allele_selected",
            userId: context?.userId || "system",
            layer,
            gene,
            variant: selected.variant,
            fitness: selected.fitness,
        } as any);

        return { content: selected.content, variant: selected.variant };
    }

    /**
     * Assemble full prompt by selecting alleles from all layers
     */
    async assemblePrompt(context?: SelectionContext): Promise<string> {
        const sections: string[] = [];

        // Layer 0: Immutable core
        for (const gene of LAYER_0_GENES) {
            const allele = await this.selectAllele(0, gene, context);
            if (allele) sections.push(allele.content);
        }

        // Layer 1: Operative genes
        for (const gene of LAYER_1_GENES) {
            const allele = await this.selectAllele(1, gene, context);
            if (allele) sections.push(allele.content);
        }

        // Layer 2: Epigenome
        for (const gene of LAYER_2_GENES) {
            const allele = await this.selectAllele(2, gene, context);
            if (allele) sections.push(allele.content);
        }

        return sections.join("\n\n---\n\n");
    }

    /**
     * Register a default allele for a gene in a specific layer
     */
    async registerDefault(layer: 0 | 1 | 2, gene: string, content: string): Promise<void> {
        if (!this.validateGeneLayer(layer, gene)) {
            throw new Error(`Gene "${gene}" does not belong to layer ${layer}`);
        }

        const mutationRate = layer === 0 ? "immutable" : layer === 1 ? "slow" : "fast";

        await this.db.query(
            `INSERT INTO prompt_layers (layer, gene, variant, content, mutation_rate, generation, status)
             VALUES ($1, $2, 'default', $3, $4, 0, 'active')
             ON CONFLICT (layer, gene, variant) DO UPDATE SET content = $3, updated_at = NOW()`,
            [layer, gene, content, mutationRate],
        );

        this.invalidateCache();
    }

    /**
     * Add a mutation (new variant) to a layer
     */
    async addMutation(
        layer: 0 | 1 | 2,
        gene: string,
        variant: string,
        content: string,
        parentVariant: string,
        sandboxScore?: number,
    ): Promise<void> {
        // Block Layer 0 mutations
        if (layer === 0) {
            await this.auditBlockedMutation(gene, "Layer 0 is immutable");
            throw new Error("Layer 0 (Immutable DNA) cannot be mutated");
        }

        const parent = (await this.getAlleles(layer, gene)).find(a => a.variant === parentVariant);
        const initialFitness = parent ? parent.fitness : 0.5;
        const generation = parent ? parent.generation + 1 : 1;
        const mutationRate = layer === 1 ? "slow" : "fast";

        await this.db.query(
            `INSERT INTO prompt_layers (layer, gene, variant, content, fitness, mutation_rate, parent_variant, generation, status, sandbox_tested, sandbox_score)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $10)
             ON CONFLICT (layer, gene, variant) DO UPDATE SET content = $4, updated_at = NOW()`,
            [layer, gene, variant, content, initialFitness, mutationRate, parentVariant, generation, sandboxScore !== undefined, sandboxScore],
        );

        this.invalidateCache();

        // Log mutation
        await this.logMutation(layer, gene, variant, "targeted", parentVariant, sandboxScore ?? null);

        // Emit mutation event
        eventBus.emit({
            type: "pga.mutation_created",
            userId: "system",
            layer,
            gene,
            variant,
            parentVariant,
            generation,
        } as any);

        console.log(`[PGA] Mutation: L${layer}/${gene}/${variant} (gen ${generation}, parent: ${parentVariant})`);
    }

    /**
     * Record performance for an allele
     */
    async recordPerformance(
        layer: 0 | 1 | 2,
        gene: string,
        variant: string,
        score: number,
        context?: SelectionContext,
    ): Promise<void> {
        // Update fitness with EMA
        await this.db.query(
            `UPDATE prompt_layers
             SET fitness = ROUND((0.9 * fitness + 0.1 * $4)::numeric, 4),
                 sample_count = sample_count + 1,
                 updated_at = NOW()
             WHERE layer = $1 AND gene = $2 AND variant = $3`,
            [layer, gene, variant, score],
        );

        this.invalidateCache();

        // Emit performance event
        eventBus.emit({
            type: "pga.performance_recorded",
            userId: context?.userId || "system",
            layer,
            gene,
            variant,
            score,
        } as any);
    }

    /**
     * Rollback a variant and restore parent
     */
    async rollbackVariant(layer: 0 | 1 | 2, gene: string, variant: string): Promise<boolean> {
        if (layer === 0) {
            console.warn("[PGA] Cannot rollback Layer 0 (immutable)");
            return false;
        }

        const alleles = await this.getAlleles(layer, gene);
        const target = alleles.find(a => a.variant === variant);
        if (!target || target.variant === "default") return false;

        // Retire variant
        await this.db.query(
            `UPDATE prompt_layers SET status = 'retired', retired_at = NOW()
             WHERE layer = $1 AND gene = $2 AND variant = $3`,
            [layer, gene, variant],
        );

        // Reactivate parent
        if (target.parentVariant) {
            await this.db.query(
                `UPDATE prompt_layers SET status = 'active'
                 WHERE layer = $1 AND gene = $2 AND variant = $3 AND status != 'active'`,
                [layer, gene, target.parentVariant],
            );
        }

        this.invalidateCache();

        await this.logMutation(layer, gene, variant, "targeted", target.parentVariant, null, "manual_rollback");

        console.log(`[PGA] Rollback: L${layer}/${gene}/${variant} → parent: ${target.parentVariant}`);
        return true;
    }

    /**
     * Get layer configuration
     */
    async getLayerConfig(layer: 0 | 1 | 2): Promise<LayerConfig> {
        const result = await this.db.query(
            `SELECT * FROM layer_config WHERE layer = $1`,
            [layer],
        );

        if (result.rows.length === 0) {
            throw new Error(`Layer ${layer} config not found`);
        }

        const row = result.rows[0];
        return {
            layer: row.layer,
            enabled: row.enabled,
            mutationEnabled: row.mutation_enabled,
            minSamplesForMutation: row.min_samples_for_mutation,
            mutationCooldownHours: row.mutation_cooldown_hours,
            sandboxRequired: row.sandbox_required,
            immuneEnabled: row.immune_enabled,
            epsilonExplore: parseFloat(row.epsilon_explore),
        };
    }

    /**
     * Get genome state for API/UI
     */
    async getGenomeState(): Promise<{
        layers: {
            [key: number]: Array<{ gene: string; variants: Array<{ variant: string; fitness: number; status: string }> }>;
        };
    }> {
        const state: any = { layers: {} };

        for (const layer of [0, 1, 2] as const) {
            const genes = this.listGenesForLayer(layer);
            const layerData = [];

            for (const gene of genes) {
                const alleles = await this.getActiveAlleles(layer, gene);
                layerData.push({
                    gene,
                    variants: alleles.map(a => ({
                        variant: a.variant,
                        fitness: a.fitness,
                        status: a.status,
                    })),
                });
            }

            state.layers[layer] = layerData;
        }

        return state;
    }

    /**
     * List all genes for a layer
     */
    listGenesForLayer(layer: 0 | 1 | 2): string[] {
        if (layer === 0) return LAYER_0_GENES;
        if (layer === 1) return LAYER_1_GENES;
        return LAYER_2_GENES;
    }

    // ─── Private Methods ────────────────────────────────────

    private validateGeneLayer(layer: 0 | 1 | 2, gene: string): boolean {
        const genes = this.listGenesForLayer(layer);
        return genes.includes(gene);
    }

    private async getActiveAlleles(layer: 0 | 1 | 2, gene: string): Promise<LayerAllele[]> {
        const all = await this.getAlleles(layer, gene);
        return all.filter(a => a.status === "active");
    }

    private async getAlleles(layer: 0 | 1 | 2, gene: string): Promise<LayerAllele[]> {
        const cacheKey = `${layer}:${gene}`;
        if (Date.now() < this.cacheExpiry && this.cache.has(cacheKey)) {
            return this.cache.get(cacheKey)!;
        }

        const result = await this.db.query(
            `SELECT * FROM prompt_layers
             WHERE layer = $1 AND gene = $2
             ORDER BY fitness DESC`,
            [layer, gene],
        );

        const alleles: LayerAllele[] = result.rows.map((r: any) => ({
            id: r.id,
            layer: r.layer,
            gene: r.gene,
            variant: r.variant,
            content: r.content,
            fitness: parseFloat(r.fitness),
            sampleCount: parseInt(r.sample_count),
            mutationRate: r.mutation_rate,
            parentVariant: r.parent_variant,
            generation: r.generation || 0,
            status: r.status || "active",
            sandboxTested: r.sandbox_tested || false,
            sandboxScore: r.sandbox_score ? parseFloat(r.sandbox_score) : null,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
        }));

        this.cache.set(cacheKey, alleles);
        this.cacheExpiry = Date.now() + this.cacheTTL;

        return alleles;
    }

    private rankByFitness(alleles: LayerAllele[]): LayerAllele[] {
        return [...alleles].sort((a, b) => b.fitness - a.fitness);
    }

    private selectByEpsilonGreedy(alleles: LayerAllele[], epsilon: number): LayerAllele {
        if (Math.random() < epsilon && alleles.length > 1) {
            // Explore: select random non-best
            const nonBest = alleles.slice(1);
            return nonBest[Math.floor(Math.random() * nonBest.length)];
        }
        // Exploit: select best
        return alleles[0];
    }

    private async logMutation(
        layer: number,
        gene: string,
        variant: string,
        mutationType: string,
        parentVariant: string | null,
        sandboxScore: number | null,
        rollbackReason?: string,
    ): Promise<void> {
        await this.db.query(
            `INSERT INTO mutation_log (layer, gene, variant, mutation_type, parent_variant, sandbox_score, rollback_reason)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [layer, gene, variant, mutationType, parentVariant, sandboxScore, rollbackReason || null],
        ).catch(() => {});
    }

    private async auditBlockedMutation(gene: string, reason: string): Promise<void> {
        await this.db.query(
            `INSERT INTO mutation_log (layer, gene, variant, mutation_type, trigger_reason, deployed)
             VALUES (0, $1, 'blocked', 'blocked', $2, FALSE)`,
            [gene, reason],
        ).catch(() => {});
    }

    private invalidateCache(): void {
        this.cacheExpiry = 0;
        this.cache.clear();
    }
}
