export interface OrbisConfig {
    projectName: string;
    deployment: "local" | "vps";
    provider: "anthropic" | "openai" | "ollama" | "groq";
    apiKey: string;
    channels: string[];
    plugins: string[];
    cognition: string[];
    database: "docker" | "external";
    databaseUrl: string;
    adminEmail: string;
    adminPassword: string;
    jwtSecret: string;
    domain?: string;
    // Channel tokens (collected during wizard)
    discordToken?: string;
    discordClientId?: string;
    slackBotToken?: string;
    slackAppToken?: string;
    telegramToken?: string;
    // Agent personalization
    agentName: string;
    agentTone: string;
    agentLang: string;
    customInstructions?: string;
}
