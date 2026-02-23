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
export { createProvider } from "./providers/factory.js";
export { SecurityGate } from "./security/gate.js";
export { AuthService, requireAuth, requireAdmin } from "./auth/auth.js";
export type { AuthUser, TokenPair, AuthenticatedRequest } from "./auth/auth.js";
export { loadSkill, listSkills, setSkillsDirectory } from "./skills/loader.js";
export { PromptComposer } from "./prompts/composer.js";
export type { PromptContext, UserPromptPreferences } from "./prompts/composer.js";
export { EmailConfigService } from "./email/email-config-service.js";
export type { UserEmailConfig, ResolvedEmailConfig } from "./email/email-config-service.js";
export { logger } from "./logger.js";
export type { Logger } from "./logger.js";
export { createServer } from "./server.js";
