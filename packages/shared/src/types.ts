/**
 * Core types for the Orbis agent platform.
 *
 * Inspired by OpenClaw's clean type system + Jarvis's battle-tested tool interface.
 */

// ─── Provider Types ─────────────────────────────────────

export type ProviderName = "anthropic" | "openai" | "ollama" | "groq";

export interface ProviderConfig {
    name: ProviderName;
    apiKey?: string;
    baseUrl?: string;
    model: string;
    maxTokens?: number;
}

export interface LLMMessage {
    role: "system" | "user" | "assistant" | "tool";
    content: string | LLMContentBlock[];
    tool_call_id?: string;
    name?: string;
}

export interface LLMContentBlock {
    type: "text" | "image" | "tool_use" | "tool_result";
    text?: string;
    id?: string;
    tool_use_id?: string; // Required by Anthropic API for tool_result blocks
    name?: string;
    input?: Record<string, unknown>;
    source?: { type: string; media_type: string; data: string };
    content?: string | LLMContentBlock[];
    is_error?: boolean;
}

export interface LLMResponse {
    content: LLMContentBlock[];
    model: string;
    stop_reason: string;
    usage: { input_tokens: number; output_tokens: number };
}

// ─── Tool / Plugin Types ────────────────────────────────

export interface ToolDefinition {
    name: string;
    description: string;
    category: ToolCategory;
    parameters: ToolParameter[];
    riskLevel: RiskLevel;
    cost: number;  // Credits consumed per execution
    timeout?: number;  // Max execution time in ms
}

export type ToolCategory =
    | "browser"
    | "search"
    | "email"
    | "scraping"
    | "analysis"
    | "automation"
    | "reporting"
    | "files"
    | "canvas"
    | "ai"
    | "utility";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface ToolParameter {
    name: string;
    type: "string" | "number" | "boolean" | "object" | "array";
    description: string;
    required: boolean;
    default?: unknown;
    enum?: string[];
}

export interface ToolResult {
    success: boolean;
    data?: unknown;
    error?: string;
    screenshot?: string;  // Base64 JPEG for browser tools
    metadata?: Record<string, unknown>;
}

export interface ToolContext {
    sessionId: string;
    userId: string;
    workspace: string;
    provider: ProviderName;
    emailConfig?: {
        host: string;
        port: number;
        secure: boolean;
        user: string;
        pass: string;
        fromName?: string;
    };
}

/**
 * Plugin interface — every tool plugin must implement this.
 * Inspired by OpenClaw's modular tool system.
 */
export interface OrbisPlugin {
    name: string;
    version: string;
    description: string;
    tools: ToolDefinition[];
    initialize?: (config: Record<string, unknown>) => Promise<void>;
    execute: (toolName: string, params: Record<string, unknown>, context: ToolContext) => Promise<ToolResult>;
    cleanup?: () => Promise<void>;
}

// ─── Memory Types (OpenClaw-inspired) ───────────────────

export interface Memory {
    key: string;
    content: string;
    category: MemoryCategory;
    createdAt: Date;
    updatedAt: Date;
    accessCount: number;
}

export type MemoryCategory =
    | "preference"
    | "fact"
    | "instruction"
    | "context"
    | "skill"
    | "reflection";

export interface MemoryStore {
    get(key: string): Promise<Memory | null>;
    set(key: string, content: string, category: MemoryCategory): Promise<void>;
    search(query: string, limit?: number): Promise<Memory[]>;
    list(category?: MemoryCategory): Promise<Memory[]>;
    delete(key: string): Promise<void>;
}

// ─── Session Types ──────────────────────────────────────

export type SessionStatus =
    | "pending"
    | "active"
    | "processing"
    | "waiting_approval"
    | "completed"
    | "failed"
    | "cancelled";

export interface Session {
    id: string;
    userId: string;
    status: SessionStatus;
    channel: SessionChannel;
    createdAt: Date;
    updatedAt: Date;
    metadata?: Record<string, unknown>;
}

export type SessionChannel = "web" | "voice" | "telegram" | "discord" | "whatsapp" | "slack" | "imessage" | "signal" | "teams" | "api";

export interface SessionMessage {
    role: "user" | "assistant" | "tool" | "system";
    content: unknown;
    toolName?: string;
    timestamp: Date;
}

// ─── Skill Types (OpenClaw-inspired) ────────────────────

export interface SkillScript {
    name: string;
    file: string;
    description: string;
    parameters: ToolParameter[];
}

export interface SkillDefinition {
    name: string;
    slug: string;
    description: string;
    instructions: string;
    toolsRequired: string[];
    parameters?: ToolParameter[];
    scripts?: SkillScript[];
    skillDir?: string;
}

// ─── Voice Types ────────────────────────────────────────

export type STTProvider = "whisper" | "deepgram" | "google";
export type TTSProvider = "kokoro" | "elevenlabs" | "openai";

export interface VoiceConfig {
    sttProvider: STTProvider;
    ttsProvider: TTSProvider;
    language: string;
    voiceId?: string;
    vadSensitivity?: number;  // 0-1, higher = more sensitive
}

export interface AudioChunk {
    data: Buffer;
    sampleRate: number;
    channels: number;
    timestamp: number;
}

// ─── Notification Types ─────────────────────────────────

export type NotificationCategory =
    | "agent"
    | "automation"
    | "campaign"
    | "lead"
    | "competitor"
    | "system";

export type NotificationSeverity = "info" | "success" | "warning" | "critical";

export interface Notification {
    id: string;
    userId: string;
    category: NotificationCategory;
    type: string;
    title: string;
    body: string;
    severity: NotificationSeverity;
    isRead: boolean;
    actionUrl?: string;
    metadata?: Record<string, unknown>;
    createdAt: Date;
}

// ─── Event Types ────────────────────────────────────────

export type OrbisEvent =
    // ─── Session ────────────────────────────────────────
    | { type: "session.created"; session: Session }
    | { type: "session.message"; sessionId: string; message: SessionMessage }
    | { type: "session.completed"; sessionId: string }
    // ─── Tools ──────────────────────────────────────────
    | { type: "tool.started"; sessionId: string; toolName: string }
    | { type: "tool.completed"; sessionId: string; toolName: string; result: ToolResult }
    | { type: "tool.approval_required"; sessionId: string; approvalId: string; toolName: string; toolArgs: Record<string, unknown>; riskLevel: string }
    | { type: "tool.approval_result"; sessionId: string; approvalId: string; approved: boolean }
    // ─── Voice ──────────────────────────────────────────
    | { type: "voice.speech_start"; sessionId: string }
    | { type: "voice.speech_end"; sessionId: string; transcript: string }
    | { type: "voice.tts_start"; sessionId: string }
    | { type: "voice.tts_end"; sessionId: string }
    // ─── Notifications / Streaming ──────────────────────
    | { type: "notification.created"; notification: Notification }
    | { type: "stream.start"; sessionId: string }
    | { type: "stream.delta"; sessionId: string; text: string }
    | { type: "stream.end"; sessionId: string }
    // ─── CRM ────────────────────────────────────────────
    | { type: "crm.contact.created"; userId: string; contactId: string; name: string }
    | { type: "crm.contact.updated"; userId: string; contactId: string; changes: Record<string, unknown> }
    | { type: "crm.appointment.created"; userId: string; appointmentId: string; title: string; startAt: string }
    | { type: "crm.appointment.updated"; userId: string; appointmentId: string; changes: Record<string, unknown> }
    | { type: "crm.invoice.created"; userId: string; invoiceId: string; invoiceNumber: string; total: number }
    | { type: "crm.invoice.updated"; userId: string; invoiceId: string; status: string }
    | { type: "crm.deal.created"; userId: string; dealId: string; title: string; value: number }
    | { type: "crm.deal.updated"; userId: string; dealId: string; stage: string }
    // ─── Cognition ──────────────────────────────────────
    | { type: "cognition.reflection.completed"; sessionId: string; userId: string; insightCount: number }
    | { type: "cognition.evaluation.completed"; sessionId: string; userId: string; score: number; taskType: string }
    | { type: "cognition.entities.extracted"; userId: string; entityCount: number; relationshipCount: number }
    // ─── Scheduler ──────────────────────────────────────
    | { type: "scheduler.task.due"; taskId: string; taskName: string; userId: string }
    | { type: "scheduler.task.completed"; taskId: string; userId: string }
    | { type: "scheduler.task.failed"; taskId: string; userId: string; error: string }
    | { type: "scheduler.reminder.due"; userId: string; message: string }
    // ─── Proactive ──────────────────────────────────────
    | { type: "proactive.suggestions"; userId: string; suggestions: unknown[] }
    | { type: "proactive.appointment_reminder"; userId: string; appointmentId: string; title: string }
    | { type: "proactive.invoice_overdue"; userId: string; invoiceId: string; invoiceNumber: string }
    // ─── Sentinel ────────────────────────────────────────
    | { type: "sentinel.health_check"; status: string; issues: string[] }
    | { type: "sentinel.event"; userId?: string; eventType: string; severity: string; description: string }
    | { type: "sentinel.pattern_updated"; userId: string; patterns: Record<string, unknown> }
    // ─── Agent Protocol (A2A) ────────────────────────────
    | { type: "agent.task_received"; correlationId: string; callerAgentId: string }
    | { type: "agent.task_completed"; correlationId: string; durationMs: number }
    // ─── Canvas ─────────────────────────────────────────
    | { type: "canvas.updated"; sessionId: string; canvasId: string; version: number }
    // ─── Memory ─────────────────────────────────────────
    | { type: "memory.stored"; userId: string; key: string; category: string }
    // ─── Genome ───────────────────────────────────────────
    | { type: "genome.allele_selected"; userId: string; gene: string; variant: string; fitness: number }
    | { type: "genome.performance_recorded"; userId: string; gene: string; variant: string; score: number; fitness: number }
    | { type: "genome.mutation_created"; userId: string; gene: string; variant: string; parentVariant: string; generation: number }
    | { type: "genome.immune_block"; userId: string; gene: string; variant: string; drop: number }
    | { type: "genome.model_drift"; userId: string; previousModel: string; currentModel: string }
    | { type: "genome.experiment_significant"; userId: string; experimentId: number; gene: string; winner: string; pValue: number }
    | { type: "genome.splice_created"; userId: string; gene: string; variant: string; parents: [string, string] }
    // ─── Provider Rotation ────────────────────────────────
    | { type: "provider.switch"; fromProvider: string; toProvider: string; reason: string }
    | { type: "provider.circuit_open"; provider: string; failures: number; cooldownMs: number }
    | { type: "provider.circuit_close"; provider: string }
    | { type: "provider.retry"; provider: string; attempt: number; error: string }
    | { type: "provider.exhausted"; providers: string[]; lastError: string }
    // ─── Decision Ledger ──────────────────────────────────
    | { type: "ledger.entry.created"; sessionId: string; userId: string; ledgerId: string; triggerType: string; toolCount: number; iterationCount: number }
    | { type: "ledger.chain.verified"; sessionId: string; valid: boolean; totalEntries: number }
    | { type: "ledger.rollback.initiated"; sessionId: string; ledgerId: string; userId: string }
    | { type: "ledger.rollback.completed"; sessionId: string; ledgerId: string; status: string }
    // ─── Adaptive Security ──────────────────────────────
    | { type: "security.trust.updated"; userId: string; toolCategory: string; trustScore: number; mode: string }
    | { type: "security.auto_approved"; sessionId: string; userId: string; toolName: string; trustScore: number }
    | { type: "security.mode.changed"; userId: string; toolCategory: string; oldMode: string; newMode: string }
    // ─── Plugin lifecycle ───────────────────────────────
    | { type: "plugin.registered"; pluginName: string; toolCount: number }
    | { type: "plugin.error"; pluginName: string; toolName: string; error: string }
    // ─── Multi-Agent ─────────────────────────────────────
    | { type: "multi_agent.planning"; sessionId: string; goal: string }
    | { type: "multi_agent.delegating"; sessionId: string; agentId: string; agentRole: string; instruction: string }
    | { type: "multi_agent.synthesizing"; sessionId: string; agentCount: number }
    | { type: "multi_agent.completed"; sessionId: string; status: string; messageCount: number };

// ─── Cognition Types ────────────────────────────────────

export interface ThinkingBlock {
    raw: string;
    decomposition?: string;
    plan?: string;
    risks?: string;
}

export interface SelfEvaluation {
    score: number;
    taskType: string;
    reasoning: string;
    lessonsLearned: string[];
    toolPerformance: { tool: string; success: boolean; note?: string }[];
}

export interface Reflection {
    task: string;
    outcome: string;
    userInsights: string[];
    improvements: string[];
}

export interface CognitionConfig {
    enableThinking: boolean;
    enableReflection: boolean;
    enableEvaluation: boolean;
    enableKnowledgeGraph: boolean;
    enablePlanning: boolean;
    enableMetaCognition: boolean;
    enableProactive: boolean;
    enableAutoSkills: boolean;
    reflectionMinMessages: number;
    evaluationThreshold: number;
}

// ─── Knowledge Graph Types ──────────────────────────────

export interface Entity {
    id: number;
    name: string;
    entityType: string;
    properties: Record<string, unknown>;
}

export interface Relationship {
    sourceId: number;
    targetId: number;
    relationType: string;
    weight: number;
}

// ─── Planning Types ─────────────────────────────────────

export interface PlanStep {
    id: string;
    description: string;
    tool?: string;
    args?: Record<string, unknown>;
    dependsOn: string[];
    status: "pending" | "running" | "completed" | "failed";
    result?: unknown;
}

export interface TaskPlan {
    goal: string;
    steps: PlanStep[];
    created: Date;
}

// ─── Hub Types (Skill Registry) ────────────────────────

export interface HubSkillManifest {
    name: string;
    version: string;
    description: string;
    author: string;
    license: string;
    toolsRequired: string[];
    checksum: string;
    signature?: string;
    downloads: number;
    rating: number;
    verified: boolean;
}

export interface HubSearchResult {
    skills: HubSkillManifest[];
    total: number;
    page: number;
}

// ─── Multi-Agent Types ─────────────────────────────────

export interface AgentIdentity {
    id: string;
    name: string;
    role: string;
    capabilities: string[];
}

export interface AgentMessage {
    fromAgent: string;
    toAgent: string;
    content: string;
    type: "request" | "response" | "delegate" | "report";
    correlationId: string;
    timestamp: Date;
}

export interface MultiAgentSession {
    id: string;
    orchestratorId: string;
    agents: AgentIdentity[];
    goal: string;
    status: "active" | "completed" | "failed";
    messages: AgentMessage[];
    createdAt: Date;
}

// ─── Canvas Types ──────────────────────────────────────

export interface CanvasDocument {
    id: string;
    sessionId: string;
    title: string;
    content: string;
    contentType: "markdown" | "code" | "json" | "html";
    language?: string;
    version: number;
    createdAt: Date;
    updatedAt: Date;
}

export interface CanvasOperation {
    type: "insert" | "delete" | "replace";
    position: number;
    content?: string;
    length?: number;
    userId: string;
    timestamp: number;
}

// ─── File Types ────────────────────────────────────────

export interface FileMetadata {
    id: string;
    name: string;
    mimeType: string;
    size: number;
    path: string;
    userId: string;
    sessionId: string;
    createdAt: Date;
}

// ─── Sandbox Types ─────────────────────────────────────

export interface SandboxConfig {
    enabled: boolean;
    memoryLimitMb: number;
    cpuLimit: number;
    timeoutMs: number;
    networkEnabled: boolean;
    allowedDomains: string[];
}

export interface SandboxResult {
    exitCode: number;
    stdout: string;
    stderr: string;
    durationMs: number;
}
