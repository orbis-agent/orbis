/**
 * @script imap-read
 * @description Read recent emails from the inbox via IMAP
 * @param {string} folder - Mailbox folder to read from, default INBOX (optional)
 * @param {number} limit - Maximum number of emails to fetch, default 10 (optional)
 * @param {string} search - Search/filter text to match in subject or from (optional)
 */

import { ImapFlow } from "imapflow";

interface Args {
    folder?: string;
    limit?: number;
    search?: string;
}

interface EmailMessage {
    uid: number;
    subject: string;
    from: string;
    to: string;
    date: string;
    preview: string;
    flags: string[];
}

function output(result: { success: boolean; data?: unknown; error?: string }) {
    console.log(JSON.stringify(result));
    process.exit(result.success ? 0 : 1);
}

async function main() {
    const rawArgs = process.argv[2];
    let args: Args = {};

    if (rawArgs) {
        try {
            args = JSON.parse(rawArgs);
        } catch {
            output({ success: false, error: "Invalid JSON arguments" });
            return;
        }
    }

    const host = process.env.IMAP_HOST;
    const port = parseInt(process.env.IMAP_PORT || "993", 10);
    const user = process.env.IMAP_USER;
    const pass = process.env.IMAP_PASS;

    if (!host || !user || !pass) {
        output({
            success: false,
            error: "Email not configured. Please set up your email account first via Settings or POST /api/email/config",
        });
        return;
    }

    const folder = args.folder || "INBOX";
    const limit = Math.min(args.limit || 10, 50);

    const client = new ImapFlow({
        host,
        port,
        secure: port === 993,
        auth: { user, pass },
        logger: false,
    });

    try {
        await client.connect();
        const lock = await client.getMailboxLock(folder);

        try {
            const messages: EmailMessage[] = [];

            // Fetch the most recent messages
            const totalMessages = client.mailbox?.exists || 0;
            if (totalMessages === 0) {
                output({ success: true, data: { messages: [], total: 0, folder } });
                return;
            }

            const startSeq = Math.max(1, totalMessages - limit + 1);
            const range = `${startSeq}:*`;

            for await (const msg of client.fetch(range, {
                envelope: true,
                flags: true,
                bodyStructure: true,
                source: false,
            })) {
                const envelope = msg.envelope;
                const fromAddr = envelope.from?.[0];
                const toAddr = envelope.to?.[0];

                const email: EmailMessage = {
                    uid: msg.uid,
                    subject: envelope.subject || "(no subject)",
                    from: fromAddr
                        ? `${fromAddr.name || ""} <${fromAddr.address || ""}>`.trim()
                        : "unknown",
                    to: toAddr
                        ? `${toAddr.name || ""} <${toAddr.address || ""}>`.trim()
                        : "unknown",
                    date: envelope.date?.toISOString() || "",
                    preview: "",
                    flags: Array.from(msg.flags || []),
                };

                // Apply search filter if provided
                if (args.search) {
                    const searchLower = args.search.toLowerCase();
                    const matchesSubject = email.subject.toLowerCase().includes(searchLower);
                    const matchesFrom = email.from.toLowerCase().includes(searchLower);
                    if (!matchesSubject && !matchesFrom) continue;
                }

                messages.push(email);
            }

            // Return most recent first
            messages.reverse();

            output({
                success: true,
                data: {
                    messages: messages.slice(0, limit),
                    total: totalMessages,
                    folder,
                    fetched: messages.length,
                },
            });
        } finally {
            lock.release();
        }
    } catch (err) {
        output({
            success: false,
            error: `Failed to read emails: ${(err as Error).message}`,
        });
    } finally {
        await client.logout().catch(() => {});
    }
}

main();
