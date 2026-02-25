/**
 * TTS REST endpoint — Converts text to speech using server-side providers.
 *
 * POST /api/tts  { text, language? }  → audio/wav or audio/mpeg
 *
 * Uses whichever TTS provider is configured (ElevenLabs > OpenAI > Kokoro).
 * Falls back to 503 if no server TTS is available.
 */

import { Router } from "express";
import type { Request, Response } from "express";

export type TTSProviderType = "elevenlabs" | "openai" | "kokoro" | "none";

interface TTSConfig {
    provider: TTSProviderType;
    elevenLabsKey?: string;
    elevenLabsVoiceId?: string;
    openaiKey?: string;
    openaiVoice?: string;
}

function detectTTSConfig(): TTSConfig {
    if (process.env.ELEVENLABS_API_KEY) {
        return {
            provider: "elevenlabs",
            elevenLabsKey: process.env.ELEVENLABS_API_KEY,
            elevenLabsVoiceId: process.env.ELEVENLABS_VOICE_ID || "TxGEqnHWrfWFTfGW9XjX",
        };
    }
    if (process.env.OPENAI_TTS_KEY || process.env.OPENAI_API_KEY) {
        return {
            provider: "openai",
            openaiKey: process.env.OPENAI_TTS_KEY || process.env.OPENAI_API_KEY,
            openaiVoice: process.env.OPENAI_TTS_VOICE || "onyx",
        };
    }
    // Kokoro check: we can't easily verify if the binary is installed here,
    // so we mark it as available if TTS_PROVIDER=kokoro is set
    if (process.env.TTS_PROVIDER === "kokoro") {
        return { provider: "kokoro" };
    }
    return { provider: "none" };
}

/** Generate audio from ElevenLabs */
async function elevenLabsTTS(text: string, config: TTSConfig): Promise<{ data: Buffer; contentType: string }> {
    const voiceId = config.elevenLabsVoiceId || "TxGEqnHWrfWFTfGW9XjX";
    const response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
        {
            method: "POST",
            headers: {
                "xi-api-key": config.elevenLabsKey!,
                "Content-Type": "application/json",
                "Accept": "audio/mpeg",
            },
            body: JSON.stringify({
                text,
                model_id: "eleven_multilingual_v2",
                output_format: "mp3_44100_128",
                voice_settings: {
                    stability: 0.5,
                    similarity_boost: 0.75,
                    style: 0.3,
                    use_speaker_boost: true,
                },
            }),
        },
    );

    if (!response.ok) {
        throw new Error(`ElevenLabs error: ${response.status} ${response.statusText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    return { data: Buffer.from(arrayBuffer), contentType: "audio/mpeg" };
}

/** Generate audio from OpenAI TTS */
async function openaiTTS(text: string, config: TTSConfig): Promise<{ data: Buffer; contentType: string }> {
    const response = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${config.openaiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: "tts-1-hd",
            input: text,
            voice: config.openaiVoice || "onyx",
            response_format: "mp3",
        }),
    });

    if (!response.ok) {
        throw new Error(`OpenAI TTS error: ${response.status} ${response.statusText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    return { data: Buffer.from(arrayBuffer), contentType: "audio/mpeg" };
}

/** Generate audio from Kokoro (local) */
async function kokoroTTS(text: string, language: string): Promise<{ data: Buffer; contentType: string }> {
    const { execFile } = await import("child_process");
    const { promisify } = await import("util");
    const { readFile, unlink } = await import("fs/promises");
    const execFileAsync = promisify(execFile);

    const outPath = `/tmp/orbis-tts-rest-${Date.now()}.wav`;

    try {
        await execFileAsync("kokoro-tts", [
            "--text", text,
            "--output", outPath,
            "--lang", language.substring(0, 2),
        ], { timeout: 30_000 });

        const audioData = await readFile(outPath);
        return { data: audioData, contentType: "audio/wav" };
    } finally {
        await unlink(outPath).catch(() => {});
    }
}

export function createTTSRouter(): Router {
    const router = Router();
    const ttsConfig = detectTTSConfig();

    /** GET /api/tts/status — What TTS provider is available */
    router.get("/status", (_req: Request, res: Response) => {
        res.json({
            provider: ttsConfig.provider,
            available: ttsConfig.provider !== "none",
            voice: ttsConfig.provider === "elevenlabs"
                ? (ttsConfig.elevenLabsVoiceId || "Josh")
                : ttsConfig.provider === "openai"
                    ? (ttsConfig.openaiVoice || "onyx")
                    : ttsConfig.provider === "kokoro" ? "kokoro" : null,
        });
    });

    /** POST /api/tts — Convert text to speech audio */
    router.post("/", async (req: Request, res: Response) => {
        const { text, language } = req.body as { text?: string; language?: string };

        if (!text || text.trim().length === 0) {
            res.status(400).json({ error: "Text is required" });
            return;
        }

        if (text.length > 5000) {
            res.status(400).json({ error: "Text too long (max 5000 chars)" });
            return;
        }

        if (ttsConfig.provider === "none") {
            res.status(503).json({
                error: "No server TTS configured",
                setup: "Set ELEVENLABS_API_KEY or OPENAI_API_KEY (or OPENAI_TTS_KEY) in your .env file",
            });
            return;
        }

        try {
            let result: { data: Buffer; contentType: string };

            switch (ttsConfig.provider) {
                case "elevenlabs":
                    result = await elevenLabsTTS(text, ttsConfig);
                    break;
                case "openai":
                    result = await openaiTTS(text, ttsConfig);
                    break;
                case "kokoro":
                    result = await kokoroTTS(text, language || "es-ES");
                    break;
                default:
                    res.status(503).json({ error: "No TTS provider available" });
                    return;
            }

            res.setHeader("Content-Type", result.contentType);
            res.setHeader("Content-Length", result.data.length);
            res.setHeader("Cache-Control", "no-cache");
            res.send(result.data);
        } catch (err) {
            console.error("[TTS] Error:", (err as Error).message);
            res.status(500).json({ error: "TTS generation failed", detail: (err as Error).message });
        }
    });

    return router;
}
