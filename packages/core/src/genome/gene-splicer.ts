/**
 * GeneSplicer — Combines the best traits from two prompt variants.
 *
 * Unlike mutation (which rewrites from scratch), splicing takes
 * two performing variants and merges their strongest elements.
 *
 * Process:
 * 1. Load content of both variants
 * 2. Use LLM to identify and combine best sections
 * 3. Validate the result (similarity, length)
 * 4. Create new variant with both parents tracked
 * 5. Auto-create A/B experiment: splice vs best parent
 */

import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { PromptGenome } from "./prompt-genome.js";
import type { ABTestingEngine } from "./ab-testing.js";
import { loadPromptTemplate } from "../prompts/template.js";
import { eventBus } from "../events/event-bus.js";

export class GeneSplicer {
    private abTesting?: ABTestingEngine;

    constructor(
        private provider: LLMProvider,
        private genome: PromptGenome,
    ) {}

    /** Set the A/B testing engine for auto-experiment creation. */
    setABTesting(abTesting: ABTestingEngine): void {
        this.abTesting = abTesting;
    }

    /**
     * Splice two variants of a gene into a new hybrid variant.
     * Returns null if splicing fails or produces an invalid result.
     */
    async splice(
        gene: string,
        variantA: string,
        variantB: string,
    ): Promise<{ gene: string; variant: string; parentVariants: [string, string] } | null> {
        if (!this.genome.isEnabled()) return null;

        // Load both variants
        const alleles = await this.genome.listAlleles(gene);
        const alleleA = alleles.find(a => a.variant === variantA);
        const alleleB = alleles.find(a => a.variant === variantB);

        if (!alleleA || !alleleB) {
            console.warn(`[GENE-SPLICER] Variant not found: ${gene}/${variantA} or ${variantB}`);
            return null;
        }

        if (alleleA.status !== "active" || alleleB.status !== "active") {
            console.warn(`[GENE-SPLICER] Cannot splice inactive variants`);
            return null;
        }

        // Generate spliced content via LLM
        const splicedContent = await this.generateSplice(
            gene,
            alleleA.content,
            alleleA.fitness,
            alleleB.content,
            alleleB.fitness,
        );

        if (!splicedContent) return null;

        // Create the spliced variant
        const variantName = `splice-${Date.now().toString(36)}`;
        const avgFitness = (alleleA.fitness + alleleB.fitness) / 2;

        // Determine primary parent (higher fitness)
        const primaryParent = alleleA.fitness >= alleleB.fitness ? variantA : variantB;
        const generation = Math.max(alleleA.generation, alleleB.generation) + 1;

        try {
            await this.genome.addSplice(
                gene,
                variantName,
                splicedContent,
                [variantA, variantB],
                avgFitness,
                generation,
            );

            // Auto-create A/B experiment: splice vs best parent
            if (this.abTesting) {
                const bestParent = alleleA.fitness >= alleleB.fitness ? variantA : variantB;
                this.abTesting.createExperiment(gene, bestParent, variantName).catch(() => {});
            }

            // Emit event
            eventBus.emit({
                type: "genome.splice_created",
                userId: "system",
                gene,
                variant: variantName,
                parents: [variantA, variantB],
            } as any);

            console.log(
                `[GENE-SPLICER] Created: ${gene}/${variantName} ` +
                `(gen ${generation}, parents: ${variantA} + ${variantB}, fitness: ${avgFitness.toFixed(4)})`,
            );

            return { gene, variant: variantName, parentVariants: [variantA, variantB] };
        } catch (err) {
            console.warn("[GENE-SPLICER] Failed:", (err as Error).message);
            return null;
        }
    }

    /**
     * Auto-splice: find pairs of variants with similar fitness but different specializations.
     * Called periodically (e.g., from MetaCognition or scheduler).
     */
    async autoSplice(gene: string): Promise<{ gene: string; variant: string } | null> {
        const alleles = await this.genome.listAlleles(gene);
        const active = alleles.filter(a => a.status === "active" && a.sampleCount >= 10);

        if (active.length < 2) return null;

        // Find pairs with similar fitness but different task specializations
        for (let i = 0; i < active.length - 1; i++) {
            for (let j = i + 1; j < active.length; j++) {
                const a = active[i];
                const b = active[j];

                // Similar global fitness (within 0.05)
                if (Math.abs(a.fitness - b.fitness) > 0.05) continue;

                // Different task specializations
                const aTaskKeys = Object.keys(a.taskFitness);
                const bTaskKeys = Object.keys(b.taskFitness);
                const sharedTasks = aTaskKeys.filter(k => bTaskKeys.includes(k));

                // At least one specializes in a task the other doesn't
                const uniqueA = aTaskKeys.filter(k => !bTaskKeys.includes(k));
                const uniqueB = bTaskKeys.filter(k => !aTaskKeys.includes(k));

                if (uniqueA.length > 0 || uniqueB.length > 0 || sharedTasks.length === 0) {
                    const result = await this.splice(gene, a.variant, b.variant);
                    if (result) return { gene: result.gene, variant: result.variant };
                }
            }
        }

        return null;
    }

    // ─── Private ────────────────────────────────────────

    private async generateSplice(
        gene: string,
        contentA: string,
        fitnessA: number,
        contentB: string,
        fitnessB: number,
    ): Promise<string | null> {
        const prompt = loadPromptTemplate("gene-splice", {
            gene_name: gene,
            content_a: contentA.substring(0, 2000),
            fitness_a: fitnessA.toFixed(4),
            content_b: contentB.substring(0, 2000),
            fitness_b: fitnessB.toFixed(4),
        });

        if (!prompt) return null;

        const options: ChatOptions = {
            maxTokens: 1024,
            temperature: 0.3,
            system: "You are a prompt composition specialist. Combine the strongest elements from two prompt variants into one superior prompt. Output only the combined text — no explanations, no JSON, no code blocks.",
        };

        try {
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

            // Check not too similar to either parent
            const simA = this.similarity(contentA, text);
            const simB = this.similarity(contentB, text);
            if (simA > 0.95 || simB > 0.95) return null;

            return text;
        } catch (err) {
            console.warn("[GENE-SPLICER] LLM call failed:", (err as Error).message);
            return null;
        }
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
