/**
 * MutationOrchestrator — Coordinates the 4-phase evolution cycle
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Implements the complete PGA evolution cycle:
 * 1. Transcription (Logging) — Already handled by introspection system
 * 2. Variation (Mutation) — Generate variant prompts
 * 3. Simulation (Sandbox) — Test with Haiku before deployment
 * 4. Selection (Promotion) — Deploy successful mutations
 */

import type { DatabaseClient } from "../db/client.js";
import type { LLMProvider } from "../providers/factory.js";
import { LayeredGenome } from "./layered-genome.js";
import { PromptGenome } from "./prompt-genome.js";
import { MutationEvaluator } from "./mutation-evaluator.js";
import { MutationTriggers, type MutationProposal } from "./mutation-triggers.js";
import { eventBus } from "../events/event-bus.js";

// ─── Types ──────────────────────────────────────────────

export interface MutationConfig {
    enabled: boolean;
    sandboxEnabled: boolean;
    minImprovementThreshold: number; // 0.05 = 5%
    layer1MinSuccesses: number;
    layer2Enabled: boolean;
}

export interface MutationResult {
    success: boolean;
    gene: string;
    variant: string;
    fitnessImprovement: number;
    deployed: boolean;
    reason?: string;
}

// ─── MutationOrchestrator ───────────────────────────────

export class MutationOrchestrator {
    private genome: LayeredGenome;
    private evaluator: MutationEvaluator;
    private triggers: MutationTriggers;
    private config: MutationConfig;

    constructor(
        private db: DatabaseClient,
        private provider: LLMProvider,
        config?: Partial<MutationConfig>,
    ) {
        const defaultGenome = new PromptGenome(db, { enabled: false });
        this.genome = new LayeredGenome(db, defaultGenome);
        this.evaluator = new MutationEvaluator(provider);
        this.triggers = new MutationTriggers(db);

        this.config = {
            enabled: process.env.PGA_ENABLED === "true",
            sandboxEnabled: process.env.PGA_SANDBOX_ENABLED !== "false",
            minImprovementThreshold: 0.05,
            layer1MinSuccesses: 5,
            layer2Enabled: true,
            ...config,
        };
    }

    /**
     * Run mutation cycle (typically called by scheduler)
     */
    async runMutationCycle(userId?: string): Promise<MutationResult[]> {
        if (!this.config.enabled) {
            console.log("[PGA] Mutation system disabled");
            return [];
        }

        console.log("[PGA] 🧬 Starting mutation cycle...");

        // Phase 1: Check triggers
        const proposals = await this.triggers.checkTriggers(userId);
        console.log(`[PGA] Found ${proposals.length} mutation proposals`);

        if (proposals.length === 0) {
            return [];
        }

        // Process proposals in priority order
        const results: MutationResult[] = [];
        for (const proposal of proposals) {
            try {
                const result = await this.processMutationProposal(proposal, userId);
                results.push(result);

                if (result.deployed) {
                    console.log(
                        `[PGA] ✅ Deployed mutation: ${result.gene}/${result.variant} (+${(result.fitnessImprovement * 100).toFixed(1)}%)`,
                    );
                }
            } catch (error) {
                console.error(`[PGA] Failed to process proposal for ${proposal.gene}:`, error);
                results.push({
                    success: false,
                    gene: proposal.gene,
                    variant: "failed",
                    fitnessImprovement: 0,
                    deployed: false,
                    reason: error instanceof Error ? error.message : "Unknown error",
                });
            }
        }

        return results;
    }

    /**
     * Process a single mutation proposal through the 4-phase cycle
     */
    private async processMutationProposal(
        proposal: MutationProposal,
        userId?: string,
    ): Promise<MutationResult> {
        console.log(
            `[PGA] Processing proposal: ${proposal.gene} (Layer ${proposal.layer}, ${proposal.reason})`,
        );

        // Phase 2: Variation (Generate mutation)
        const mutation = await this.generateMutation(proposal, userId);

        // Phase 3: Simulation (Sandbox testing)
        if (this.config.sandboxEnabled && proposal.layer === 1) {
            const sandboxResult = await this.evaluator.evaluateMutation(
                proposal.gene,
                mutation.originalContent,
                mutation.mutatedContent,
                mutation.testCases || [],
            );

            if (!sandboxResult.passed) {
                console.log(
                    `[PGA] ⚠️ Sandbox failed for ${proposal.gene}: ${sandboxResult.reason}`,
                );
                return {
                    success: false,
                    gene: proposal.gene,
                    variant: mutation.variant,
                    fitnessImprovement: sandboxResult.fitnessImprovement,
                    deployed: false,
                    reason: sandboxResult.reason,
                };
            }

            console.log(
                `[PGA] ✅ Sandbox passed for ${proposal.gene} (+${(sandboxResult.fitnessImprovement * 100).toFixed(1)}%)`,
            );
        }

        // Phase 4: Selection (Deploy mutation)
        await this.deployMutation(proposal, mutation);

        return {
            success: true,
            gene: proposal.gene,
            variant: mutation.variant,
            fitnessImprovement: mutation.expectedImprovement || 0,
            deployed: true,
        };
    }

    /**
     * Generate mutation based on proposal
     */
    private async generateMutation(
        proposal: MutationProposal,
        userId?: string,
    ): Promise<{
        variant: string;
        originalContent: string;
        mutatedContent: string;
        testCases?: any[];
        expectedImprovement?: number;
    }> {
        // Get current content
        const currentVariant = await this.genome.selectAllele(proposal.layer, proposal.gene, {
            userId,
            model: "sonnet",
            taskType: "general",
        });

        if (!currentVariant) {
            throw new Error(`No active variant found for ${proposal.gene} in layer ${proposal.layer}`);
        }

        const originalContent = currentVariant.content;

        // Generate new variant name
        const timestamp = Date.now();
        const variant = `v${timestamp}_${proposal.reason}`;

        // Generate mutated content based on reason
        let mutatedContent = originalContent;

        switch (proposal.reason) {
            case "consecutive_success":
                // Reinforce successful patterns
                mutatedContent = await this.reinforceSuccessPatterns(originalContent, proposal);
                break;

            case "repeated_positive_feedback":
                // Amplify what users like
                mutatedContent = await this.amplifyPositiveFeedback(originalContent, proposal);
                break;

            case "explicit_negative_feedback":
                // Fix what users don't like
                mutatedContent = await this.fixNegativeFeedback(originalContent, proposal, userId);
                break;

            case "detected_pattern":
                // Adapt to user patterns
                mutatedContent = await this.adaptToPattern(originalContent, proposal, userId);
                break;

            case "daily_evolution":
                // Incremental user adaptation
                mutatedContent = await this.incrementalAdaptation(originalContent, userId);
                break;

            default:
                console.warn(`[PGA] Unknown mutation reason: ${proposal.reason}`);
        }

        return {
            variant,
            originalContent,
            mutatedContent,
            testCases: undefined, // TODO: Add test case selection based on gene
            expectedImprovement: proposal.confidence * 0.1, // Rough estimate
        };
    }

    /**
     * Deploy mutation to production
     */
    private async deployMutation(
        proposal: MutationProposal,
        mutation: {
            variant: string;
            mutatedContent: string;
            expectedImprovement?: number;
        },
    ): Promise<void> {
        // Add mutation to genome
        await this.genome.addMutation(
            proposal.layer,
            proposal.gene,
            mutation.variant,
            mutation.mutatedContent,
            "default", // Parent variant
            mutation.expectedImprovement, // Sandbox score
        );

        // Log mutation
        await this.db.query(
            `INSERT INTO mutation_log (gene, variant, mutation_type, parent_variant, sandbox_score, deployed, details)
             VALUES ($1, $2, $3, $4, $5, true, $6)`,
            [
                proposal.gene,
                mutation.variant,
                proposal.reason,
                "default",
                mutation.expectedImprovement || 0.5,
                JSON.stringify(proposal.evidence),
            ],
        );

        // Emit event
        eventBus.emit({
            type: "pga.mutation_deployed",
            gene: proposal.gene,
            variant: mutation.variant,
            layer: proposal.layer,
            reason: proposal.reason,
        } as any);
    }

    // ─── Mutation Strategies ────────────────────────────

    private async reinforceSuccessPatterns(
        content: string,
        proposal: MutationProposal,
    ): Promise<string> {
        // For now, return content as-is
        // In production, this would use an LLM to analyze and reinforce patterns
        return content + "\n\n<!-- Reinforced based on consecutive successes -->";
    }

    private async amplifyPositiveFeedback(
        content: string,
        proposal: MutationProposal,
    ): Promise<string> {
        return content + "\n\n<!-- Amplified based on positive user feedback -->";
    }

    private async fixNegativeFeedback(
        content: string,
        proposal: MutationProposal,
        userId?: string,
    ): Promise<string> {
        // Extract what needs to be fixed from feedback
        const feedback = proposal.evidence.feedback;
        return content + `\n\n<!-- Fixed based on negative feedback: ${feedback} -->`;
    }

    private async adaptToPattern(
        content: string,
        proposal: MutationProposal,
        userId?: string,
    ): Promise<string> {
        const pattern = proposal.evidence.pattern;
        return content + `\n\n<!-- Adapted to detected pattern: ${pattern} -->`;
    }

    private async incrementalAdaptation(content: string, userId?: string): Promise<string> {
        // Get user DNA and adapt content
        // For now, just mark it
        return content + "\n\n<!-- Incremental daily adaptation -->";
    }

    /**
     * Record feedback for immediate Layer 2 evolution
     */
    async recordFeedback(userId: string, gene: string, sentiment: "positive" | "negative"): Promise<void> {
        await this.triggers.recordFeedback({
            userId,
            gene,
            sentiment,
            timestamp: new Date(),
        });

        // If negative feedback on Layer 2, trigger immediate mutation
        if (sentiment === "negative" && this.config.layer2Enabled) {
            const proposals = await this.triggers.checkTriggers(userId);
            const urgentProposals = proposals.filter(
                p => p.layer === 2 && p.priority === "critical" && p.gene === gene,
            );

            for (const proposal of urgentProposals) {
                await this.processMutationProposal(proposal, userId);
            }
        }
    }
}
