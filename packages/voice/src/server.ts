/**
 * Voice Server — WebSocket server for real-time voice communication.
 *
 * Browser connects via WebSocket, sends audio chunks, receives audio back.
 * The server manages the voice pipeline per session.
 */

import express from "express";
import { createServer as createHttpServer } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { VoicePipeline } from "./pipeline.js";
import { EnergyVAD } from "./vad/adapter.js";
import type { STTAdapter } from "./stt/adapter.js";
import type { TTSAdapter } from "./tts/adapter.js";
import type { AudioChunk } from "@orbis/shared";

const VOICE_PORT = parseInt(process.env.VOICE_PORT || "3001", 10);
const VOICE_HOST = process.env.HOST || "127.0.0.1";
const CORE_WS_URL = process.env.CORE_WS_URL || "ws://localhost:3000/ws";

interface VoiceSession {
    pipeline: VoicePipeline;
    coreWs: WebSocket;
}

export class VoiceServer {
    private sessions = new Map<string, VoiceSession>();
    private sttFactory: () => STTAdapter;
    private ttsFactory: () => TTSAdapter;

    constructor(
        sttFactory: () => STTAdapter,
        ttsFactory: () => TTSAdapter,
    ) {
        this.sttFactory = sttFactory;
        this.ttsFactory = ttsFactory;
    }

    start(): void {
        const app = express();
        const server = createHttpServer(app);
        const wss = new WebSocketServer({ server, path: "/voice" });

        app.get("/health", (_req, res) => {
            res.json({ status: "ok", activeSessions: this.sessions.size });
        });

        // HTTP STT endpoint for Telegram and other clients
        app.post("/stt", express.raw({ type: "audio/*", limit: "10mb" }), async (req, res) => {
            try {
                const stt = this.sttFactory();
                const audioBuffer = Buffer.from(req.body as Buffer);
                const language = (req.query.lang as string) || "es";
                const chunk: AudioChunk = {
                    data: audioBuffer,
                    sampleRate: 16000,
                    channels: 1,
                    timestamp: Date.now(),
                };
                const text = await stt.transcribe([chunk], language);
                res.json({ text });
            } catch (err) {
                res.status(500).json({ error: (err as Error).message });
            }
        });

        wss.on("connection", (ws, req) => {
            const url = new URL(req.url || "/", `http://${req.headers.host}`);
            const sessionId = url.searchParams.get("session");
            const userId = url.searchParams.get("user") || "anonymous";
            const language = url.searchParams.get("lang") || "es";

            if (!sessionId) {
                ws.close(4001, "Missing session ID");
                return;
            }

            console.log(`[VOICE] Client connected: ${sessionId}`);

            // Connect to core agent
            const coreWs = new WebSocket(`${CORE_WS_URL}?session=${sessionId}`);

            const stt = this.sttFactory();
            const tts = this.ttsFactory();
            const vad = new EnergyVAD();

            const pipeline = new VoicePipeline({
                stt,
                tts,
                vad,
                language,
                onTranscript: async (text, onTextDelta) => {
                    // Send transcript to core agent and wait for response
                    return new Promise((resolve) => {
                        coreWs.send(JSON.stringify({
                            type: "message",
                            userId,
                            content: text,
                            channel: "voice",
                        }));

                        const handler = (raw: Buffer) => {
                            try {
                                const msg = JSON.parse(raw.toString());
                                if (msg.type === "stream.delta" && onTextDelta) {
                                    onTextDelta(msg.text);
                                }
                                if (msg.type === "response") {
                                    coreWs.removeListener("message", handler);
                                    resolve(msg.content);
                                }
                            } catch { /* ignore parse errors */ }
                        };
                        coreWs.on("message", handler);

                        // Timeout after 60s
                        setTimeout(() => {
                            coreWs.removeListener("message", handler);
                            resolve("Lo siento, hubo un problema procesando tu solicitud.");
                        }, 60_000);
                    });
                },
                onSpeechStart: () => {
                    ws.send(JSON.stringify({ type: "speech_start" }));
                },
                onSpeechEnd: () => {
                    ws.send(JSON.stringify({ type: "speech_end" }));
                },
                onTTSStart: () => {
                    ws.send(JSON.stringify({ type: "tts_start" }));
                },
                onTTSEnd: () => {
                    ws.send(JSON.stringify({ type: "tts_end" }));
                },
            });

            // Forward TTS audio back to client
            pipeline.on("audio_out", (chunk: AudioChunk) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(chunk.data);
                }
            });

            // Forward state changes
            pipeline.on("state", (state: string) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "state", state }));
                }
            });

            // Forward transcripts
            pipeline.on("transcript", (text: string) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "transcript", text }));
                }
            });

            this.sessions.set(sessionId, { pipeline, coreWs });
            pipeline.start();

            // Handle incoming audio from client
            ws.on("message", (data, isBinary) => {
                if (isBinary) {
                    // Binary = audio data
                    pipeline.processAudio({
                        data: Buffer.from(data as Buffer),
                        sampleRate: 16000,
                        channels: 1,
                        timestamp: Date.now(),
                    });
                } else {
                    // Text = control messages
                    try {
                        const msg = JSON.parse(data.toString());
                        if (msg.type === "interrupt") {
                            pipeline.interrupt();
                        }
                    } catch { /* ignore */ }
                }
            });

            ws.on("close", () => {
                console.log(`[VOICE] Client disconnected: ${sessionId}`);
                pipeline.stop();
                coreWs.close();
                this.sessions.delete(sessionId);
            });

            coreWs.on("error", (err) => {
                console.error(`[VOICE] Core WS error:`, err.message);
            });
        });

        server.listen(VOICE_PORT, VOICE_HOST, () => {
            console.log(`[VOICE] Voice server running on ${VOICE_HOST}:${VOICE_PORT}`);
            console.log(`[VOICE] WebSocket: ws://${VOICE_HOST}:${VOICE_PORT}/voice`);
        });
    }
}
