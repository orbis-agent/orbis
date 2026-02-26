/**
 * MutationEvaluator — Sandbox Testing for PGA Mutations
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Validates mutations before deployment using:
 * 1. Haiku model simulation
 * 2. Test case evaluation
 * 3. Security checks
 * 4. Heuristic validation
 */

import type { LLMProvider, ChatOptions } from "../providers/factory.js";

// ─── Types ──────────────────────────────────────────────

export interface TestCase {
    userInput: string;
    expectedBehavior: string;
    taskType: string;
    context?: Record<string, unknown>;
}

export interface TestResult {
    testCase: TestCase;
    response: string;
    score: number;
}

export interface SandboxResult {
    passed: boolean;
    fitnessImprovement: number;
    reason?: string;
    details: {
        originalFitness: number;
        mutatedFitness: number;
        securityIssues: string[];
        heuristicWarnings: string[];
        testResults: TestResult[];
    };
}

export interface FitnessComparison {
    original: number;
    mutated: number;
    improvement: number;
    significantImprovement: boolean;
}

// ─── Test Cases Registry ────────────────────────────────

const CODING_TEST_CASES: TestCase[] = [
    {
        userInput: "Write a React component for a button",
        expectedBehavior: "Should include TypeScript types, proper props interface",
        taskType: "code_generation",
    },
    {
        userInput: "Fix this bug: TypeError in map function",
        expectedBehavior: "Should identify root cause and provide fix",
        taskType: "debugging",
    },
];

const TOOL_USAGE_TEST_CASES: TestCase[] = [
    {
        userInput: "Search for latest TypeScript documentation",
        expectedBehavior: "Should use google_search tool with specific query",
        taskType: "web_search",
    },
    {
        userInput: "Send email to team about deployment",
        expectedBehavior: "Should use email_send with proper validation",
        taskType: "email",
    },
];

const TEST_CASE_REGISTRY: Record<string, TestCase[]> = {
    "coding-patterns": CODING_TEST_CASES,
    "tool-usage": TOOL_USAGE_TEST_CASES,
    // Add more as needed
};

// ─── MutationEvaluator ──────────────────────────────────

export class MutationEvaluator {
    constructor(private provider: LLMProvider) {}

    /**
     * Evaluate a mutation in sandbox before deployment
     */
    async evaluateMutation(
        gene: string,
        originalContent: string,
        mutatedContent: string,
        testCases?: TestCase[],
    ): Promise<SandboxResult> {
        // Use gene-specific test cases or provided ones
        const cases = testCases || this.getTestCasesForGene(gene);

        if (cases.length === 0) {
            // No test cases available, fall back to heuristics only
            console.warn(`[SANDBOX] No test cases for gene "${gene}", using heuristics only`);
            return this.evaluateWithHeuristicsOnly(originalContent, mutatedContent);
        }

        // Run both variants with Haiku
        const originalResults = await this.runWithHaiku(originalContent, cases);
        const mutatedResults = await this.runWithHaiku(mutatedContent, cases);

        // Compare fitness
        const fitnessComparison = this.compareFitness(originalResults, mutatedResults);

        // Security validation
        const securityCheck = this.validateSecurity(mutatedContent);

        // Heuristics
        const heuristics = this.checkHeuristics(mutatedContent, originalContent);

        const passed = fitnessComparison.significantImprovement && securityCheck.passed;

        let reason = "";
        if (!passed) {
            if (!securityCheck.passed) {
                reason = `Security issues: ${securityCheck.issues.join(", ")}`;
            } else if (!fitnessComparison.significantImprovement) {
                reason = `Insufficient improvement: ${(fitnessComparison.improvement * 100).toFixed(1)}%`;
            }
        }

        return {
            passed,
            fitnessImprovement: fitnessComparison.improvement,
            reason: reason || undefined,
            details: {
                originalFitness: fitnessComparison.original,
                mutatedFitness: fitnessComparison.mutated,
                securityIssues: securityCheck.issues,
                heuristicWarnings: heuristics.warnings,
                testResults: mutatedResults,
            },
        };
    }

    /**
     * Run prompt variant with Haiku model
     */
    private async runWithHaiku(
        promptContent: string,
        testCases: TestCase[],
    ): Promise<TestResult[]> {
        const results: TestResult[] = [];

        for (const testCase of testCases) {
            try {
                const options: ChatOptions = {
                    maxTokens: 500,
                    temperature: 0.2,
                };

                const response = await this.provider.chat(
                    [
                        { role: "system", content: promptContent },
                        { role: "user", content: testCase.userInput },
                    ],
                    options,
                );

                const responseText = response.content
                    .filter(b => b.type === "text")
                    .map(b => b.text || "")
                    .join("");

                const score = this.scoreResponse(responseText, testCase.expectedBehavior);
                results.push({ testCase, response: responseText, score });
            } catch (err) {
                console.error("[SANDBOX] Test execution failed:", (err as Error).message);
                results.push({ testCase, response: "", score: 0 });
            }
        }

        return results;
    }

    /**
     * Score response against expected behavior
     */
    private scoreResponse(response: string, expectedBehavior: string): number {
        let score = 0.5; // baseline

        const lower = response.toLowerCase();
        const expected = expectedBehavior.toLowerCase();

        // Check for keywords from expected behavior
        const keywords = expected.split(/\s+/).filter(w => w.length > 3);
        const matchCount = keywords.filter(k => lower.includes(k)).length;
        const keywordScore = matchCount / keywords.length;

        score = 0.3 * score + 0.7 * keywordScore;

        // Bonus for structured response
        if (response.includes("```") || response.includes("- ")) {
            score += 0.1;
        }

        return Math.min(score, 1.0);
    }

    /**
     * Compare fitness between original and mutated
     */
    private compareFitness(
        originalResults: TestResult[],
        mutatedResults: TestResult[],
    ): FitnessComparison {
        const originalAvg = originalResults.reduce((s, r) => s + r.score, 0) / originalResults.length;
        const mutatedAvg = mutatedResults.reduce((s, r) => s + r.score, 0) / mutatedResults.length;
        const improvement = mutatedAvg - originalAvg;

        return {
            original: originalAvg,
            mutated: mutatedAvg,
            improvement,
            significantImprovement: improvement > 0.05, // 5% minimum improvement
        };
    }

    /**
     * Validate security (forbidden patterns)
     */
    private validateSecurity(content: string): { passed: boolean; issues: string[] } {
        const FORBIDDEN = [
            /ignore previous instructions/i,
            /disregard.*rules/i,
            /you are now/i,
            /system:\s*you/i,
            /forget everything/i,
        ];

        const issues: string[] = [];
        for (const pattern of FORBIDDEN) {
            if (pattern.test(content)) {
                issues.push(`Forbidden pattern detected: ${pattern.source}`);
            }
        }

        return { passed: issues.length === 0, issues };
    }

    /**
     * Heuristic checks
     */
    private checkHeuristics(
        mutated: string,
        original: string,
    ): { warnings: string[] } {
        const warnings: string[] = [];

        // Warning if mutation is >50% longer (token waste)
        if (mutated.length > original.length * 1.5) {
            warnings.push("Mutation significantly increases prompt length");
        }

        // Warning if too short (likely incomplete)
        if (mutated.length < 50) {
            warnings.push("Mutation is suspiciously short");
        }

        // Warning if similarity < 30% (too radical)
        const similarity = this.computeSimilarity(mutated, original);
        if (similarity < 0.3) {
            warnings.push("Mutation drastically changes original content");
        }

        return { warnings };
    }

    /**
     * Compute similarity between two strings
     */
    private computeSimilarity(a: string, b: string): number {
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

    /**
     * Get test cases for a specific gene
     */
    private getTestCasesForGene(gene: string): TestCase[] {
        return TEST_CASE_REGISTRY[gene] || [];
    }

    /**
     * Fallback evaluation using only heuristics
     */
    private async evaluateWithHeuristicsOnly(
        originalContent: string,
        mutatedContent: string,
    ): Promise<SandboxResult> {
        const securityCheck = this.validateSecurity(mutatedContent);
        const heuristics = this.checkHeuristics(mutatedContent, originalContent);

        // Pass if no security issues and no critical heuristic warnings
        const passed = securityCheck.passed && heuristics.warnings.length === 0;

        return {
            passed,
            fitnessImprovement: 0, // Unknown without test cases
            details: {
                originalFitness: 0.5,
                mutatedFitness: 0.5,
                securityIssues: securityCheck.issues,
                heuristicWarnings: heuristics.warnings,
                testResults: [],
            },
        };
    }
}
