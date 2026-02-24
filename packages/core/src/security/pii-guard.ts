/**
 * PII Guard — Detect and redact personally identifiable information.
 *
 * Scans text for: SSN, credit cards (Luhn), phone numbers, emails,
 * CURP (Mexican national ID).
 *
 * Config: SECURITY_PII_REDACTION (default "true")
 */

import { logger } from "../logger.js";

const log = logger.child({ module: "pii-guard" });

const PII_ENABLED = process.env.SECURITY_PII_REDACTION !== "false";

interface PiiPattern {
    name: string;
    regex: RegExp;
    replacement: string;
    validate?: (match: string) => boolean;
}

function luhnCheck(match: string): boolean {
    const digits = match.replace(/[-\s]/g, "");
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let isDouble = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let digit = parseInt(digits[i], 10);
        if (isDouble) {
            digit *= 2;
            if (digit > 9) digit -= 9;
        }
        sum += digit;
        isDouble = !isDouble;
    }
    return sum % 10 === 0;
}

const PII_PATTERNS: PiiPattern[] = [
    {
        name: "SSN",
        regex: /\b(\d{3}[-\s]?\d{2}[-\s]?\d{4})\b/g,
        replacement: "[SSN REDACTED]",
        validate: (match) => {
            const d = match.replace(/[-\s]/g, "");
            if (d.startsWith("000") || d.startsWith("666")) return false;
            if (d.substring(3, 5) === "00") return false;
            if (d.substring(5) === "0000") return false;
            return true;
        },
    },
    {
        name: "CREDIT_CARD",
        regex: /\b(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4})\b/g,
        replacement: "[CARD REDACTED]",
        validate: luhnCheck,
    },
    {
        name: "CREDIT_CARD_AMEX",
        regex: /\b(\d{4}[-\s]?\d{6}[-\s]?\d{5})\b/g,
        replacement: "[CARD REDACTED]",
        validate: luhnCheck,
    },
    {
        name: "PHONE_US",
        regex: /\b(\+?1[-.\s]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})\b/g,
        replacement: "[PHONE REDACTED]",
    },
    {
        name: "PHONE_INTL",
        regex: /\b(\+\d{1,3}[-.\s]?\d{2,4}[-.\s]?\d{3,4}[-.\s]?\d{3,4})\b/g,
        replacement: "[PHONE REDACTED]",
    },
    {
        name: "EMAIL_INLINE",
        regex: /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g,
        replacement: "[EMAIL REDACTED]",
    },
    {
        name: "CURP_MX",
        regex: /\b([A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z\d]{2})\b/g,
        replacement: "[CURP REDACTED]",
    },
];

/** Check if text contains PII */
export function containsPii(text: string): { found: boolean; types: string[] } {
    if (!PII_ENABLED || !text) return { found: false, types: [] };
    const types: string[] = [];
    for (const pattern of PII_PATTERNS) {
        const matches = text.match(pattern.regex);
        if (matches) {
            const valid = pattern.validate
                ? matches.some(m => pattern.validate!(m))
                : true;
            if (valid) types.push(pattern.name);
        }
    }
    return { found: types.length > 0, types };
}

/** Patterns the agent needs to function (email, phone) — only redacted for storage export */
const AGENT_FUNCTIONAL_PATTERNS = new Set(["EMAIL_INLINE", "PHONE_US", "PHONE_INTL"]);

/** Redact PII from text. Mode "full" redacts everything; "storage" keeps agent-functional data (emails, phones) */
export function redactPii(text: string, mode: "full" | "storage" = "full"): string {
    if (!PII_ENABLED || !text) return text;
    let result = text;
    for (const pattern of PII_PATTERNS) {
        // In "storage" mode, skip patterns the agent needs (emails, phones)
        if (mode === "storage" && AGENT_FUNCTIONAL_PATTERNS.has(pattern.name)) continue;
        result = result.replace(pattern.regex, (match) => {
            if (pattern.validate && !pattern.validate(match)) return match;
            return pattern.replacement;
        });
    }
    return result;
}

/** Log PII detection event for audit */
export function auditPiiDetection(context: string, piiTypes: string[], userId?: string): void {
    log.warn({ context, piiTypes, userId }, "PII detected and redacted");
}
