/**
 * Security Gate — Centralized security checks for all tool executions.
 *
 * Ported from Jarvis's battle-tested security layer:
 * - URL safety (SSRF prevention with numeric IP parsing)
 * - Command whitelisting
 * - Input validation
 * - Risk-based approval
 */

import type { RiskLevel, ToolDefinition } from "@orbis/shared";
import { SecurityError, ValidationError } from "@orbis/shared";

// ─── URL Security ───────────────────────────────────────

const BLOCKED_DOMAINS = new Set([
    "chase.com", "wellsfargo.com", "bankofamerica.com",
    "paypal.com", "venmo.com", "stripe.com",
]);

/**
 * Check if a hostname resolves to a private/internal IP address.
 * Catches bypass techniques: decimal IPs, hex, octal, shorthand, URL-encoded.
 */
function isPrivateOrReservedHost(hostname: string): boolean {
    let decoded: string;
    try {
        decoded = decodeURIComponent(hostname).toLowerCase();
    } catch {
        return true;
    }

    if (decoded === "localhost" || decoded === "[::1]") return true;

    const numericIp = parseNumericIp(decoded);
    if (numericIp) decoded = numericIp;

    const privatePatterns = [
        /^127\./,
        /^10\./,
        /^172\.(1[6-9]|2[0-9]|3[01])\./,
        /^192\.168\./,
        /^169\.254\./,
        /^0\.0\.0\.0$/,
        /^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./,
        /^198\.1[89]\./,
        /^fc/i,
        /^fe80/i,
    ];

    for (const pattern of privatePatterns) {
        if (pattern.test(decoded)) return true;
    }

    const metadataPatterns = [
        /metadata\.google/i,
        /\.internal\./i,
        /\.local$/i,
    ];
    for (const pattern of metadataPatterns) {
        if (pattern.test(decoded)) return true;
    }

    return false;
}

function parseNumericIp(host: string): string | null {
    if (/^\d+$/.test(host)) {
        const num = parseInt(host, 10);
        if (num >= 0 && num <= 0xFFFFFFFF) {
            return [(num >>> 24) & 0xFF, (num >>> 16) & 0xFF, (num >>> 8) & 0xFF, num & 0xFF].join(".");
        }
    }
    if (/^0x[0-9a-f]+$/i.test(host)) {
        const num = parseInt(host, 16);
        if (num >= 0 && num <= 0xFFFFFFFF) {
            return [(num >>> 24) & 0xFF, (num >>> 16) & 0xFF, (num >>> 8) & 0xFF, num & 0xFF].join(".");
        }
    }
    const octalMatch = host.match(/^(0\d+)\.(0?\d+)\.(0?\d+)\.(0?\d+)$/);
    if (octalMatch) {
        const octets = octalMatch.slice(1).map(o =>
            o.startsWith("0") && o.length > 1 ? parseInt(o, 8) : parseInt(o, 10),
        );
        if (octets.every(o => o >= 0 && o <= 255)) return octets.join(".");
    }
    const parts = host.split(".");
    if (parts.length === 2 && parts.every(p => /^\d+$/.test(p))) {
        return `${parts[0]}.0.0.${parts[1]}`;
    }
    return null;
}

export function isUrlSafe(url: string): boolean {
    try {
        let decodedUrl: string;
        try { decodedUrl = decodeURIComponent(url); } catch { decodedUrl = url; }
        const parsed = new URL(decodedUrl);
        if (!["http:", "https:"].includes(parsed.protocol)) return false;
        if (BLOCKED_DOMAINS.has(parsed.hostname)) return false;
        if (isPrivateOrReservedHost(parsed.hostname)) return false;
        return true;
    } catch {
        return false;
    }
}

// ─── Input Validation ───────────────────────────────────

export function validateUrl(url: string): void {
    if (!url || typeof url !== "string") throw new ValidationError("URL is required", "url");
    if (url.length > 2048) throw new ValidationError("URL too long (max 2048)", "url");
    try { new URL(url); } catch { throw new ValidationError("Invalid URL format", "url"); }
    if (!isUrlSafe(url)) throw new SecurityError("URL blocked by security policy");
}

export function validateString(value: string, field: string, maxLength: number = 1000): void {
    if (!value || typeof value !== "string") throw new ValidationError(`${field} is required`, field);
    if (value.length > maxLength) throw new ValidationError(`${field} too long (max ${maxLength})`, field);
}

export function validateEmail(email: string): void {
    validateString(email, "email", 254);
    const emails = email.split(",").map(e => e.trim()).filter(Boolean);
    const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    for (const e of emails) {
        if (!regex.test(e)) throw new ValidationError(`Invalid email: ${e}`, "email");
    }
}

// ─── Risk Assessment ────────────────────────────────────

export class SecurityGate {
    private approvalCallback?: (toolName: string, args: Record<string, unknown>) => Promise<boolean>;

    /** Set a callback for tools that require user approval */
    onApprovalRequired(cb: (toolName: string, args: Record<string, unknown>) => Promise<boolean>) {
        this.approvalCallback = cb;
    }

    /** Check if a tool execution should proceed */
    async checkTool(
        tool: ToolDefinition,
        args: Record<string, unknown>,
    ): Promise<{ allowed: boolean; reason?: string }> {
        // Auto-validate URL parameters
        if (args.url && typeof args.url === "string") {
            try { validateUrl(args.url); }
            catch (err) { return { allowed: false, reason: (err as Error).message }; }
        }

        // High/critical risk tools need approval
        if (tool.riskLevel === "high" || tool.riskLevel === "critical") {
            if (this.approvalCallback) {
                const approved = await this.approvalCallback(tool.name, args);
                if (!approved) return { allowed: false, reason: "User denied approval" };
            } else {
                return { allowed: false, reason: `Tool "${tool.name}" requires approval (risk: ${tool.riskLevel})` };
            }
        }

        return { allowed: true };
    }
}
