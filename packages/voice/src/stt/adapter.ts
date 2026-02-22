/**
 * STT Adapter Interface — Speech-to-Text provider abstraction.
 *
 * Implementations: Whisper (local), Deepgram, Google Speech.
 */

import type { AudioChunk } from "@orbis/shared";

export interface STTAdapter {
    name: string;
    transcribe(chunks: AudioChunk[], language: string): Promise<string>;
}

/**
 * Whisper STT — Local, free, no API key needed.
 * Requires whisper.cpp or faster-whisper installed on the system.
 */
export class WhisperSTT implements STTAdapter {
    name = "whisper";

    async transcribe(chunks: AudioChunk[], language: string): Promise<string> {
        // Combine chunks into single PCM buffer
        const pcm = Buffer.concat(chunks.map(c => c.data));

        // Shell out to whisper.cpp for transcription
        const { execFile } = await import("child_process");
        const { promisify } = await import("util");
        const { writeFile, unlink } = await import("fs/promises");
        const execFileAsync = promisify(execFile);

        // Write PCM to temp WAV file
        const tmpPath = `/tmp/orbis-stt-${Date.now()}.wav`;
        await writeFile(tmpPath, createWavHeader(pcm, chunks[0]?.sampleRate || 16000));

        try {
            const { stdout } = await execFileAsync("whisper", [
                tmpPath,
                "--language", language.substring(0, 2),
                "--model", "base",
                "--output_format", "txt",
                "--no_speech_threshold", "0.6",
            ], { timeout: 30_000 });

            return stdout.trim();
        } catch (err) {
            console.error("[STT] Whisper error:", (err as Error).message);
            return "";
        } finally {
            await unlink(tmpPath).catch(() => {});
        }
    }
}

/**
 * Deepgram STT — Fast, accurate, affordable API.
 */
export class DeepgramSTT implements STTAdapter {
    name = "deepgram";
    private apiKey: string;

    constructor(apiKey?: string) {
        this.apiKey = apiKey || process.env.DEEPGRAM_API_KEY || "";
    }

    async transcribe(chunks: AudioChunk[], language: string): Promise<string> {
        const pcm = Buffer.concat(chunks.map(c => c.data));
        const wav = createWavHeader(pcm, chunks[0]?.sampleRate || 16000);

        const response = await fetch(
            `https://api.deepgram.com/v1/listen?language=${language.substring(0, 2)}&model=nova-2`,
            {
                method: "POST",
                headers: {
                    "Authorization": `Token ${this.apiKey}`,
                    "Content-Type": "audio/wav",
                },
                body: wav,
            },
        );

        if (!response.ok) {
            console.error("[STT] Deepgram error:", response.statusText);
            return "";
        }

        const data: any = await response.json();
        return data.results?.channels?.[0]?.alternatives?.[0]?.transcript || "";
    }
}

/** Create a minimal WAV header for PCM data */
function createWavHeader(pcmData: Buffer, sampleRate: number): Buffer {
    const header = Buffer.alloc(44);
    const channels = 1;
    const bitsPerSample = 16;
    const byteRate = sampleRate * channels * (bitsPerSample / 8);
    const blockAlign = channels * (bitsPerSample / 8);

    header.write("RIFF", 0);
    header.writeUInt32LE(36 + pcmData.length, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write("data", 36);
    header.writeUInt32LE(pcmData.length, 40);

    return Buffer.concat([header, pcmData]);
}
