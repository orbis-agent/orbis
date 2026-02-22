/**
 * @orbis/core — The brain of Orbis.
 *
 * Exposes the agent loop, provider system, and plugin manager
 * as a clean API that other packages (voice, web, telegram) consume.
 */

export { OrbisAgent } from "./agent/agent.js";
export { PluginManager } from "./tools/plugin-manager.js";
export { MemoryManager } from "./memory/memory-manager.js";
export { createProvider } from "./providers/factory.js";
export { SecurityGate } from "./security/gate.js";
export { createServer } from "./server.js";
