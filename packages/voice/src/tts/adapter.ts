/**
 * TTS Adapter Interface — Text-to-Speech provider abstraction.
 *
 * Implementations: Kokoro (local, free), ElevenLabs, OpenAI TTS.
 */

import type { AudioChunk } from "@orbis/shared";

export interface TTSAdapter {
    name: string;
    speak(text: string, language: string, onChunk: (chunk: AudioChunk) => void): Promise<void>;
    stop(): void;
}

/**
 * Kokoro TTS — Local, free, high-quality open-source TTS.
 * Requires kokoro-tts installed on the system.
 */
export class KokoroTTS implements TTSAdapter {
    name = "kokoro";
    private aborted = false;

    async speak(text: string, language: string, onChunk: (chunk: AudioChunk) => void): Promise<void> {
        this.aborted = false;

        const { execFile } = await import("child_process");
        const { promisify } = await import("util");
        const { readFile, unlink } = await import("fs/promises");
        const execFileAsync = promisify(execFile);

        const outPath = `/tmp/orbis-tts-${Date.now()}.wav`;

        try {
            await execFileAsync("kokoro-tts", [
                "--text", text,
                "--output", outPath,
                "--lang", language.substring(0, 2),
            ], { timeout: 30_000 });

            if (this.aborted) return;

            const audioData = await readFile(outPath);
            // Strip WAV header (44 bytes) and send PCM
            const pcm = audioData.subarray(44);

            // Send in chunks for streaming
            const chunkSize = 4096;
            for (let i = 0; i < pcm.length; i += chunkSize) {
                if (this.aborted) return;
                onChunk({
                    data: Buffer.from(pcm.subarray(i, i + chunkSize)),
                    sampleRate: 24000,
                    channels: 1,
                    timestamp: Date.now(),
                });
            }
        } catch (err) {
            if (!this.aborted) {
                console.error("[TTS] Kokoro error:", (err as Error).message);
            }
        } finally {
            await unlink(outPath).catch(() => {});
        }
    }

    stop(): void {
        this.aborted = true;
    }
}

/**
 * ElevenLabs TTS — High-quality, natural-sounding voices.
 */
export class ElevenLabsTTS implements TTSAdapter {
    name = "elevenlabs";
    private apiKey: string;
    private voiceId: string;
    private aborted = false;

    constructor(apiKey?: string, voiceId?: string) {
        this.apiKey = apiKey || process.env.ELEVENLABS_API_KEY || "";
        // Default: "Josh" — confident, natural male voice (JARVIS-like)
        this.voiceId = voiceId || process.env.ELEVENLABS_VOICE_ID || "TxGEqnHWrfWFTfGW9XjX";
    }

    async speak(text: string, _language: string, onChunk: (chunk: AudioChunk) => void): Promise<void> {
        this.aborted = false;

        const response = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${this.voiceId}/stream`,
            {
                method: "POST",
                headers: {
                    "xi-api-key": this.apiKey,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    text,
                    model_id: "eleven_multilingual_v2",
                    output_format: "pcm_24000",
                    voice_settings: {
                        stability: 0.5,
                        similarity_boost: 0.75,
                        style: 0.3,
                        use_speaker_boost: true,
                    },
                }),
            },
        );

        if (!response.ok || !response.body) {
            console.error("[TTS] ElevenLabs error:", response.statusText);
            return;
        }

        const reader = response.body.getReader();
        while (true) {
            if (this.aborted) { reader.cancel(); return; }
            const { done, value } = await reader.read();
            if (done) break;

            onChunk({
                data: Buffer.from(value),
                sampleRate: 24000,
                channels: 1,
                timestamp: Date.now(),
            });
        }
    }

    stop(): void {
        this.aborted = true;
    }
}

/**
 * OpenAI TTS — Good quality, simple API.
 */
export class OpenAITTS implements TTSAdapter {
    name = "openai";
    private apiKey: string;
    private aborted = false;

    constructor(apiKey?: string) {
        this.apiKey = apiKey || process.env.OPENAI_TTS_KEY || process.env.OPENAI_API_KEY || "";
    }

    async speak(text: string, _language: string, onChunk: (chunk: AudioChunk) => void): Promise<void> {
        this.aborted = false;

        const response = await fetch("https://api.openai.com/v1/audio/speech", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${this.apiKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                model: "tts-1-hd",
                input: text,
                voice: process.env.OPENAI_TTS_VOICE || "onyx",
                response_format: "pcm",
            }),
        });

        if (!response.ok || !response.body) {
            console.error("[TTS] OpenAI error:", response.statusText);
            return;
        }

        const reader = response.body.getReader();
        while (true) {
            if (this.aborted) { reader.cancel(); return; }
            const { done, value } = await reader.read();
            if (done) break;

            onChunk({
                data: Buffer.from(value),
                sampleRate: 24000,
                channels: 1,
                timestamp: Date.now(),
            });
        }
    }

    stop(): void {
        this.aborted = true;
    }
}
