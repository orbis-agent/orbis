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
    | "skill";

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

export type SessionChannel = "web" | "voice" | "telegram" | "api";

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
    | { type: "session.created"; session: Session }
    | { type: "session.message"; sessionId: string; message: SessionMessage }
    | { type: "session.completed"; sessionId: string }
    | { type: "tool.started"; sessionId: string; toolName: string }
    | { type: "tool.completed"; sessionId: string; toolName: string; result: ToolResult }
    | { type: "voice.speech_start"; sessionId: string }
    | { type: "voice.speech_end"; sessionId: string; transcript: string }
    | { type: "voice.tts_start"; sessionId: string }
    | { type: "voice.tts_end"; sessionId: string }
    | { type: "notification.created"; notification: Notification };
