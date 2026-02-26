/**
 * PGA API Routes — Access to Genomic Self-Evolving Prompts system
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Provides endpoints for:
 * - Viewing current genome state
 * - Triggering mutations
 * - Viewing DNA profile
 * - Recording feedback
 * - Viewing evolution history
 * - Rollback to previous versions
 */

import { Router } from "express";
import type { Response } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { OrbisAgent } from "../agent/agent.js";
import { logger } from "../logger.js";

const log = logger.child({ module: "routes:pga" });

export function createPGARouter(agent: OrbisAgent): Router {
    const router = Router();

    /**
     * GET /api/pga/genome
     * Get current genome state for the user
     */
    router.get("/genome", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const userId = req.userId!;
            const genome = agent.getPGAGenome();

            if (!genome) {
                return res.status(503).json({ error: "PGA not enabled" });
            }

            // Get all active alleles for all genes
            const layer0 = await genome.getActiveAlleles(0);
            const layer1 = await genome.getActiveAlleles(1);
            const layer2 = await genome.getActiveAlleles(2);

            // Get user DNA profile
            const dnaFingerprinter = agent.getDNAFingerprinter();
            const userDNA = dnaFingerprinter ? await dnaFingerprinter.getDNA(userId) : null;

            res.json({
                layers: {
                    layer0: Array.from(layer0.entries()).map(([gene, alleles]) => ({
                        gene,
                        alleles: alleles.map(a => ({ variant: a.variant, fitness: a.fitness })),
                    })),
                    layer1: Array.from(layer1.entries()).map(([gene, alleles]) => ({
                        gene,
                        alleles: alleles.map(a => ({ variant: a.variant, fitness: a.fitness })),
                    })),
                    layer2: Array.from(layer2.entries()).map(([gene, alleles]) => ({
                        gene,
                        alleles: alleles.map(a => ({ variant: a.variant, fitness: a.fitness })),
                    })),
                },
                userDNA,
            });
        } catch (error) {
            log.error({ error }, "Failed to get genome");
            res.status(500).json({ error: "Failed to get genome" });
        }
    });

    /**
     * GET /api/pga/dna
     * Get user's DNA profile
     */
    router.get("/dna", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const userId = req.userId!;
            const dnaFingerprinter = agent.getDNAFingerprinter();

            if (!dnaFingerprinter) {
                return res.status(503).json({ error: "PGA not enabled" });
            }

            const dna = await dnaFingerprinter.getDNA(userId);
            res.json(dna);
        } catch (error) {
            log.error({ error }, "Failed to get DNA");
            res.status(500).json({ error: "Failed to get DNA" });
        }
    });

    /**
     * GET /api/pga/dna/export
     * Export user's DNA profile as JSON string
     */
    router.get("/dna/export", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const userId = req.userId!;
            const dnaFingerprinter = agent.getDNAFingerprinter();

            if (!dnaFingerprinter) {
                return res.status(503).json({ error: "PGA not enabled" });
            }

            const dnaJson = await dnaFingerprinter.exportDNA(userId);
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Content-Disposition", `attachment; filename="orbis-dna-${userId}.json"`);
            res.send(dnaJson);
        } catch (error) {
            log.error({ error }, "Failed to export DNA");
            res.status(500).json({ error: "Failed to export DNA" });
        }
    });

    /**
     * POST /api/pga/feedback
     * Record user feedback for Layer 2 evolution
     */
    router.post("/feedback", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const userId = req.userId!;
            const { gene, sentiment } = req.body;

            if (!gene || !sentiment || !["positive", "negative", "neutral"].includes(sentiment)) {
                return res.status(400).json({ error: "Invalid feedback data" });
            }

            const orchestrator = agent.getMutationOrchestrator();

            if (!orchestrator) {
                return res.status(503).json({ error: "PGA not enabled" });
            }

            await orchestrator.recordFeedback(userId, gene, sentiment);

            res.json({ success: true, message: "Feedback recorded" });
        } catch (error) {
            log.error({ error }, "Failed to record feedback");
            res.status(500).json({ error: "Failed to record feedback" });
        }
    });

    /**
     * POST /api/pga/mutate
     * Trigger mutation cycle manually
     */
    router.post("/mutate", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const userId = req.userId!;
            const results = await agent.runPGAMutationCycle(userId);

            res.json({
                success: true,
                mutations: results.length,
                results,
            });
        } catch (error) {
            log.error({ error }, "Failed to trigger mutation");
            res.status(500).json({ error: "Failed to trigger mutation" });
        }
    });

    /**
     * GET /api/pga/evolution/:gene
     * Get evolution history for a specific gene
     */
    router.get("/evolution/:gene", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const { gene } = req.params;
            const genome = agent.getPGAGenome();

            if (!genome) {
                return res.status(503).json({ error: "PGA not enabled" });
            }

            const lineage = await genome.getLineage(gene);
            res.json(lineage);
        } catch (error) {
            log.error({ error }, "Failed to get evolution history");
            res.status(500).json({ error: "Failed to get evolution history" });
        }
    });

    /**
     * POST /api/pga/rollback
     * Rollback a gene to a previous variant
     */
    router.post("/rollback", async (req: AuthenticatedRequest, res: Response) => {
        try {
            const { gene, variant } = req.body;

            if (!gene || !variant) {
                return res.status(400).json({ error: "Missing gene or variant" });
            }

            const genome = agent.getPGAGenome();

            if (!genome) {
                return res.status(503).json({ error: "PGA not enabled" });
            }

            await genome.rollbackToVariant(gene, variant);

            res.json({ success: true, message: `Rolled back ${gene} to ${variant}` });
        } catch (error) {
            log.error({ error }, "Failed to rollback");
            res.status(500).json({ error: "Failed to rollback" });
        }
    });

    /**
     * GET /api/pga/health
     * Get PGA system health metrics
     */
    router.get("/health", async (_req: AuthenticatedRequest, res: Response) => {
        try {
            const genome = agent.getPGAGenome();
            const orchestrator = agent.getMutationOrchestrator();
            const dnaFingerprinter = agent.getDNAFingerprinter();

            res.json({
                enabled: !!genome && !!orchestrator && !!dnaFingerprinter,
                components: {
                    genome: !!genome,
                    orchestrator: !!orchestrator,
                    dnaFingerprinter: !!dnaFingerprinter,
                },
            });
        } catch (error) {
            log.error({ error }, "Failed to get PGA health");
            res.status(500).json({ error: "Failed to get health status" });
        }
    });

    return router;
}
