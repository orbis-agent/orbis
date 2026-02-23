/**
 * Email Plugin — Send emails via SMTP with per-user configuration.
 *
 * Priority: User's configured email provider → Global env vars fallback.
 * Supports HTML, templates with {{variable}} substitution, and SMTP verification.
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";
import { createTransport, type Transporter } from "nodemailer";

// ─── Transporter Factory ───────────────────────────────

function getTransporter(context: ToolContext): Transporter {
    // Priority 1: Per-user config from context
    if (context.emailConfig) {
        return createTransport({
            host: context.emailConfig.host,
            port: context.emailConfig.port,
            secure: context.emailConfig.secure,
            auth: {
                user: context.emailConfig.user,
                pass: context.emailConfig.pass,
            },
        });
    }

    // Priority 2: Global env vars (backward compatible)
    const host = process.env.SMTP_HOST;
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
        throw new Error(
            "Email not configured. Set up your email provider in settings, " +
            "or set SMTP_HOST, SMTP_USER, SMTP_PASS environment variables.",
        );
    }

    return createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
    });
}

function getFromAddress(context: ToolContext): string {
    if (context.emailConfig) {
        const name = context.emailConfig.fromName || "Orbis Agent";
        return `"${name}" <${context.emailConfig.user}>`;
    }
    const name = process.env.SMTP_FROM_NAME || "Orbis Agent";
    const email = process.env.SMTP_USER;
    return `"${name}" <${email}>`;
}

// ─── Tool Definitions ──────────────────────────────────

const tools: ToolDefinition[] = [
    {
        name: "email_send",
        description: "Send an email via SMTP. Uses the user's configured email provider or falls back to system SMTP. Requires user approval before sending.",
        category: "email",
        riskLevel: "high",
        cost: 3,
        parameters: [
            { name: "to", type: "string", description: "Recipient email address (comma-separated for multiple)", required: true },
            { name: "subject", type: "string", description: "Email subject line", required: true },
            { name: "body", type: "string", description: "Email body content", required: true },
            { name: "html", type: "boolean", description: "Whether body is HTML (default: false)", required: false, default: false },
            { name: "cc", type: "string", description: "CC recipients (comma-separated)", required: false },
            { name: "bcc", type: "string", description: "BCC recipients (comma-separated)", required: false },
            { name: "replyTo", type: "string", description: "Reply-to email address", required: false },
        ],
    },
    {
        name: "email_send_template",
        description: "Send a templated email with variable substitution. Useful for campaigns and personalized outreach.",
        category: "email",
        riskLevel: "high",
        cost: 3,
        parameters: [
            { name: "to", type: "string", description: "Recipient email address", required: true },
            { name: "subject", type: "string", description: "Subject with {{variable}} placeholders", required: true },
            { name: "template", type: "string", description: "HTML template with {{variable}} placeholders", required: true },
            { name: "variables", type: "object", description: "Key-value pairs for template substitution", required: true },
        ],
    },
    {
        name: "email_verify",
        description: "Verify email configuration by testing the SMTP connection. Does not send any email.",
        category: "email",
        riskLevel: "low",
        cost: 1,
        parameters: [],
    },
];

// ─── Plugin ────────────────────────────────────────────

const plugin: OrbisPlugin = {
    name: "email",
    version: "0.3.0",
    description: "Email sending via SMTP with per-user provider configuration",
    tools,

    async execute(toolName, params, context): Promise<ToolResult> {
        switch (toolName) {
            case "email_send": {
                try {
                    const transport = getTransporter(context);
                    const from = getFromAddress(context);

                    const mailOptions: Record<string, unknown> = {
                        from,
                        to: params.to as string,
                        subject: params.subject as string,
                    };

                    if (params.html) {
                        mailOptions.html = params.body as string;
                    } else {
                        mailOptions.text = params.body as string;
                    }

                    if (params.cc) mailOptions.cc = params.cc as string;
                    if (params.bcc) mailOptions.bcc = params.bcc as string;
                    if (params.replyTo) mailOptions.replyTo = params.replyTo as string;

                    const info = await transport.sendMail(mailOptions as any);
                    transport.close();

                    return {
                        success: true,
                        data: {
                            messageId: info.messageId,
                            to: params.to,
                            subject: params.subject,
                            accepted: info.accepted,
                            rejected: info.rejected,
                            from,
                        },
                    };
                } catch (err) {
                    return { success: false, error: (err as Error).message };
                }
            }

            case "email_send_template": {
                try {
                    const transport = getTransporter(context);
                    const from = getFromAddress(context);
                    const variables = (params.variables || {}) as Record<string, string>;
                    let subject = params.subject as string;
                    let html = params.template as string;

                    // Replace {{variable}} placeholders
                    for (const [key, value] of Object.entries(variables)) {
                        const pattern = new RegExp(`\\{\\{${key}\\}\\}`, "g");
                        subject = subject.replace(pattern, value);
                        html = html.replace(pattern, value);
                    }

                    const info = await transport.sendMail({
                        from,
                        to: params.to as string,
                        subject,
                        html,
                    });
                    transport.close();

                    return {
                        success: true,
                        data: {
                            messageId: info.messageId,
                            to: params.to,
                            subject,
                            accepted: info.accepted,
                            from,
                        },
                    };
                } catch (err) {
                    return { success: false, error: (err as Error).message };
                }
            }

            case "email_verify": {
                try {
                    const transport = getTransporter(context);
                    await transport.verify();
                    const host = context.emailConfig?.host || process.env.SMTP_HOST || "unknown";
                    transport.close();

                    return {
                        success: true,
                        data: {
                            message: "SMTP connection verified successfully",
                            host,
                            source: context.emailConfig ? "user_config" : "env_vars",
                        },
                    };
                } catch (err) {
                    return { success: false, error: `SMTP verification failed: ${(err as Error).message}` };
                }
            }

            default:
                return { success: false, error: `Unknown tool: ${toolName}` };
        }
    },
};

export default plugin;
