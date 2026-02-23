/**
 * @script smtp-verify
 * @description Test the SMTP email configuration to verify it works
 */

import { createTransport } from "nodemailer";

function output(result: { success: boolean; data?: unknown; error?: string }) {
    console.log(JSON.stringify(result));
    process.exit(result.success ? 0 : 1);
}

async function main() {
    const host = process.env.SMTP_HOST;
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
        output({
            success: false,
            error: "Email not configured. Please set up your email account via Settings or POST /api/email/config",
        });
        return;
    }

    const transporter = createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
    });

    try {
        await transporter.verify();

        output({
            success: true,
            data: {
                status: "connected",
                host,
                port,
                email: user,
                fromName: process.env.SMTP_FROM_NAME || "Orbis",
            },
        });
    } catch (err) {
        output({
            success: false,
            error: `SMTP connection failed: ${(err as Error).message}`,
        });
    } finally {
        transporter.close();
    }
}

main();
