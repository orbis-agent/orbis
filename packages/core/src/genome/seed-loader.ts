/**
 * Seed Loader — Initializes PGA layers with default prompts
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Loads initial prompt content for all three layers:
 * - Layer 0: Immutable DNA (security, identity, ethics)
 * - Layer 1: Operative Genes (tool usage, coding patterns, etc.)
 * - Layer 2: Epigenomes (communication style, user preferences, etc.)
 */

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { DatabaseClient } from "../db/client.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEEDS_DIR = join(__dirname, "seeds");

// ─── Seed Configuration ─────────────────────────────────

const LAYER_0_SEEDS = [
    { gene: "security-gate", file: "layer0-security-gate.md" },
    { gene: "core-identity", file: "layer0-core-identity.md" },
    { gene: "ethics", file: "layer0-ethics.md" },
];

const LAYER_1_SEEDS = [
    { gene: "tool-usage", file: "layer1-tool-usage.md" },
    { gene: "coding-patterns", file: "layer1-coding-patterns.md" },
];

const LAYER_2_SEEDS = [
    { gene: "communication-style", file: "layer2-communication-style.md" },
];

// ─── Seed Loader ────────────────────────────────────────

export class PGASeedLoader {
    constructor(private db: DatabaseClient) {}

    /**
     * Load all seed prompts into database
     * Safe to run multiple times (uses ON CONFLICT DO NOTHING)
     */
    async loadSeeds(): Promise<void> {
        console.log("[PGA] 🌱 Loading seed prompts...");

        let loaded = 0;

        // Load Layer 0 (Immutable)
        for (const seed of LAYER_0_SEEDS) {
            const content = this.readSeedFile(seed.file);
            await this.insertSeed(0, seed.gene, "default", content, "immutable");
            loaded++;
        }

        // Load Layer 1 (Slow mutation)
        for (const seed of LAYER_1_SEEDS) {
            const content = this.readSeedFile(seed.file);
            await this.insertSeed(1, seed.gene, "default", content, "slow");
            loaded++;
        }

        // Load Layer 2 (Fast mutation)
        for (const seed of LAYER_2_SEEDS) {
            const content = this.readSeedFile(seed.file);
            await this.insertSeed(2, seed.gene, "default", content, "fast");
            loaded++;
        }

        console.log(`[PGA] ✅ Loaded ${loaded} seed prompts`);
    }

    /**
     * Check if seeds have been loaded
     */
    async areSeedsLoaded(): Promise<boolean> {
        const result = await this.db.query(
            `SELECT COUNT(*) as count FROM prompt_layers WHERE variant = 'default'`,
        );
        return parseInt(result.rows[0]?.count || "0") >= 6; // At least 6 default seeds
    }

    private readSeedFile(filename: string): string {
        try {
            const path = join(SEEDS_DIR, filename);
            return readFileSync(path, "utf-8");
        } catch (error) {
            throw new Error(`Failed to read seed file ${filename}: ${error}`);
        }
    }

    private async insertSeed(
        layer: 0 | 1 | 2,
        gene: string,
        variant: string,
        content: string,
        mutationRate: "immutable" | "slow" | "fast",
    ): Promise<void> {
        await this.db.query(
            `INSERT INTO prompt_layers (layer, gene, variant, content, fitness, mutation_rate, status, created_at)
             VALUES ($1, $2, $3, $4, 0.5000, $5, 'active', NOW())
             ON CONFLICT (layer, gene, variant) DO NOTHING`,
            [layer, gene, variant, content, mutationRate],
        );

        console.log(`[PGA]   • Layer ${layer}/${gene}/${variant} (${mutationRate})`);
    }

    /**
     * Reset all prompts to default (for testing)
     */
    async resetToDefaults(): Promise<void> {
        console.log("[PGA] ⚠️ Resetting all prompts to defaults...");

        // Retire all non-default variants
        await this.db.query(
            `UPDATE prompt_layers
             SET status = 'retired', retired_at = NOW()
             WHERE variant != 'default' AND status = 'active'`,
        );

        // Reload seeds
        await this.loadSeeds();

        console.log("[PGA] ✅ Reset complete");
    }
}
