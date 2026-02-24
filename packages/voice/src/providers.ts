/**
 * Voice Provider Factory — Instantiate STT/TTS from environment variables.
 *
 * STT_PROVIDER: "whisper" (default) | "deepgram"
 * TTS_PROVIDER: "kokoro" (default) | "elevenlabs" | "openai"
 */

import type { STTAdapter } from "./stt/adapter.js";
import type { TTSAdapter } from "./tts/adapter.js";
import { WhisperSTT, DeepgramSTT } from "./stt/adapter.js";
import { KokoroTTS, ElevenLabsTTS, OpenAITTS } from "./tts/adapter.js";

export function createSTT(): STTAdapter {
    const provider = (process.env.STT_PROVIDER || "whisper").toLowerCase();

    switch (provider) {
        case "deepgram": {
            const key = process.env.DEEPGRAM_API_KEY;
            if (!key) {
                console.warn("[VOICE] DEEPGRAM_API_KEY not set — falling back to Whisper STT");
                return new WhisperSTT();
            }
            console.log("[VOICE] Using Deepgram STT");
            return new DeepgramSTT(key);
        }
        case "whisper":
        default:
            console.log("[VOICE] Using Whisper STT (local)");
            return new WhisperSTT();
    }
}

export function createTTS(): TTSAdapter {
    const provider = (process.env.TTS_PROVIDER || "kokoro").toLowerCase();

    switch (provider) {
        case "elevenlabs": {
            const key = process.env.ELEVENLABS_API_KEY;
            if (!key) {
                console.warn("[VOICE] ELEVENLABS_API_KEY not set — falling back to Kokoro TTS");
                return new KokoroTTS();
            }
            const voiceId = process.env.ELEVENLABS_VOICE_ID;
            console.log("[VOICE] Using ElevenLabs TTS");
            return new ElevenLabsTTS(key, voiceId);
        }
        case "openai": {
            const key = process.env.OPENAI_TTS_KEY || process.env.OPENAI_API_KEY;
            if (!key) {
                console.warn("[VOICE] OPENAI_API_KEY not set — falling back to Kokoro TTS");
                return new KokoroTTS();
            }
            console.log("[VOICE] Using OpenAI TTS");
            return new OpenAITTS(key);
        }
        case "kokoro":
        default:
            console.log("[VOICE] Using Kokoro TTS (local)");
            return new KokoroTTS();
    }
}
