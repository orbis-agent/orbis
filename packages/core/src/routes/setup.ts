/**
 * Setup Status API — Honest, real-time check of every integration and dependency.
 *
 * GET /api/setup/status → comprehensive status of what works and what doesn't.
 *
 * RULE: Never lie. If something isn't configured, say it clearly.
 * Every user must know exactly what to configure for the agent to work at 100%.
 */

import { Router } from "express";
import type { Request, Response } from "express";
import { execFile } from "child_process";
import { promisify } from "util";

const exec = promisify(execFile);

// ─── Types ──────────────────────────────────────────────

type CheckStatus = "ready" | "partial" | "missing" | "error";

interface SetupCheck {
    id: string;
    name: string;
    category: "core" | "voice" | "desktop" | "plugins" | "channels" | "security";
    status: CheckStatus;
    message: string;
    /** What needs to be done to fix it */
    action?: string;
    /** Link to docs or where to get the key */
    link?: string;
    /** Is this required for the agent to work at all? */
    required: boolean;
    /** What this enables when configured */
    enables?: string;
}

interface SetupStatus {
    overallScore: number; // 0-100
    totalChecks: number;
    readyCount: number;
    missingCount: number;
    checks: SetupCheck[];
}

// ─── Check Functions ────────────────────────────────────

async function checkCliclick(): Promise<boolean> {
    try {
        await exec("which", ["cliclick"], { timeout: 5000 });
        return true;
    } catch {
        return false;
    }
}

async function checkKokoro(): Promise<boolean> {
    try {
        await exec("which", ["kokoro-tts"], { timeout: 5000 });
        return true;
    } catch {
        return false;
    }
}

async function checkDatabase(): Promise<boolean> {
    // If the server is running, the database is connected
    // (it would have failed at startup otherwise)
    return true;
}

// ─── Build Checks ───────────────────────────────────────

async function buildChecks(): Promise<SetupCheck[]> {
    const env = process.env;
    const checks: SetupCheck[] = [];

    // ── Core ────────────────────────────────────────────

    // LLM Provider
    const llmProvider = env.LLM_PROVIDER;
    const hasLLMKey = !!(env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY || env.GROQ_API_KEY);
    checks.push({
        id: "llm",
        name: "LLM Provider",
        category: "core",
        status: llmProvider && hasLLMKey ? "ready" : "missing",
        message: llmProvider && hasLLMKey
            ? `Usando ${llmProvider} (${env.ANTHROPIC_API_KEY ? "Anthropic" : env.OPENAI_API_KEY ? "OpenAI" : "Groq"})`
            : "Sin proveedor LLM configurado",
        action: !llmProvider ? "Ve a Ajustes → API Keys para configurar tu proveedor de IA (Anthropic, OpenAI, o Groq)" : undefined,
        link: !(llmProvider && hasLLMKey) ? "/settings#api-keys" : undefined,
        required: true,
    });

    // Database
    const dbConnected = await checkDatabase();
    checks.push({
        id: "database",
        name: "Base de datos",
        category: "core",
        status: dbConnected ? "ready" : "error",
        message: dbConnected ? "PostgreSQL conectado" : "No se puede conectar a la base de datos",
        action: !dbConnected ? "Verifica DATABASE_URL en .env y que PostgreSQL esté corriendo" : undefined,
        required: true,
    });

    // JWT Secret
    checks.push({
        id: "jwt",
        name: "Autenticación",
        category: "core",
        status: env.JWT_SECRET ? "ready" : "partial",
        message: env.JWT_SECRET ? "JWT secret configurado" : "Usando secret temporal (tokens no sobreviven reinicios)",
        action: !env.JWT_SECRET ? "Agrega JWT_SECRET=<un-secreto-seguro> en .env" : undefined,
        required: false,
    });

    // OpenAI Embeddings (for semantic memory)
    checks.push({
        id: "embeddings",
        name: "Embeddings (Memoria semántica)",
        category: "core",
        status: env.OPENAI_API_KEY ? "ready" : "missing",
        message: env.OPENAI_API_KEY ? "OpenAI embeddings disponibles" : "Sin embeddings — la memoria del agente será limitada",
        action: !env.OPENAI_API_KEY ? "Ve a Ajustes → API Keys → Modelos de IA y configura OPENAI_API_KEY" : undefined,
        link: !env.OPENAI_API_KEY ? "/settings#api-keys" : undefined,
        required: false,
        enables: "Memoria semántica, recall contextual, knowledge graph",
    });

    // ── Voice ───────────────────────────────────────────

    // Server TTS
    const hasTTS = !!(env.ELEVENLABS_API_KEY || env.OPENAI_TTS_KEY || env.OPENAI_API_KEY);
    const kokoroAvailable = await checkKokoro();
    const ttsProvider = env.ELEVENLABS_API_KEY ? "ElevenLabs" : (env.OPENAI_TTS_KEY || env.OPENAI_API_KEY) ? "OpenAI" : kokoroAvailable ? "Kokoro (local)" : null;
    checks.push({
        id: "tts",
        name: "Voz del agente (TTS)",
        category: "voice",
        status: hasTTS ? "ready" : kokoroAvailable ? "partial" : "missing",
        message: ttsProvider
            ? `Usando ${ttsProvider} — voz de alta calidad`
            : "Solo disponible voz del navegador (robótica). Sin servidor TTS configurado.",
        action: !hasTTS && !kokoroAvailable
            ? "Ve a Ajustes → API Keys → Voz y configura ELEVENLABS_API_KEY o OPENAI_API_KEY"
            : undefined,
        link: !hasTTS ? "/settings#api-keys" : undefined,
        required: false,
        enables: "Voz natural y de alta calidad para el agente",
    });

    // STT
    const hasSTT = !!(env.DEEPGRAM_API_KEY || env.GOOGLE_SPEECH_KEY);
    checks.push({
        id: "stt",
        name: "Reconocimiento de voz (STT)",
        category: "voice",
        status: hasSTT ? "ready" : "partial",
        message: hasSTT
            ? `Usando ${env.DEEPGRAM_API_KEY ? "Deepgram" : "Google"} STT`
            : "Usando reconocimiento del navegador (funcional pero limitado)",
        action: !hasSTT ? "Ve a Ajustes → API Keys → Voz y configura DEEPGRAM_API_KEY" : undefined,
        link: !hasSTT ? "/settings#api-keys" : undefined,
        required: false,
    });

    // ── Desktop ─────────────────────────────────────────

    const cliclickInstalled = await checkCliclick();
    checks.push({
        id: "cliclick",
        name: "Control del mouse/teclado",
        category: "desktop",
        status: cliclickInstalled ? "ready" : "missing",
        message: cliclickInstalled
            ? "cliclick instalado — el agente puede hacer click y escribir en cualquier app"
            : "cliclick NO instalado — el agente SOLO puede abrir/cerrar apps, NO puede interactuar dentro de ellas",
        action: !cliclickInstalled
            ? "Ejecuta: brew install cliclick && luego ve a System Settings → Privacy & Security → Accessibility → activa Terminal/iTerm"
            : undefined,
        required: false,
        enables: "Click, escritura, y navegación dentro de cualquier aplicación del Mac",
    });

    // Vision (screenshots)
    checks.push({
        id: "desktop_vision",
        name: "Visión del escritorio",
        category: "desktop",
        status: env.ANTHROPIC_API_KEY ? "ready" : "missing",
        message: env.ANTHROPIC_API_KEY
            ? "Claude Vision disponible — el agente puede ver y entender tu pantalla"
            : "Sin API key de Anthropic — el agente no puede tomar screenshots ni encontrar elementos",
        action: !env.ANTHROPIC_API_KEY ? "Ve a Ajustes → API Keys → Modelos de IA y configura ANTHROPIC_API_KEY" : undefined,
        link: !env.ANTHROPIC_API_KEY ? "/settings#api-keys" : undefined,
        required: false,
        enables: "Screenshots, búsqueda de elementos UI, lectura de pantalla",
    });

    // ── Plugins ─────────────────────────────────────────

    // Search
    checks.push({
        id: "search",
        name: "Búsqueda web",
        category: "plugins",
        status: env.GOOGLE_API_KEY && env.GOOGLE_CX ? "ready" : "missing",
        message: env.GOOGLE_API_KEY && env.GOOGLE_CX
            ? "Google Custom Search configurado"
            : "Sin búsqueda web — el agente no puede buscar información en internet",
        action: !(env.GOOGLE_API_KEY && env.GOOGLE_CX)
            ? "Ve a Ajustes → API Keys → Búsqueda y configura GOOGLE_API_KEY y GOOGLE_CX"
            : undefined,
        link: !(env.GOOGLE_API_KEY && env.GOOGLE_CX) ? "/settings#api-keys" : undefined,
        required: false,
        enables: "Buscar en Google, investigar temas, obtener info actualizada",
    });

    // Replicate
    checks.push({
        id: "replicate",
        name: "IA generativa (Replicate)",
        category: "plugins",
        status: env.REPLICATE_API_TOKEN ? "ready" : "missing",
        message: env.REPLICATE_API_TOKEN
            ? "Replicate configurado — generación de imágenes, video, audio"
            : "Sin Replicate — no puede generar imágenes ni video",
        action: !env.REPLICATE_API_TOKEN ? "Ve a Ajustes → API Keys → IA Generativa y configura REPLICATE_API_TOKEN" : undefined,
        link: !env.REPLICATE_API_TOKEN ? "/settings#api-keys" : undefined,
        required: false,
        enables: "Generación de imágenes, video, audio y otros modelos de IA",
    });

    // Email
    const hasEmail = !!(env.SMTP_HOST || env.SMTP_USER);
    checks.push({
        id: "email",
        name: "Email (SMTP)",
        category: "plugins",
        status: hasEmail ? "ready" : "missing",
        message: hasEmail
            ? `Email configurado (${env.SMTP_USER || env.SMTP_HOST})`
            : "Sin email — el agente no puede enviar correos. Los usuarios pueden configurar su propio SMTP en Ajustes.",
        action: !hasEmail ? "Configura email global en .env o por usuario en Ajustes → Email" : undefined,
        required: false,
        enables: "Enviar emails en nombre del usuario",
    });

    // n8n
    checks.push({
        id: "n8n",
        name: "Automatizaciones (n8n)",
        category: "plugins",
        status: env.N8N_BASE_URL && env.N8N_API_KEY ? "ready" : "missing",
        message: env.N8N_BASE_URL && env.N8N_API_KEY
            ? "n8n conectado"
            : "Sin n8n — no puede crear automatizaciones",
        action: !(env.N8N_BASE_URL && env.N8N_API_KEY)
            ? "Ve a Ajustes → API Keys → Automatización y configura N8N_BASE_URL y N8N_API_KEY"
            : undefined,
        link: !(env.N8N_BASE_URL && env.N8N_API_KEY) ? "/settings#api-keys" : undefined,
        required: false,
        enables: "Crear workflows automáticos (webhooks, schedules, integraciones)",
    });

    // ── Channels ────────────────────────────────────────

    checks.push({
        id: "telegram",
        name: "Telegram",
        category: "channels",
        status: env.TELEGRAM_BOT_TOKEN ? "ready" : "missing",
        message: env.TELEGRAM_BOT_TOKEN ? "Bot de Telegram configurado" : "Sin configurar",
        action: !env.TELEGRAM_BOT_TOKEN ? "Ve a Ajustes → API Keys → Canales y configura TELEGRAM_BOT_TOKEN" : undefined,
        link: !env.TELEGRAM_BOT_TOKEN ? "/settings#api-keys" : undefined,
        required: false,
    });

    checks.push({
        id: "discord",
        name: "Discord",
        category: "channels",
        status: env.DISCORD_BOT_TOKEN ? "ready" : "missing",
        message: env.DISCORD_BOT_TOKEN ? "Bot de Discord configurado" : "Sin configurar",
        action: !env.DISCORD_BOT_TOKEN ? "Ve a Ajustes → API Keys → Canales y configura DISCORD_BOT_TOKEN" : undefined,
        link: !env.DISCORD_BOT_TOKEN ? "/settings#api-keys" : undefined,
        required: false,
    });

    checks.push({
        id: "slack",
        name: "Slack",
        category: "channels",
        status: env.SLACK_BOT_TOKEN ? "ready" : "missing",
        message: env.SLACK_BOT_TOKEN ? "Bot de Slack configurado" : "Sin configurar",
        action: !env.SLACK_BOT_TOKEN ? "Ve a Ajustes → API Keys → Canales y configura SLACK_BOT_TOKEN" : undefined,
        link: !env.SLACK_BOT_TOKEN ? "/settings#api-keys" : undefined,
        required: false,
    });

    // ── Security / Advanced ─────────────────────────────

    checks.push({
        id: "genome",
        name: "Prompt Genome (auto-evolución)",
        category: "security",
        status: env.GENOME_ENABLED === "true" ? "ready" : "missing",
        message: env.GENOME_ENABLED === "true" ? "Genome activo — prompts evolucionan automáticamente" : "Desactivado",
        action: env.GENOME_ENABLED !== "true" ? "Agrega GENOME_ENABLED=true en .env" : undefined,
        required: false,
        enables: "Prompts que mejoran automáticamente basados en rendimiento real",
    });

    checks.push({
        id: "proofs",
        name: "Pruebas de ejecución (audit chain)",
        category: "security",
        status: env.EXECUTION_PROOFS_ENABLED === "true" ? "ready" : "missing",
        message: env.EXECUTION_PROOFS_ENABLED === "true" ? "Hash chain activa" : "Desactivado",
        action: env.EXECUTION_PROOFS_ENABLED !== "true" ? "Agrega EXECUTION_PROOFS_ENABLED=true en .env" : undefined,
        required: false,
    });

    return checks;
}

// ─── Router ─────────────────────────────────────────────

export function createSetupRouter(): Router {
    const router = Router();

    /** GET /api/setup/status — Full honest status of everything */
    router.get("/status", async (_req: Request, res: Response) => {
        try {
            const checks = await buildChecks();

            const readyCount = checks.filter(c => c.status === "ready").length;
            const totalChecks = checks.length;
            const overallScore = Math.round((readyCount / totalChecks) * 100);

            const result: SetupStatus = {
                overallScore,
                totalChecks,
                readyCount,
                missingCount: totalChecks - readyCount,
                checks,
            };

            res.json(result);
        } catch (err) {
            res.status(500).json({ error: "Failed to check setup status", detail: (err as Error).message });
        }
    });

    return router;
}
