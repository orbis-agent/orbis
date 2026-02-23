/**
 * Email Provider Templates — Pre-configured SMTP settings for major providers.
 *
 * Users only need to provide their email address and app password.
 * The template supplies host, port, and security settings.
 */

export interface EmailProviderTemplate {
    name: string;
    displayName: string;
    host: string;
    port: number;
    secure: boolean;
    note?: string;
}

export const EMAIL_PROVIDERS: Record<string, EmailProviderTemplate> = {
    gmail: {
        name: "gmail",
        displayName: "Gmail",
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
        note: "Requires an App Password. Enable 2FA in your Google Account, then create an App Password at myaccount.google.com/apppasswords",
    },
    outlook: {
        name: "outlook",
        displayName: "Outlook / Hotmail",
        host: "smtp-mail.outlook.com",
        port: 587,
        secure: false,
    },
    yahoo: {
        name: "yahoo",
        displayName: "Yahoo Mail",
        host: "smtp.mail.yahoo.com",
        port: 587,
        secure: false,
        note: "Requires an App Password. Generate one in Yahoo Account Security settings.",
    },
    icloud: {
        name: "icloud",
        displayName: "iCloud Mail",
        host: "smtp.mail.me.com",
        port: 587,
        secure: false,
        note: "Requires an App-Specific Password from appleid.apple.com",
    },
    protonmail: {
        name: "protonmail",
        displayName: "ProtonMail (Bridge)",
        host: "127.0.0.1",
        port: 1025,
        secure: false,
        note: "Requires ProtonMail Bridge running locally",
    },
    zoho: {
        name: "zoho",
        displayName: "Zoho Mail",
        host: "smtp.zoho.com",
        port: 587,
        secure: false,
    },
    aol: {
        name: "aol",
        displayName: "AOL Mail",
        host: "smtp.aol.com",
        port: 587,
        secure: false,
    },
    office365: {
        name: "office365",
        displayName: "Office 365",
        host: "smtp.office365.com",
        port: 587,
        secure: false,
    },
    gmx: {
        name: "gmx",
        displayName: "GMX Mail",
        host: "mail.gmx.com",
        port: 587,
        secure: false,
    },
    yandex: {
        name: "yandex",
        displayName: "Yandex Mail",
        host: "smtp.yandex.com",
        port: 465,
        secure: true,
    },
    mailru: {
        name: "mailru",
        displayName: "Mail.ru",
        host: "smtp.mail.ru",
        port: 465,
        secure: true,
    },
    fastmail: {
        name: "fastmail",
        displayName: "Fastmail",
        host: "smtp.fastmail.com",
        port: 465,
        secure: true,
    },
};

/** Get a provider template by name, or null if not found */
export function getProviderTemplate(provider: string): EmailProviderTemplate | null {
    return EMAIL_PROVIDERS[provider] || null;
}

/** List all available provider names */
export function listEmailProviders(): EmailProviderTemplate[] {
    return Object.values(EMAIL_PROVIDERS);
}
