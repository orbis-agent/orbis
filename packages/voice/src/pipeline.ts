/**
 * Voice Pipeline — The core audio processing chain.
 *
 * Audio In → VAD (detect speech) → STT (transcribe) → Agent → TTS (synthesize) → Audio Out
 *
 * Features:
 * - Barge-in: User can interrupt agent while it's speaking
 * - VAD: Only process audio when speech is detected (saves STT costs)
 * - Streaming TTS: Start speaking as soon as first chunk is ready
 * - Audio feedback prevention: Mute mic while TTS plays
 */

import { EventEmitter } from "events";
import type { STTAdapter } from "./stt/adapter.js";
import type { TTSAdapter } from "./tts/adapter.js";
import type { VADAdapter } from "./vad/adapter.js";
import type { AudioChunk } from "@orbis/shared";

export interface PipelineConfig {
    stt: STTAdapter;
    tts: TTSAdapter;
    vad: VADAdapter;
    language: string;
    onTranscript: (text: string) => Promise<string>;  // Send to agent, get response
    onSpeechStart?: () => void;
    onSpeechEnd?: () => void;
    onTTSStart?: () => void;
    onTTSEnd?: () => void;
}

export type PipelineState = "idle" | "listening" | "processing" | "speaking";

export class VoicePipeline extends EventEmitter {
    private state: PipelineState = "idle";
    private isSpeaking = false;
    private audioBuffer: AudioChunk[] = [];
    private speechStartTime = 0;
    private config: PipelineConfig;
    private cooldownTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(config: PipelineConfig) {
        super();
        this.config = config;
    }

    get currentState(): PipelineState {
        return this.state;
    }

    /** Start the pipeline — begin listening for voice input */
    async start(): Promise<void> {
        this.state = "listening";
        this.emit("state", this.state);
        console.log("[VOICE] Pipeline started — listening");
    }

    /** Stop the pipeline */
    async stop(): Promise<void> {
        this.state = "idle";
        if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
        this.audioBuffer = [];
        this.emit("state", this.state);
        console.log("[VOICE] Pipeline stopped");
    }

    /** Feed audio data into the pipeline */
    async processAudio(chunk: AudioChunk): Promise<void> {
        if (this.state === "idle") return;

        // Prevent audio feedback — ignore input while TTS is playing
        if (this.isSpeaking) return;

        // VAD: Check if this chunk contains speech
        const isSpeech = await this.config.vad.detect(chunk);

        if (isSpeech) {
            if (this.state === "listening") {
                // Speech started
                this.state = "listening";
                this.speechStartTime = Date.now();
                this.audioBuffer = [];
                this.config.onSpeechStart?.();
                this.emit("speech_start");
            }
            this.audioBuffer.push(chunk);
        } else if (this.audioBuffer.length > 0) {
            // Silence after speech — process the utterance
            const speechDuration = Date.now() - this.speechStartTime;

            // Ignore very short sounds (< 300ms) — likely noise
            if (speechDuration < 300) {
                this.audioBuffer = [];
                return;
            }

            this.config.onSpeechEnd?.();
            this.emit("speech_end");

            await this.processUtterance(this.audioBuffer);
            this.audioBuffer = [];
        }
    }

    /** Barge-in: Stop TTS and start listening again */
    interrupt(): void {
        if (this.isSpeaking) {
            this.isSpeaking = false;
            this.config.tts.stop();
            this.config.onTTSEnd?.();
            this.emit("tts_end");
            this.state = "listening";
            this.emit("state", this.state);
            console.log("[VOICE] Interrupted — listening again");
        }
    }

    /** Process a complete utterance: STT → Agent → TTS */
    private async processUtterance(chunks: AudioChunk[]): Promise<void> {
        this.state = "processing";
        this.emit("state", this.state);

        try {
            // STT: Audio → Text
            const transcript = await this.config.stt.transcribe(chunks, this.config.language);
            if (!transcript || transcript.trim().length === 0) {
                this.state = "listening";
                this.emit("state", this.state);
                return;
            }

            console.log(`[VOICE] Transcript: "${transcript}"`);
            this.emit("transcript", transcript);

            // Agent: Text → Response
            const response = await this.config.onTranscript(transcript);
            console.log(`[VOICE] Response: "${response.substring(0, 100)}..."`);
            this.emit("response", response);

            // TTS: Response → Audio
            this.state = "speaking";
            this.isSpeaking = true;
            this.emit("state", this.state);
            this.config.onTTSStart?.();
            this.emit("tts_start");

            await this.config.tts.speak(response, this.config.language, (audioChunk) => {
                if (!this.isSpeaking) return; // Interrupted
                this.emit("audio_out", audioChunk);
            });

            // Done speaking — cooldown before listening again
            this.isSpeaking = false;
            this.config.onTTSEnd?.();
            this.emit("tts_end");

            // 300ms cooldown to prevent echo pickup
            this.cooldownTimer = setTimeout(() => {
                if (this.state !== "idle") {
                    this.state = "listening";
                    this.emit("state", this.state);
                }
            }, 300);

        } catch (err) {
            console.error("[VOICE] Pipeline error:", (err as Error).message);
            this.isSpeaking = false;
            this.state = "listening";
            this.emit("state", this.state);
            this.emit("error", err);
        }
    }
}
