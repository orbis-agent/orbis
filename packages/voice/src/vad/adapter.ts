/**
 * VAD (Voice Activity Detection) — Detect when the user is speaking.
 *
 * Prevents sending silence to STT, saving processing and API costs.
 */

import type { AudioChunk } from "@orbis/shared";

export interface VADAdapter {
    name: string;
    detect(chunk: AudioChunk): Promise<boolean>;
    reset(): void;
}

/**
 * Energy-based VAD — Simple, zero-dependency voice detection.
 * Works by comparing RMS energy against a threshold.
 * Good enough for most use cases.
 */
export class EnergyVAD implements VADAdapter {
    name = "energy";
    private threshold: number;
    private speechFrames = 0;
    private silenceFrames = 0;
    private readonly SPEECH_THRESHOLD_FRAMES = 3;   // Need 3 consecutive speech frames
    private readonly SILENCE_THRESHOLD_FRAMES = 15;  // 15 silence frames to end utterance

    constructor(threshold: number = 0.01) {
        this.threshold = threshold;
    }

    async detect(chunk: AudioChunk): Promise<boolean> {
        const rms = this.calculateRMS(chunk.data);

        if (rms > this.threshold) {
            this.speechFrames++;
            this.silenceFrames = 0;
            return this.speechFrames >= this.SPEECH_THRESHOLD_FRAMES;
        } else {
            this.silenceFrames++;
            if (this.silenceFrames >= this.SILENCE_THRESHOLD_FRAMES) {
                this.speechFrames = 0;
            }
            // Still "speaking" if we haven't hit enough silence frames
            return this.speechFrames >= this.SPEECH_THRESHOLD_FRAMES &&
                   this.silenceFrames < this.SILENCE_THRESHOLD_FRAMES;
        }
    }

    reset(): void {
        this.speechFrames = 0;
        this.silenceFrames = 0;
    }

    private calculateRMS(data: Buffer): number {
        let sum = 0;
        const samples = data.length / 2; // 16-bit PCM
        for (let i = 0; i < data.length; i += 2) {
            const sample = data.readInt16LE(i) / 32768; // Normalize to -1..1
            sum += sample * sample;
        }
        return Math.sqrt(sum / samples);
    }
}
