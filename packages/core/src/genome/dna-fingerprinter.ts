/**
 * DNAFingerprinter — User Cognitive Profile Builder
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Builds and maintains a unique "DNA" profile for each user:
 * - Communication style
 * - Tool preferences
 * - Domain expertise
 * - Success/failure patterns
 * - Temporal preferences
 */

import type { DatabaseClient } from "../db/client.js";
import type { ToolCallRecord } from "../cognition/evaluator.js";
import { eventBus } from "../events/event-bus.js";

// ─── Types ──────────────────────────────────────────────

export interface UserDNA {
    userId: string;
    traits: {
        // Communication Style
        communicationStyle: "formal" | "casual" | "technical" | "creative";
        verbosity: "terse" | "balanced" | "detailed";
        tone: "professional" | "friendly" | "direct";

        // Preferences
        preferredTools: string[];
        preferredFormats: string[];
        preferredLanguage: string;

        // Expertise
        domainExpertise: Record<string, number>;
        taskSuccessRates: Record<string, number>;

        // Patterns
        peakProductivityHours: number[];
        averageTurnsToSuccess: number;
        retryPatterns: Record<string, number>;

        // Evolution
        adaptationRate: number;
        stabilityScore: number;
    };
    confidence: Record<string, number>;
    generation: number;
    lastEvolved: Date;
}

export interface InteractionRecord {
    userId: string;
    userMessage: string;
    assistantResponse: string;
    toolCalls: ToolCallRecord[];
    score: number;
    userSatisfied?: boolean;
    taskType?: string;
    timestamp: Date;
}

// ─── DNAFingerprinter ───────────────────────────────────

export class DNAFingerprinter {
    constructor(private db: DatabaseClient) {}

    /**
     * Get user DNA (creates default if doesn't exist)
     */
    async getDNA(userId: string): Promise<UserDNA> {
        const result = await this.db.query(
            `SELECT * FROM user_dna WHERE user_id = $1`,
            [userId],
        );

        if (result.rows.length === 0) {
            // Create default DNA
            return this.createDefaultDNA(userId);
        }

        const row = result.rows[0];
        return {
            userId: row.user_id,
            traits: row.traits,
            confidence: row.confidence,
            generation: row.generation,
            lastEvolved: row.last_evolved,
        };
    }

    /**
     * Update DNA based on new interaction
     */
    async updateDNA(userId: string, interaction: InteractionRecord): Promise<UserDNA> {
        const currentDNA = await this.getDNA(userId);

        // Extract new traits from interaction
        const newTraits = await this.extractTraits(interaction, currentDNA);

        // Merge with current traits (incremental update)
        const updatedTraits = this.mergeTraits(currentDNA.traits, newTraits);
        const updatedConfidence = this.updateConfidence(currentDNA.confidence, newTraits);

        // Save to database
        await this.db.query(
            `UPDATE user_dna
             SET traits = $2,
                 confidence = $3,
                 generation = generation + 1,
                 last_evolved = NOW(),
                 updated_at = NOW()
             WHERE user_id = $1`,
            [userId, JSON.stringify(updatedTraits), JSON.stringify(updatedConfidence)],
        );

        // Log evolution
        await this.logEvolution(userId, currentDNA.traits, updatedTraits);

        const updatedDNA: UserDNA = {
            userId,
            traits: updatedTraits,
            confidence: updatedConfidence,
            generation: currentDNA.generation + 1,
            lastEvolved: new Date(),
        };

        // Emit event
        eventBus.emit({
            type: "pga.dna_evolved",
            userId,
            generation: updatedDNA.generation,
            changedTraits: this.getChangedTraits(currentDNA.traits, updatedTraits),
        } as any);

        return updatedDNA;
    }

    /**
     * Export DNA for user transparency
     */
    async exportDNA(userId: string): Promise<string> {
        const dna = await this.getDNA(userId);
        return JSON.stringify(dna, null, 2);
    }

    // ─── Private Methods ────────────────────────────────────

    private async createDefaultDNA(userId: string): Promise<UserDNA> {
        const defaultDNA: UserDNA = {
            userId,
            traits: {
                communicationStyle: "professional",
                verbosity: "balanced",
                tone: "friendly",
                preferredTools: [],
                preferredFormats: [],
                preferredLanguage: "en",
                domainExpertise: {},
                taskSuccessRates: {},
                peakProductivityHours: [],
                averageTurnsToSuccess: 0,
                retryPatterns: {},
                adaptationRate: 0.5,
                stabilityScore: 0.5,
            },
            confidence: {},
            generation: 0,
            lastEvolved: new Date(),
        };

        await this.db.query(
            `INSERT INTO user_dna (user_id, traits, confidence, generation)
             VALUES ($1, $2, $3, 0)
             ON CONFLICT (user_id) DO NOTHING`,
            [userId, JSON.stringify(defaultDNA.traits), JSON.stringify(defaultDNA.confidence)],
        );

        return defaultDNA;
    }

    private async extractTraits(
        interaction: InteractionRecord,
        currentDNA: UserDNA,
    ): Promise<Partial<UserDNA["traits"]>> {
        const newTraits: Partial<UserDNA["traits"]> = {};

        // Detect communication style
        const style = this.detectCommunicationStyle(interaction.userMessage);
        if (style) newTraits.communicationStyle = style;

        // Detect verbosity
        const verbosity = this.detectVerbosity(interaction.assistantResponse, interaction.userMessage);
        if (verbosity) newTraits.verbosity = verbosity;

        // Update tool preferences
        if (interaction.toolCalls.length > 0) {
            const tools = interaction.toolCalls.map(tc => tc.name);
            newTraits.preferredTools = this.updateToolPreferences(currentDNA.traits.preferredTools, tools);
        }

        // Update task success rates
        if (interaction.taskType && interaction.score !== undefined) {
            newTraits.taskSuccessRates = {
                ...currentDNA.traits.taskSuccessRates,
                [interaction.taskType]: this.emaUpdate(
                    currentDNA.traits.taskSuccessRates[interaction.taskType] || 0.5,
                    interaction.score,
                ),
            };
        }

        // Update peak productivity hours
        const hour = interaction.timestamp.getHours();
        if (interaction.score >= 0.8) {
            newTraits.peakProductivityHours = this.updatePeakHours(
                currentDNA.traits.peakProductivityHours,
                hour,
            );
        }

        return newTraits;
    }

    private detectCommunicationStyle(message: string): "formal" | "casual" | "technical" | "creative" | null {
        const lower = message.toLowerCase();

        // Technical indicators
        if (/\b(function|class|interface|api|database|server)\b/.test(lower)) {
            return "technical";
        }

        // Formal indicators
        if (/\b(please|kindly|would you|could you)\b/.test(lower)) {
            return "formal";
        }

        // Casual indicators
        if (/\b(hey|yo|sup|cool|awesome)\b/.test(lower)) {
            return "casual";
        }

        return null; // Unable to detect
    }

    private detectVerbosity(response: string, userMessage: string): "terse" | "balanced" | "detailed" | null {
        const ratio = response.length / Math.max(userMessage.length, 1);

        if (ratio < 1.5) return "terse";
        if (ratio > 4) return "detailed";
        return "balanced";
    }

    private updateToolPreferences(current: string[], newTools: string[]): string[] {
        const combined = [...current, ...newTools];
        const counts: Record<string, number> = {};

        for (const tool of combined) {
            counts[tool] = (counts[tool] || 0) + 1;
        }

        // Return top 10 most used tools
        return Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([tool]) => tool);
    }

    private updatePeakHours(current: number[], newHour: number): number[] {
        const combined = [...current, newHour];
        const counts: Record<number, number> = {};

        for (const hour of combined) {
            counts[hour] = (counts[hour] || 0) + 1;
        }

        // Return top 5 most productive hours
        return Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([hour]) => parseInt(hour));
    }

    private mergeTraits(
        current: UserDNA["traits"],
        newTraits: Partial<UserDNA["traits"]>,
    ): UserDNA["traits"] {
        return {
            ...current,
            ...newTraits,
        };
    }

    private updateConfidence(
        current: Record<string, number>,
        newTraits: Partial<UserDNA["traits"]>,
    ): Record<string, number> {
        const updated = { ...current };

        for (const key of Object.keys(newTraits)) {
            // Increase confidence when trait is consistently detected
            updated[key] = Math.min((updated[key] || 0) + 0.1, 1.0);
        }

        return updated;
    }

    private emaUpdate(current: number, newValue: number, alpha: number = 0.1): number {
        return current * (1 - alpha) + newValue * alpha;
    }

    private getChangedTraits(
        before: UserDNA["traits"],
        after: UserDNA["traits"],
    ): string[] {
        const changed: string[] = [];

        for (const key of Object.keys(after)) {
            if (JSON.stringify((before as any)[key]) !== JSON.stringify((after as any)[key])) {
                changed.push(key);
            }
        }

        return changed;
    }

    private async logEvolution(
        userId: string,
        before: UserDNA["traits"],
        after: UserDNA["traits"],
    ): Promise<void> {
        const changed = this.getChangedTraits(before, after);

        for (const trait of changed) {
            await this.db.query(
                `INSERT INTO user_dna_evolution (user_id, trait, previous_value, new_value, evidence)
                 VALUES ($1, $2, $3, $4, $5)`,
                [
                    userId,
                    trait,
                    null,
                    null,
                    JSON.stringify({ before: (before as any)[trait], after: (after as any)[trait] }),
                ],
            ).catch(() => {});
        }
    }
}
