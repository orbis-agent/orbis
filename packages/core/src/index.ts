/**
 * @orbis/core — The brain of Orbis.
 *
 * Exposes the agent loop, provider system, plugin manager,
 * scheduler, and skill loader as a clean API that other
 * packages (voice, web, telegram) consume.
 */

export { OrbisAgent } from "./agent/agent.js";
export { PluginManager } from "./tools/plugin-manager.js";
export { MemoryManager } from "./memory/memory-manager.js";
export { Scheduler } from "./scheduler/scheduler.js";
export { createProvider, ProviderRotator, createProviderRotator } from "./providers/factory.js";
export type { ProviderRotatorConfig } from "./providers/factory.js";
export { SecurityGate } from "./security/gate.js";
export { LoginGuard } from "./security/login-guard.js";
export { redactPii, containsPii } from "./security/pii-guard.js";
export { scanUserInput, wrapUserContent, sanitizeToolOutput } from "./security/prompt-guard.js";
export { AuthService, requireAuth, requireAdmin, validatePasswordComplexity } from "./auth/auth.js";
export type { AuthUser, TokenPair, AuthenticatedRequest } from "./auth/auth.js";
export { loadSkill, listSkills, setSkillsDirectory } from "./skills/loader.js";
export { PromptComposer } from "./prompts/composer.js";
export type { PromptContext, UserPromptPreferences } from "./prompts/composer.js";
export { EmailConfigService } from "./email/email-config-service.js";
export type { UserEmailConfig, ResolvedEmailConfig } from "./email/email-config-service.js";
export { logger } from "./logger.js";
export type { Logger } from "./logger.js";
export { createServer } from "./server.js";
export {
    loadCognitionConfig, parseThinking, ReflectionEngine, SelfEvaluator,
    KnowledgeGraph, TaskPlanner, SkillForge, MetaCognition,
    ProactiveEngine, WorkspaceLearning, ToolNeedDetector,
} from "./cognition/index.js";
export type { ParsedThinking, ToolCallRecord, MetaInsight, ProactiveSuggestion } from "./cognition/index.js";

// ─── New Features ───────────────────────────────────────
export { OrbisHub } from "./hub/orbis-hub.js";
export { MultiAgentOrchestrator } from "./agent/multi-agent.js";
export type { AgentConfig, DelegationPlan } from "./agent/multi-agent.js";
export { Sandbox } from "./security/sandbox.js";
export { onCanvasChange, liveCanvasPlugin } from "./canvas/live-canvas.js";
export { OrbisEventBus, eventBus } from "./events/index.js";

// ─── Guardian Features ──────────────────────────────────
export { PromptGenome } from "./genome/prompt-genome.js";
export type { ActiveAlleles, GeneAllele, GenomeSelectionContext } from "./genome/prompt-genome.js";
export { GenomeMutator } from "./genome/genome-mutator.js";
export { ABTestingEngine } from "./genome/ab-testing.js";
export { GeneSplicer } from "./genome/gene-splicer.js";
export { ExecutionProofEngine } from "./security/execution-proofs.js";
export { ContextSentinel } from "./sentinel/context-sentinel.js";
export { AgentClient } from "./agent/agent-client.js";

// ─── MCP Client ──────────────────────────────────────────
export { MCPClientManager } from "./mcp/client-manager.js";
export type { MCPServerConfig } from "./mcp/client-manager.js";

// ─── Decision Ledger + Adaptive Security ────────────────
export { DecisionLedger } from "./ledger/decision-ledger.js";
export type { LedgerEntry, LedgerVerification, LedgerStats, ToolCallEntry, SecurityCheckEntry } from "./ledger/decision-ledger.js";
export { AdaptiveSecurityGate } from "./security/adaptive-gate.js";
export type { SecurityMode, TrustProfile, SecurityDecision, AdaptiveCheckResult } from "./security/adaptive-gate.js";
