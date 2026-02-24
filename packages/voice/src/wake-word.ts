/**
 * Wake Word Detection — "Hey Orbis" local detection.
 *
 * Features:
 * - Lightweight keyword spotting using sliding window energy detection
 * - Configurable wake phrase (default: "orbis")
 * - Sensitivity adjustment (0-1)
 * - Cooldown period to prevent double-triggers
 * - Works with raw PCM audio (16kHz, 16-bit, mono)
 *
 * Architecture:
 * - Phase 1 (current): STT-based detection — continuously transcribe
 *   short audio windows and check for the wake phrase
 * - Phase 2 (future): Local ML model (Porcupine/OpenWakeWord) for
 *   lower latency and CPU usage
 *
 * Integration:
 * - Used in voice pipeline before full STT processing
 * - When wake word detected, switches to active listening mode
 * - After response, returns to wake word detection mode
 */

export interface WakeWordConfig {
    phrase: string;
    sensitivity: number;      // 0-1, higher = more sensitive (more false positives)
    cooldownMs: number;       // Min time between triggers
    silenceThresholdDb: number; // Below this = silence (skip STT)
    windowSizeMs: number;     // Audio window size for detection
}

export type WakeWordCallback = (confidence: number) => void;

const DEFAULT_CONFIG: WakeWordConfig = {
    phrase: "orbis",
    sensitivity: 0.6,
    cooldownMs: 2000,
    silenceThresholdDb: -40,
    windowSizeMs: 2000,
};

export class WakeWordDetector {
    private config: WakeWordConfig;
    private callback: WakeWordCallback | null = null;
    private lastTrigger = 0;
    private audioBuffer: Buffer[] = [];
    private bufferDurationMs = 0;
    private active = false;
    private sttEndpoint: string;

    // Alternative wake phrases (fuzzy matching)
    private readonly alternativePhrases: string[];

    constructor(
        sttEndpoint: string = "http://localhost:3001/stt",
        config?: Partial<WakeWordConfig>,
    ) {
        this.config = { ...DEFAULT_CONFIG, ...config };
        this.sttEndpoint = sttEndpoint;

        // Build fuzzy alternatives for the wake phrase
        const phrase = this.config.phrase.toLowerCase();
        this.alternativePhrases = [
            phrase,
            `hey ${phrase}`,
            `ok ${phrase}`,
            `oye ${phrase}`,
            `hola ${phrase}`,
        ];
    }

    /** Start listening for the wake word */
    start(callback: WakeWordCallback): void {
        this.callback = callback;
        this.active = true;
        this.audioBuffer = [];
        this.bufferDurationMs = 0;
        console.log(`[WAKE] Listening for "${this.config.phrase}"...`);
    }

    /** Stop listening */
    stop(): void {
        this.active = false;
        this.callback = null;
        this.audioBuffer = [];
        this.bufferDurationMs = 0;
    }

    /** Feed audio data (PCM 16kHz, 16-bit, mono) */
    async feedAudio(chunk: Buffer): Promise<boolean> {
        if (!this.active) return false;

        // Check energy level (skip silence)
        const rms = calculateRMS(chunk);
        const db = 20 * Math.log10(rms / 32768 + 1e-10);

        if (db < this.config.silenceThresholdDb) {
            return false;
        }

        // Accumulate audio
        this.audioBuffer.push(chunk);
        // PCM 16kHz 16-bit mono = 32000 bytes/sec
        this.bufferDurationMs += (chunk.length / 32000) * 1000;

        // Check if we have enough audio for a window
        if (this.bufferDurationMs < this.config.windowSizeMs) {
            return false;
        }

        // Check cooldown
        if (Date.now() - this.lastTrigger < this.config.cooldownMs) {
            this.audioBuffer = [];
            this.bufferDurationMs = 0;
            return false;
        }

        // Transcribe the window
        const combined = Buffer.concat(this.audioBuffer);
        this.audioBuffer = [];
        this.bufferDurationMs = 0;

        try {
            const transcript = await this.transcribe(combined);
            const detected = this.matchWakePhrase(transcript);

            if (detected) {
                this.lastTrigger = Date.now();
                const confidence = this.calculateConfidence(transcript);
                console.log(`[WAKE] Detected "${this.config.phrase}" (confidence: ${confidence.toFixed(2)})`);

                if (this.callback) {
                    this.callback(confidence);
                }
                return true;
            }
        } catch {
            // STT error — skip this window
        }

        return false;
    }

    /** Check if wake phrase is detected in transcript */
    private matchWakePhrase(transcript: string): boolean {
        const text = transcript.toLowerCase().trim();
        if (!text) return false;

        // Exact or fuzzy match against alternatives
        for (const phrase of this.alternativePhrases) {
            if (text.includes(phrase)) return true;

            // Levenshtein distance for fuzzy matching
            const words = text.split(/\s+/);
            for (const word of words) {
                const distance = levenshteinDistance(word, this.config.phrase);
                const maxLen = Math.max(word.length, this.config.phrase.length);
                const similarity = 1 - distance / maxLen;

                if (similarity >= this.config.sensitivity) {
                    return true;
                }
            }
        }

        return false;
    }

    private calculateConfidence(transcript: string): number {
        const text = transcript.toLowerCase();
        // Exact match = 1.0
        if (text.includes(this.config.phrase)) return 1.0;
        if (text.includes(`hey ${this.config.phrase}`)) return 0.95;

        // Fuzzy match = lower confidence
        const words = text.split(/\s+/);
        let bestSimilarity = 0;
        for (const word of words) {
            const distance = levenshteinDistance(word, this.config.phrase);
            const maxLen = Math.max(word.length, this.config.phrase.length);
            bestSimilarity = Math.max(bestSimilarity, 1 - distance / maxLen);
        }
        return bestSimilarity;
    }

    private async transcribe(audio: Buffer): Promise<string> {
        const res = await fetch(this.sttEndpoint, {
            method: "POST",
            headers: { "Content-Type": "audio/pcm" },
            body: audio,
        });
        if (!res.ok) return "";
        const data: any = await res.json();
        return data.text || "";
    }
}

// ─── Helpers ────────────────────────────────────────────

function calculateRMS(buffer: Buffer): number {
    let sum = 0;
    const samples = buffer.length / 2; // 16-bit = 2 bytes per sample
    for (let i = 0; i < buffer.length; i += 2) {
        const sample = buffer.readInt16LE(i);
        sum += sample * sample;
    }
    return Math.sqrt(sum / samples);
}

function levenshteinDistance(a: string, b: string): number {
    const matrix: number[][] = [];
    for (let i = 0; i <= b.length; i++) matrix[i] = [i];
    for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            const cost = a[j - 1] === b[i - 1] ? 0 : 1;
            matrix[i][j] = Math.min(
                matrix[i - 1][j] + 1,
                matrix[i][j - 1] + 1,
                matrix[i - 1][j - 1] + cost,
            );
        }
    }

    return matrix[b.length][a.length];
}
