/**
 * Orbis error types — consistent error handling across all packages.
 */

export class OrbisError extends Error {
    public readonly code: string;
    public readonly statusCode: number;

    constructor(message: string, code: string, statusCode: number = 500) {
        super(message);
        this.name = "OrbisError";
        this.code = code;
        this.statusCode = statusCode;
    }
}

export class ProviderError extends OrbisError {
    public readonly provider: string;

    constructor(message: string, provider: string) {
        super(message, "PROVIDER_ERROR", 502);
        this.name = "ProviderError";
        this.provider = provider;
    }
}

export class ToolError extends OrbisError {
    public readonly toolName: string;

    constructor(message: string, toolName: string) {
        super(message, "TOOL_ERROR", 500);
        this.name = "ToolError";
        this.toolName = toolName;
    }
}

export class SecurityError extends OrbisError {
    constructor(message: string) {
        super(message, "SECURITY_ERROR", 403);
        this.name = "SecurityError";
    }
}

export class ValidationError extends OrbisError {
    public readonly field: string;

    constructor(message: string, field: string) {
        super(message, "VALIDATION_ERROR", 400);
        this.name = "ValidationError";
        this.field = field;
    }
}

export class RateLimitError extends OrbisError {
    public readonly retryAfterMs: number;

    constructor(message: string, retryAfterMs: number) {
        super(message, "RATE_LIMIT", 429);
        this.name = "RateLimitError";
        this.retryAfterMs = retryAfterMs;
    }
}
