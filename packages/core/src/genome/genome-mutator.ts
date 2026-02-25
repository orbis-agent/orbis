/**
 * GenomeMutator — Evolutionary prompt variant generator.
 *
 * Called by MetaCognition after generating insights. Identifies
 * underperforming genes and generates improved variants (mutations).
 *
 * Enhanced capabilities:
 * - Adaptive mutation threshold (gene-level, adjusts to genome health)
 * - Targeted mutations (failure-driven) vs exploratory mutations (random improvement)
 * - Cross-pollination ready (accepts external allele candidates)
 * - Lineage-aware: avoids re-mutating recently mutated genes
 *
 * Constraints:
 * - Max 3 mutations per analysis cycle (prevent prompt drift)
 * - Cooldown: genes mutated in last 2 hours are skipped
 * - New variants inherit parent's fitness
 */

import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { PromptGenome, GeneAllele } from "./prompt-genome.js";
import type { MetaInsight } from "../cognition/metacognition.js";
import type { GeneSplicer } from "./gene-splicer.js";
import { loadPromptTemplate } from "../prompts/template.js";

/** Max mutations per analysis cycle */
const MAX_MUTATIONS_PER_CYCLE = 3;

/** Cooldown period — don't re-mutate a gene within this window */
const MUTATION_COOLDOWN_MS = 2 * 60 * 60_000; // 2 hours

/** Default threshold — only mutate genes below this fitness */
const BASE_MUTATION_THRESHOLD = 0.7;

/** Internal type for mutation candidates */
interface MutationCandidate {
    gene: string;
    bestAllele: GeneAllele;
    alleles: GeneAllele[];
    strategy: "targeted" | "exploratory";
    urgency: number;
}

export class GenomeMutator {
    private splicer: GeneSplicer | null = null;

    constructor(
        private provider: LLMProvider,
        private genome: PromptGenome,
    ) {}

    /** Set the gene splicer (called from server.ts after construction) */
    setSplicer(splicer: GeneSplicer): void {
        this.splicer = splicer;
    }

    /**
     * Generate mutations for underperforming genes based on MetaCognition insights.
     * Supports two mutation strategies:
     * - Targeted: mutations driven by specific failure patterns
     * - Exploratory: small improvements to genes approaching a plateau
     */
    async mutate(insights: MetaInsight[]): Promise<{ gene: string; variant: string }[]> {
        if (!this.genome.isEnabled()) return [];

        const mutations: { gene: string; variant: string }[] = [];

        const genes = await this.genome.listGenes();
        if (genes.length === 0) return [];

        // Gather candidates: underperforming + plateaued genes
        const candidates: MutationCandidate[] = [];

        for (const gene of genes) {
            const alleles = await this.genome.listAlleles(gene);
            const active = alleles.filter(a => a.status === "active");
            if (active.length === 0) continue;

            const best = active[0]; // Sorted by fitness DESC

            // Skip recently mutated genes (cooldown)
            const recentMutation = active.find(a =>
                !a.isDefault &&
                a.createdAt &&
                (Date.now() - new Date(a.createdAt).getTime()) < MUTATION_COOLDOWN_MS,
            );
            if (recentMutation) continue;

            // Adaptive threshold: lower for genes with many variants (already explored)
            const threshold = this.adaptiveThreshold(active);

            if (best.fitness < threshold) {
                candidates.push({
                    gene,
                    bestAllele: best,
                    alleles: active,
                    strategy: "targeted",
                    urgency: threshold - best.fitness,
                });
            } else if (this.isPlateaued(best)) {
                // Gene is performing OK but plateaued — exploratory mutation
                candidates.push({
                    gene,
                    bestAllele: best,
                    alleles: active,
                    strategy: "exploratory",
                    urgency: 0.1,
                });
            }
        }

        if (candidates.length === 0) return [];

        // Sort by urgency (targeted first, then worst fitness)
        candidates.sort((a, b) => {
            if (a.strategy !== b.strategy) {
                return a.strategy === "targeted" ? -1 : 1;
            }
            return b.urgency - a.urgency;
        });

        // Map insights to failure patterns
        const failurePatterns = insights
            .map(i => `- [${i.priority}] ${i.pattern}: ${i.recommendation}`)
            .join("\n");

        // Mutate top candidates
        const toMutate = candidates.slice(0, MAX_MUTATIONS_PER_CYCLE);

        for (const candidate of toMutate) {
            try {
                const newContent = candidate.strategy === "targeted"
                    ? await this.mutateTargeted(candidate, failurePatterns)
                    : await this.mutateExploratory(candidate);

                if (newContent) {
                    const variantName = `mut-${candidate.strategy[0]}-${Date.now().toString(36)}`;
                    await this.genome.addMutation(
                        candidate.gene,
                        variantName,
                        newContent,
                        candidate.bestAllele.variant,
                    );
                    mutations.push({ gene: candidate.gene, variant: variantName });

                    // Auto-create A/B experiment: new mutation vs current best
                    const abTesting = this.genome.getABTesting();
                    if (abTesting) {
                        abTesting.createExperiment(
                            candidate.gene, candidate.bestAllele.variant, variantName,
                        ).catch(() => {});
                    }
                }
            } catch (err) {
                console.warn(
                    `[GENOME-MUTATOR] Failed to mutate gene "${candidate.gene}":`,
                    (err as Error).message,
                );
            }
        }

        if (mutations.length > 0) {
            console.log(
                `[GENOME-MUTATOR] Created ${mutations.length} mutation(s): ` +
                mutations.map(m => `${m.gene}/${m.variant}`).join(", "),
            );
        }

        // Auto-splice: attempt gene splicing on genes with similar-fitness variants
        if (this.splicer) {
            for (const gene of genes) {
                this.splicer.autoSplice(gene).catch(() => {});
            }
        }

        return mutations;
    }

    /**
     * Generate a targeted mutation for a specific gene (failure-driven).
     */
    async mutateGene(
        gene: string,
        currentContent: string,
        failurePatterns: string,
        fitness: number,
    ): Promise<string | null> {
        return this.generateMutation(gene, currentContent, failurePatterns, fitness, "targeted");
    }

    /**
     * Cross-pollinate: introduce an allele from another source (e.g., workspace).
     */
    async crossPollinate(
        gene: string,
        content: string,
        sourceInfo: string,
    ): Promise<{ gene: string; variant: string } | null> {
        if (!this.genome.isEnabled()) return null;

        const variantName = `xpol-${Date.now().toString(36)}`;

        try {
            const alleles = await this.genome.listAlleles(gene);
            const active = alleles.filter(a => a.status === "active");
            const parentVariant = active[0]?.variant || "default";

            await this.genome.addMutation(gene, variantName, content, parentVariant);

            console.log(`[GENOME-MUTATOR] Cross-pollinated: ${gene}/${variantName} (from: ${sourceInfo})`);
            return { gene, variant: variantName };
        } catch (err) {
            console.warn("[GENOME-MUTATOR] Cross-pollination failed:", (err as Error).message);
            return null;
        }
    }

    // ─── Private ────────────────────────────────────────

    private async mutateTargeted(
        candidate: MutationCandidate,
        failurePatterns: string,
    ): Promise<string | null> {
        return this.generateMutation(
            candidate.gene,
            candidate.bestAllele.content,
            failurePatterns,
            candidate.bestAllele.fitness,
            "targeted",
        );
    }

    private async mutateExploratory(candidate: MutationCandidate): Promise<string | null> {
        return this.generateMutation(
            candidate.gene,
            candidate.bestAllele.content,
            "This gene is performing adequately but has plateaued. Make subtle improvements to clarity, specificity, or effectiveness without changing the core meaning.",
            candidate.bestAllele.fitness,
            "exploratory",
        );
    }

    private async generateMutation(
        gene: string,
        currentContent: string,
        failurePatterns: string,
        fitness: number,
        strategy: "targeted" | "exploratory",
    ): Promise<string | null> {
        const prompt = loadPromptTemplate("genome-mutation", {
            gene_name: gene,
            current_content: currentContent.substring(0, 2000),
            failure_patterns: failurePatterns,
            performance_score: fitness.toFixed(4),
        });

        if (!prompt) return null;

        const systemPrompt = strategy === "targeted"
            ? "You are a prompt optimization specialist. This prompt gene is underperforming. Analyze the failure patterns and rewrite the prompt to address them. Output only the improved prompt text — no explanations, no JSON, no code blocks."
            : "You are a prompt refinement specialist. This prompt gene is performing OK but can be improved. Make subtle, targeted refinements for clarity and effectiveness. Preserve the core intent. Output only the improved prompt text — no explanations, no JSON, no code blocks.";

        const options: ChatOptions = {
            maxTokens: 512,
            temperature: strategy === "targeted" ? 0.4 : 0.25,
            system: systemPrompt,
        };

        const response = await this.provider.chat(
            [{ role: "user", content: prompt }],
            options,
        );

        const text = response.content
            .filter(b => b.type === "text")
            .map(b => b.text || "")
            .join("")
            .trim();

        // Validate
        if (text.length < 50) return null;
        if (text.startsWith("{") || text.startsWith("[")) return null;
        // Reject if too similar (< 5% different)
        if (this.similarity(currentContent, text) > 0.95) return null;

        return text;
    }

    private adaptiveThreshold(alleles: GeneAllele[]): number {
        const variantCount = alleles.length;
        if (variantCount <= 2) return BASE_MUTATION_THRESHOLD;
        if (variantCount <= 5) return BASE_MUTATION_THRESHOLD - 0.05;
        return BASE_MUTATION_THRESHOLD - 0.1;
    }

    private isPlateaued(allele: GeneAllele): boolean {
        if (allele.recentScores.length < 10) return false;

        const scores = allele.recentScores.slice(-10);
        const avg = scores.reduce((s, v) => s + v, 0) / scores.length;
        const variance = scores.reduce((s, v) => s + (v - avg) ** 2, 0) / scores.length;

        return variance < 0.005 && allele.sampleCount >= 15;
    }

    private similarity(a: string, b: string): number {
        if (a === b) return 1;
        const longer = a.length > b.length ? a : b;
        const shorter = a.length > b.length ? b : a;
        if (longer.length === 0) return 1;

        let matches = 0;
        const len = Math.min(shorter.length, longer.length);
        for (let i = 0; i < len; i++) {
            if (shorter[i] === longer[i]) matches++;
        }
        return matches / longer.length;
    }
}
