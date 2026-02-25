/**
 * ABTestingEngine — Statistical A/B testing for prompt genome variants.
 *
 * Replaces naive EMA comparison with proper hypothesis testing:
 * - Welch's t-test (unequal variance, independent samples)
 * - Configurable confidence level (default 95%)
 * - Minimum sample requirements before testing
 * - Auto-promotion of winners
 *
 * Lifecycle: created → running → significant → completed
 * No external dependencies — pure math implementation.
 */

import type { DatabaseClient } from "../db/client.js";
import type { PromptGenome } from "./prompt-genome.js";
import { eventBus } from "../events/event-bus.js";

// ─── Types ──────────────────────────────────────────────

export interface Experiment {
    id: number;
    gene: string;
    controlVariant: string;
    treatmentVariant: string;
    status: "running" | "significant" | "completed" | "cancelled";
    minSamples: number;
    confidenceLevel: number;
    result: ExperimentResult;
    createdAt: Date;
    completedAt: Date | null;
}

export interface ExperimentResult {
    winner?: string;
    pValue?: number;
    effectSize?: number;
    controlMean?: number;
    treatmentMean?: number;
    controlN?: number;
    treatmentN?: number;
}

export interface ExperimentDetail extends Experiment {
    controlScores: number[];
    treatmentScores: number[];
}

interface TTestResult {
    tStat: number;
    df: number;
    pValue: number;
}

// ─── Engine ─────────────────────────────────────────────

export class ABTestingEngine {
    constructor(
        private db: DatabaseClient,
        private genome: PromptGenome,
    ) {}

    /**
     * Create a new experiment comparing control (existing best) vs treatment (new mutation).
     * Only one running experiment per gene at a time.
     */
    async createExperiment(
        gene: string,
        controlVariant: string,
        treatmentVariant: string,
        minSamples = 30,
    ): Promise<number> {
        // Cancel any existing running experiment for this gene
        await this.db.query(
            `UPDATE genome_experiments SET status = 'cancelled', completed_at = NOW()
             WHERE gene = $1 AND status = 'running'`,
            [gene],
        );

        const result = await this.db.query(
            `INSERT INTO genome_experiments (gene, control_variant, treatment_variant, min_samples)
             VALUES ($1, $2, $3, $4) RETURNING id`,
            [gene, controlVariant, treatmentVariant, minSamples],
        );

        const id = result.rows[0].id;
        console.log(`[AB-TEST] Created experiment #${id}: ${gene} — ${controlVariant} vs ${treatmentVariant}`);
        return id;
    }

    /**
     * Record an observation for a variant. If the variant is part of a running experiment,
     * add to experiment_observations and check for significance.
     */
    async recordObservation(
        gene: string,
        variant: string,
        score: number,
        model?: string,
        taskType?: string,
    ): Promise<void> {
        try {
            // Find running experiment for this gene that includes this variant
            const expResult = await this.db.query(
                `SELECT id, control_variant, treatment_variant, min_samples, confidence_level
                 FROM genome_experiments
                 WHERE gene = $1 AND status = 'running'
                   AND (control_variant = $2 OR treatment_variant = $2)
                 LIMIT 1`,
                [gene, variant],
            );

            if (expResult.rows.length === 0) return;

            const exp = expResult.rows[0];

            // Record observation
            await this.db.query(
                `INSERT INTO experiment_observations (experiment_id, variant, score, model, task_type)
                 VALUES ($1, $2, $3, $4, $5)`,
                [exp.id, variant, score, model || null, taskType || null],
            );

            // Check if we have enough samples to test
            const counts = await this.db.query(
                `SELECT variant, COUNT(*) as n
                 FROM experiment_observations
                 WHERE experiment_id = $1
                 GROUP BY variant`,
                [exp.id],
            );

            const countMap = new Map<string, number>();
            for (const row of counts.rows) {
                countMap.set(row.variant, parseInt(row.n));
            }

            const controlN = countMap.get(exp.control_variant) || 0;
            const treatmentN = countMap.get(exp.treatment_variant) || 0;

            if (controlN >= exp.min_samples && treatmentN >= exp.min_samples) {
                // Both variants have enough samples — run significance test
                await this.checkSignificance(exp.id);
            }
        } catch (err) {
            console.warn("[AB-TEST] recordObservation failed:", (err as Error).message);
        }
    }

    /**
     * Check if an experiment has reached statistical significance.
     * Uses Welch's t-test with the experiment's confidence level.
     */
    async checkSignificance(experimentId: number): Promise<ExperimentResult | null> {
        try {
            const exp = await this.getExperimentRow(experimentId);
            if (!exp || exp.status !== "running") return null;

            // Get all observations
            const obsResult = await this.db.query(
                `SELECT variant, score FROM experiment_observations
                 WHERE experiment_id = $1 ORDER BY created_at`,
                [experimentId],
            );

            const controlScores: number[] = [];
            const treatmentScores: number[] = [];

            for (const row of obsResult.rows) {
                const score = parseFloat(row.score);
                if (row.variant === exp.controlVariant) controlScores.push(score);
                else if (row.variant === exp.treatmentVariant) treatmentScores.push(score);
            }

            if (controlScores.length < 2 || treatmentScores.length < 2) return null;

            // Run Welch's t-test
            const testResult = this.welchTTest(controlScores, treatmentScores);
            const alpha = 1 - exp.confidenceLevel;

            const controlMean = mean(controlScores);
            const treatmentMean = mean(treatmentScores);
            const pooledStd = Math.sqrt(
                (variance(controlScores) + variance(treatmentScores)) / 2,
            );
            const effectSize = pooledStd > 0
                ? Math.abs(treatmentMean - controlMean) / pooledStd
                : 0;

            const result: ExperimentResult = {
                pValue: testResult.pValue,
                effectSize: Math.round(effectSize * 10000) / 10000,
                controlMean: Math.round(controlMean * 10000) / 10000,
                treatmentMean: Math.round(treatmentMean * 10000) / 10000,
                controlN: controlScores.length,
                treatmentN: treatmentScores.length,
            };

            if (testResult.pValue < alpha) {
                // Significant result
                result.winner = treatmentMean > controlMean
                    ? exp.treatmentVariant
                    : exp.controlVariant;

                await this.db.query(
                    `UPDATE genome_experiments SET status = 'significant', result = $2
                     WHERE id = $1`,
                    [experimentId, JSON.stringify(result)],
                );

                console.log(
                    `[AB-TEST] Experiment #${experimentId} SIGNIFICANT: ${exp.gene} — ` +
                    `winner=${result.winner} (p=${testResult.pValue.toFixed(4)}, ` +
                    `effect=${effectSize.toFixed(3)})`,
                );

                // Emit event
                eventBus.emit({
                    type: "genome.experiment_significant",
                    userId: "system",
                    experimentId,
                    gene: exp.gene,
                    winner: result.winner,
                    pValue: testResult.pValue,
                } as any);

                return result;
            }

            // Not yet significant — update result for monitoring
            await this.db.query(
                `UPDATE genome_experiments SET result = $2 WHERE id = $1`,
                [experimentId, JSON.stringify(result)],
            );

            return null;
        } catch (err) {
            console.warn("[AB-TEST] checkSignificance failed:", (err as Error).message);
            return null;
        }
    }

    /**
     * Promote the winner of a significant experiment.
     * Marks experiment as completed.
     */
    async promoteWinner(experimentId: number): Promise<void> {
        const exp = await this.getExperimentRow(experimentId);
        if (!exp || exp.status !== "significant" || !exp.result.winner) return;

        await this.db.query(
            `UPDATE genome_experiments SET status = 'completed', completed_at = NOW()
             WHERE id = $1`,
            [experimentId],
        );

        console.log(
            `[AB-TEST] Experiment #${experimentId} COMPLETED: ${exp.gene}/${exp.result.winner} promoted`,
        );
    }

    /**
     * Cancel a running experiment.
     */
    async cancelExperiment(experimentId: number): Promise<void> {
        await this.db.query(
            `UPDATE genome_experiments SET status = 'cancelled', completed_at = NOW()
             WHERE id = $1 AND status = 'running'`,
            [experimentId],
        );
    }

    // ─── Queries ────────────────────────────────────────

    async listExperiments(gene?: string, status?: string): Promise<Experiment[]> {
        let query = `SELECT * FROM genome_experiments WHERE 1=1`;
        const params: unknown[] = [];

        if (gene) {
            params.push(gene);
            query += ` AND gene = $${params.length}`;
        }
        if (status) {
            params.push(status);
            query += ` AND status = $${params.length}`;
        }

        query += ` ORDER BY created_at DESC LIMIT 50`;

        const result = await this.db.query(query, params);
        return result.rows.map(this.mapExperiment);
    }

    async getExperiment(id: number): Promise<ExperimentDetail | null> {
        const exp = await this.getExperimentRow(id);
        if (!exp) return null;

        const obsResult = await this.db.query(
            `SELECT variant, score FROM experiment_observations
             WHERE experiment_id = $1 ORDER BY created_at`,
            [id],
        );

        const controlScores: number[] = [];
        const treatmentScores: number[] = [];

        for (const row of obsResult.rows) {
            const score = parseFloat(row.score);
            if (row.variant === exp.controlVariant) controlScores.push(score);
            else if (row.variant === exp.treatmentVariant) treatmentScores.push(score);
        }

        return { ...exp, controlScores, treatmentScores };
    }

    async getActiveExperimentForGene(gene: string): Promise<Experiment | null> {
        const result = await this.db.query(
            `SELECT * FROM genome_experiments WHERE gene = $1 AND status = 'running' LIMIT 1`,
            [gene],
        );
        return result.rows.length > 0 ? this.mapExperiment(result.rows[0]) : null;
    }

    // ─── Welch's t-test ─────────────────────────────────

    /**
     * Welch's t-test for two independent samples with unequal variance.
     * Returns t-statistic, degrees of freedom, and two-tailed p-value.
     * No external dependencies — uses Hill's approximation for t-distribution CDF.
     */
    private welchTTest(samplesA: number[], samplesB: number[]): TTestResult {
        const nA = samplesA.length;
        const nB = samplesB.length;
        const meanA = mean(samplesA);
        const meanB = mean(samplesB);
        const varA = variance(samplesA);
        const varB = variance(samplesB);

        const seA = varA / nA;
        const seB = varB / nB;
        const seDiff = Math.sqrt(seA + seB);

        if (seDiff === 0) {
            return { tStat: 0, df: nA + nB - 2, pValue: 1 };
        }

        const tStat = (meanA - meanB) / seDiff;

        // Welch-Satterthwaite degrees of freedom
        const df = (seA + seB) ** 2 / (
            (seA ** 2) / (nA - 1) + (seB ** 2) / (nB - 1)
        );

        // Two-tailed p-value
        const pValue = 2 * (1 - tDistCDF(Math.abs(tStat), df));

        return {
            tStat: Math.round(tStat * 10000) / 10000,
            df: Math.round(df * 100) / 100,
            pValue: Math.round(pValue * 10000) / 10000,
        };
    }

    // ─── Private ────────────────────────────────────────

    private async getExperimentRow(id: number): Promise<Experiment | null> {
        const result = await this.db.query(
            `SELECT * FROM genome_experiments WHERE id = $1`,
            [id],
        );
        return result.rows.length > 0 ? this.mapExperiment(result.rows[0]) : null;
    }

    private mapExperiment(row: any): Experiment {
        return {
            id: row.id,
            gene: row.gene,
            controlVariant: row.control_variant,
            treatmentVariant: row.treatment_variant,
            status: row.status,
            minSamples: row.min_samples,
            confidenceLevel: parseFloat(row.confidence_level),
            result: row.result || {},
            createdAt: row.created_at,
            completedAt: row.completed_at,
        };
    }
}

// ─── Math Utilities (no dependencies) ──────────────────

function mean(values: number[]): number {
    if (values.length === 0) return 0;
    return values.reduce((s, v) => s + v, 0) / values.length;
}

function variance(values: number[]): number {
    if (values.length < 2) return 0;
    const m = mean(values);
    return values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
}

/**
 * Student's t-distribution CDF approximation.
 * Uses the regularized incomplete beta function via Hill's continued fraction.
 * Accurate to ~4 decimal places for df > 1.
 */
function tDistCDF(t: number, df: number): number {
    if (df <= 0) return 0.5;

    const x = df / (df + t * t);
    const prob = 0.5 * regularizedBeta(x, df / 2, 0.5);

    return t >= 0 ? 1 - prob : prob;
}

/**
 * Regularized incomplete beta function I_x(a, b).
 * Uses continued fraction approximation (Lentz's method).
 */
function regularizedBeta(x: number, a: number, b: number): number {
    if (x <= 0) return 0;
    if (x >= 1) return 1;

    // Use continued fraction
    const lnBeta = logGamma(a) + logGamma(b) - logGamma(a + b);
    const front = Math.exp(
        Math.log(x) * a + Math.log(1 - x) * b - lnBeta,
    ) / a;

    // Lentz's method for continued fraction
    const MAX_ITER = 200;
    const EPS = 1e-10;

    let c = 1;
    let d = 1 - (a + b) * x / (a + 1);
    if (Math.abs(d) < EPS) d = EPS;
    d = 1 / d;
    let result = d;

    for (let m = 1; m <= MAX_ITER; m++) {
        // Even step
        let numerator = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m));
        d = 1 + numerator * d;
        if (Math.abs(d) < EPS) d = EPS;
        c = 1 + numerator / c;
        if (Math.abs(c) < EPS) c = EPS;
        d = 1 / d;
        result *= d * c;

        // Odd step
        numerator = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1));
        d = 1 + numerator * d;
        if (Math.abs(d) < EPS) d = EPS;
        c = 1 + numerator / c;
        if (Math.abs(c) < EPS) c = EPS;
        d = 1 / d;
        const delta = d * c;
        result *= delta;

        if (Math.abs(delta - 1) < EPS) break;
    }

    return front * result;
}

/**
 * Log-gamma function using Stirling's approximation (Lanczos).
 */
function logGamma(x: number): number {
    if (x <= 0) return 0;

    const coefs = [
        76.18009172947146,
        -86.5053203294168,
        24.01409824083091,
        -1.231739572450155,
        0.1208650973866179e-2,
        -0.5395239384953e-5,
    ];

    let y = x;
    let tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);

    let ser = 1.000000000190015;
    for (const c of coefs) {
        y += 1;
        ser += c / y;
    }

    return -tmp + Math.log(Math.sqrt(2 * Math.PI) * ser / x);
}
