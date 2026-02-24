/** Configuration collected from the interactive wizard */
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
}
