/**
 * useVoice — React hook for voice interaction with Orbis.
 *
 * Manages:
 * - Authenticated WebSocket connection to voice server
 * - Microphone capture via Web Audio API
 * - Audio playback of TTS responses
 * - Pipeline state tracking
 *
 * Security:
 * - Token sent as first WebSocket message (not in URL)
 * - Audio streaming only starts after auth confirmation
 */

import { useState, useRef, useCallback, useEffect } from "react";
import { getAccessToken } from "../auth/api.js";

type VoiceState = "idle" | "listening" | "processing" | "speaking";

interface UseVoiceReturn {
    state: VoiceState;
    isListening: boolean;
    isSpeaking: boolean;
    isAvailable: boolean;
    transcript: string;
    start: () => Promise<void>;
    stop: () => void;
    interrupt: () => void;
}

export function useVoice(sessionId: string | null): UseVoiceReturn {
    const [state, setState] = useState<VoiceState>("idle");
    const [transcript, setTranscript] = useState("");
    const [available, setAvailable] = useState(true);
    const wsRef = useRef<WebSocket | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const processorRef = useRef<ScriptProcessorNode | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const audioQueueRef = useRef<AudioBuffer[]>([]);

    // Check if voice server is reachable (once on mount)
    useEffect(() => {
        const controller = new AbortController();
        fetch("/voice", { method: "GET", signal: controller.signal })
            .then(res => setAvailable(res.ok))
            .catch(() => setAvailable(false));
        return () => controller.abort();
    }, []);

    const start = useCallback(async () => {
        if (!sessionId) return;
        if (!available) {
            console.warn("Voice server not available — use text mode");
            return;
        }

        const token = getAccessToken();
        if (!token) return;

        // Get microphone access
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true },
            });
        } catch {
            console.warn("Microphone access denied");
            return;
        }
        streamRef.current = stream;

        // Set up audio processing
        const audioContext = new AudioContext({ sampleRate: 16000 });
        audioContextRef.current = audioContext;
        const source = audioContext.createMediaStreamSource(stream);
        const processor = audioContext.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        // Connect to voice server (no token in URL)
        const wsUrl = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/voice?session=${sessionId}&lang=es`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.binaryType = "arraybuffer";

        ws.onopen = () => {
            // Authenticate via first message (token never in URL)
            ws.send(JSON.stringify({ type: "auth", token }));
        };

        ws.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
                // Binary = TTS audio, play it
                playAudio(event.data, audioContext);
            } else {
                // JSON control message
                try {
                    const msg = JSON.parse(event.data);

                    // Auth confirmed — start streaming audio
                    if (msg.type === "auth" && msg.status === "ok") {
                        setState("listening");

                        processor.onaudioprocess = (e) => {
                            if (ws.readyState !== WebSocket.OPEN) return;
                            const input = e.inputBuffer.getChannelData(0);
                            const pcm16 = new Int16Array(input.length);
                            for (let i = 0; i < input.length; i++) {
                                pcm16[i] = Math.max(-32768, Math.min(32767, input[i] * 32768));
                            }
                            ws.send(pcm16.buffer);
                        };

                        source.connect(processor);
                        processor.connect(audioContext.destination);
                        return;
                    }

                    if (msg.type === "state") setState(msg.state);
                    if (msg.type === "transcript") setTranscript(msg.text);
                } catch { /* ignore */ }
            }
        };

        ws.onclose = () => setState("idle");
        ws.onerror = () => {
            setState("idle");
            setAvailable(false);
            // Clean up microphone on error
            stream.getTracks().forEach(t => t.stop());
        };
    }, [sessionId, available]);

    const stop = useCallback(() => {
        // Stop microphone
        streamRef.current?.getTracks().forEach(t => t.stop());
        processorRef.current?.disconnect();
        audioContextRef.current?.close();

        // Close WebSocket
        wsRef.current?.close();
        wsRef.current = null;

        setState("idle");
        setTranscript("");
    }, []);

    const interrupt = useCallback(() => {
        wsRef.current?.send(JSON.stringify({ type: "interrupt" }));
    }, []);

    // Cleanup on unmount
    useEffect(() => () => stop(), [stop]);

    return {
        state,
        isListening: state === "listening",
        isSpeaking: state === "speaking",
        isAvailable: available,
        transcript,
        start,
        stop,
        interrupt,
    };
}

/** Play raw PCM audio data */
function playAudio(data: ArrayBuffer, audioContext: AudioContext) {
    const pcm16 = new Int16Array(data);
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
        float32[i] = pcm16[i] / 32768;
    }

    const buffer = audioContext.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    source.start();
}
