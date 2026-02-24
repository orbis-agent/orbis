/**
 * @orbis/voice — Real-time voice pipeline.
 *
 * Pipeline: Mic → VAD → STT → Core Agent → TTS → Speaker
 *
 * The voice server connects to the core agent via WebSocket
 * and exposes its own WebSocket for browser clients (WebRTC signaling).
 */

export { VoiceServer } from "./server.js";
export { VoicePipeline } from "./pipeline.js";
export { createSTT, createTTS } from "./providers.js";
export type { STTAdapter } from "./stt/adapter.js";
export type { TTSAdapter } from "./tts/adapter.js";
export type { VADAdapter } from "./vad/adapter.js";

/** Convenience: start the voice server with env-configured providers */
export function startVoiceServer(): void {
    // Lazy imports to avoid circular dependency issues
    import("./providers.js").then(({ createSTT, createTTS }) => {
        import("./server.js").then(({ VoiceServer }) => {
            const server = new VoiceServer(createSTT, createTTS);
            server.start();
        });
    });
}
