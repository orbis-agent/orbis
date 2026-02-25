/**
 * Genome REST API Routes — Dashboard-facing endpoints for the
 * Prompt Genome evolution platform.
 *
 * 15 endpoints covering: health, genes, lineage, evolution log,
 * experiments, rollback, splicing, export/import, user overrides,
 * and temporal fitness.
 *
 * All routes are pre-authenticated via requireAuth middleware in server.ts.
 */

import { Router } from "express";
import type { DatabaseClient } from "../db/client.js";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { PromptGenome } from "../genome/prompt-genome.js";
import type { GenomeMutator } from "../genome/genome-mutator.js";
import type { GeneSplicer } from "../genome/gene-splicer.js";
import type { ABTestingEngine } from "../genome/ab-testing.js";

const IS_PRODUCTION = process.env.NODE_ENV === "production";

function safeError(err: unknown): { error: string } {
    if (IS_PRODUCTION) {
        return { error: "Internal server error" };
    }
    return { error: (err as Error).message || "Unknown error" };
}

export function createGenomeRouter(
    genome: PromptGenome,
    mutator: GenomeMutator,
    splicer: GeneSplicer,
    abTesting: ABTestingEngine,
    db: DatabaseClient,
): Router {
    const router = Router();

    // ─── Health ───────────────────────────────────────────

    router.get("/health", async (req: AuthenticatedRequest, res) => {
        try {
            const model = req.query.model as string | undefined;
            const health = await genome.getHealth(model);
            res.json(health);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Genes ────────────────────────────────────────────

    router.get("/genes", async (_req: AuthenticatedRequest, res) => {
        try {
            const genes = await genome.listGenes();
            const summary = [];

            for (const gene of genes) {
                const alleles = await genome.listAlleles(gene);
                const active = alleles.filter(a => a.status === "active");
                const best = active[0]; // sorted by fitness DESC

                summary.push({
                    gene,
                    variantCount: alleles.length,
                    activeCount: active.length,
                    bestFitness: best?.fitness ?? 0,
                    bestVariant: best?.variant ?? "none",
                    generations: Math.max(...alleles.map(a => a.generation), 0),
                });
            }

            res.json(summary);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.get("/genes/:gene", async (req: AuthenticatedRequest, res) => {
        try {
            const alleles = await genome.listAlleles(req.params.gene as string);
            if (alleles.length === 0) {
                res.status(404).json({ error: "Gene not found" });
                return;
            }
            res.json(alleles);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Lineage ──────────────────────────────────────────

    router.get("/genes/:gene/lineage/:variant", async (req: AuthenticatedRequest, res) => {
        try {
            const lineage = await genome.getLineage(req.params.gene as string, req.params.variant as string);
            res.json(lineage);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Evolution Log ────────────────────────────────────

    router.get("/evolution-log", async (req: AuthenticatedRequest, res) => {
        try {
            const { gene, event_type, limit: rawLimit, offset: rawOffset } = req.query;
            const limit = Math.min(parseInt(rawLimit as string || "50", 10), 200);
            const offset = parseInt(rawOffset as string || "0", 10);

            let sql = `SELECT * FROM genome_evolution_log WHERE 1=1`;
            const params: unknown[] = [];

            if (gene) {
                params.push(gene);
                sql += ` AND gene = $${params.length}`;
            }
            if (event_type) {
                params.push(event_type);
                sql += ` AND event_type = $${params.length}`;
            }

            sql += ` ORDER BY created_at DESC`;
            params.push(limit);
            sql += ` LIMIT $${params.length}`;
            params.push(offset);
            sql += ` OFFSET $${params.length}`;

            const result = await db.query(sql, params);
            res.json(result.rows);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Experiments ──────────────────────────────────────

    router.get("/experiments", async (req: AuthenticatedRequest, res) => {
        try {
            const { gene, status } = req.query;
            const experiments = await abTesting.listExperiments(
                gene as string | undefined,
                status as string | undefined,
            );
            res.json(experiments);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.get("/experiments/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const id = parseInt(req.params.id as string, 10);
            if (isNaN(id)) {
                res.status(400).json({ error: "Invalid experiment ID" });
                return;
            }
            const experiment = await abTesting.getExperiment(id);
            if (!experiment) {
                res.status(404).json({ error: "Experiment not found" });
                return;
            }
            res.json(experiment);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Rollback ─────────────────────────────────────────

    router.post("/genes/:gene/rollback/:variant", async (req: AuthenticatedRequest, res) => {
        try {
            const success = await genome.rollbackVariant(req.params.gene as string, req.params.variant as string);
            if (!success) {
                res.status(400).json({ error: "Cannot rollback this variant (default or not found)" });
                return;
            }
            res.json({ success: true, gene: req.params.gene as string, variant: req.params.variant as string });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Splice ───────────────────────────────────────────

    router.post("/genes/:gene/splice", async (req: AuthenticatedRequest, res) => {
        try {
            const { variantA, variantB } = req.body;
            if (!variantA || !variantB) {
                res.status(400).json({ error: "variantA and variantB are required" });
                return;
            }

            const result = await splicer.splice(req.params.gene as string, variantA, variantB);
            if (!result) {
                res.status(400).json({ error: "Splice failed (variants not found or result too similar)" });
                return;
            }

            res.json(result);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Export / Import ──────────────────────────────────

    router.post("/export", async (_req: AuthenticatedRequest, res) => {
        try {
            const state = await genome.exportState();
            res.json(state);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.post("/import", async (req: AuthenticatedRequest, res) => {
        try {
            const data = req.body;
            if (!data || !data.genes) {
                res.status(400).json({ error: "Invalid genome export data" });
                return;
            }
            const result = await genome.importState(data);
            res.json(result);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── User Overrides ───────────────────────────────────

    router.get("/user/overrides", async (req: AuthenticatedRequest, res) => {
        try {
            const overrides = await genome.getUserOverrides(req.userId!);
            res.json(overrides);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.put("/user/overrides/:gene", async (req: AuthenticatedRequest, res) => {
        try {
            const { preferredVariant, customEpsilon, customStrategy, enabled } = req.body;
            await genome.setUserOverride(req.userId!, req.params.gene as string, {
                preferredVariant,
                customEpsilon: customEpsilon != null ? parseFloat(customEpsilon) : null,
                customStrategy,
                enabled,
            });
            res.json({ success: true });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.delete("/user/overrides/:gene", async (req: AuthenticatedRequest, res) => {
        try {
            await genome.deleteUserOverride(req.userId!, req.params.gene as string);
            res.json({ success: true });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Temporal Fitness ─────────────────────────────────

    router.get("/temporal/:gene", async (req: AuthenticatedRequest, res) => {
        try {
            const data = await genome.getTemporalFitness(req.params.gene as string);
            res.json(data);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    return router;
}
