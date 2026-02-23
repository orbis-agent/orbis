/**
 * @script smtp-send
 * @description Send an email via SMTP using the user's configured email account
 * @param {string} to - Recipient email address (required)
 * @param {string} subject - Email subject line (required)
 * @param {string} body - Email body content, supports HTML (required)
 * @param {string} cc - CC recipients, comma-separated (optional)
 * @param {string} bcc - BCC recipients, comma-separated (optional)
 */

import { createTransport } from "nodemailer";

interface Args {
    to: string;
    subject: string;
    body: string;
    cc?: string;
    bcc?: string;
}

function output(result: { success: boolean; data?: unknown; error?: string }) {
    console.log(JSON.stringify(result));
    process.exit(result.success ? 0 : 1);
}

async function main() {
    const rawArgs = process.argv[2];
    if (!rawArgs) {
        output({ success: false, error: "No arguments provided. Required: to, subject, body" });
        return;
    }

    let args: Args;
    try {
        args = JSON.parse(rawArgs);
    } catch {
        output({ success: false, error: "Invalid JSON arguments" });
        return;
    }

    if (!args.to || !args.subject || !args.body) {
        output({ success: false, error: "Missing required fields: to, subject, body" });
        return;
    }

    const host = process.env.SMTP_HOST;
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
        output({
            success: false,
            error: "Email not configured. Please set up your email account first via Settings or POST /api/email/config",
        });
        return;
    }

    const transporter = createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
    });

    const fromName = process.env.SMTP_FROM_NAME || "Orbis";

    try {
        const info = await transporter.sendMail({
            from: `"${fromName}" <${user}>`,
            to: args.to,
            cc: args.cc || undefined,
            bcc: args.bcc || undefined,
            subject: args.subject,
            html: args.body,
            text: args.body.replace(/<[^>]*>/g, ""),
        });

        output({
            success: true,
            data: {
                messageId: info.messageId,
                to: args.to,
                subject: args.subject,
                accepted: info.accepted,
            },
        });
    } catch (err) {
        output({
            success: false,
            error: `Failed to send email: ${(err as Error).message}`,
        });
    } finally {
        transporter.close();
    }
}

main();
