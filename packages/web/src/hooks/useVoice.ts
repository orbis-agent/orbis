/**
 * useVoice — Browser-native voice interaction using Web Speech API.
 *
 * STT: SpeechRecognition (Chrome, Edge, Safari)
 * TTS: speechSynthesis (all modern browsers)
 *
 * No voice server needed — uses the existing agent WebSocket for text.
 * Flow: User speaks → STT → sendMessage(text) → agent responds → TTS speaks response
 *
 * Anti-feedback: Recognition is fully aborted during TTS playback and a
 * cooldown guard prevents the mic from picking up tail-end speaker audio.
 */

import { useState, useRef, useCallback, useEffect } from "react";
import type { Message } from "./useAgent.js";

type VoiceState = "idle" | "listening" | "processing" | "speaking";

export interface VoicePrefs {
    language?: string;
    ttsRate?: number;
    ttsPitch?: number;
}

interface UseVoiceReturn {
    state: VoiceState;
    isListening: boolean;
    isSpeaking: boolean;
    isAvailable: boolean;
    transcript: string;
    start: () => void;
    stop: () => void;
    interrupt: () => void;
}

// Check if Web Speech API is available
const SpeechRecognitionAPI =
    typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

/** Cooldown (ms) after TTS ends before restarting the mic */
const POST_TTS_COOLDOWN = 600;

export function useVoice(
    sessionId: string | null,
    sendMessage?: (text: string) => void,
    messages?: Message[],
    voicePrefs?: VoicePrefs,
): UseVoiceReturn {
    const [state, setState] = useState<VoiceState>("idle");
    const [transcript, setTranscript] = useState("");
    const recognitionRef = useRef<any>(null);
    const activeRef = useRef(false);
    /** Ref mirrors `state` so callbacks/closures always read the latest value */
    const stateRef = useRef<VoiceState>("idle");
    const lastSpokenIndexRef = useRef(-1);
    const sendMessageRef = useRef(sendMessage);

    // Helper: set both React state and the ref in sync
    const setVoiceState = useCallback((s: VoiceState) => {
        stateRef.current = s;
        setState(s);
    }, []);

    // Keep ref current
    useEffect(() => {
        sendMessageRef.current = sendMessage;
    }, [sendMessage]);

    const available = !!SpeechRecognitionAPI && typeof speechSynthesis !== "undefined";

    // ── Abort recognition (discards any buffered results) ───────────────
    const abortRecognition = useCallback(() => {
        try { recognitionRef.current?.abort(); } catch { /* ignore */ }
    }, []);

    // ── Start a *fresh* recognition instance ────────────────────────────
    const startRecognition = useCallback(() => {
        if (!SpeechRecognitionAPI || !activeRef.current) return;
        // If we already have one running, abort it first
        abortRecognition();

        const recognition = new SpeechRecognitionAPI();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = voicePrefs?.language || "es-ES";

        recognition.onresult = (event: any) => {
            // ─── GUARD: ignore anything that arrives while speaking ───
            if (stateRef.current === "speaking") return;

            let finalTranscript = "";
            let interimTranscript = "";

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const result = event.results[i];
                if (result.isFinal) {
                    finalTranscript += result[0].transcript;
                } else {
                    interimTranscript += result[0].transcript;
                }
            }

            if (interimTranscript) {
                setTranscript(interimTranscript);
            }

            if (finalTranscript.trim()) {
                setTranscript(finalTranscript.trim());
                setVoiceState("processing");
                sendMessageRef.current?.(finalTranscript.trim());
            }
        };

        recognition.onerror = (event: any) => {
            console.warn("[Voice] Recognition error:", event.error);
            if (event.error === "not-allowed" || event.error === "service-not-allowed") {
                activeRef.current = false;
                setVoiceState("idle");
                return;
            }
            // For other errors (network, no-speech), restart if still active and not speaking
            if (activeRef.current && event.error !== "aborted" && stateRef.current !== "speaking") {
                setTimeout(() => {
                    if (activeRef.current && stateRef.current !== "speaking") {
                        startRecognition();
                    }
                }, 500);
            }
        };

        recognition.onend = () => {
            // Auto-restart ONLY if active and not in speaking/processing state
            if (activeRef.current && stateRef.current === "listening") {
                setTimeout(() => {
                    if (activeRef.current && stateRef.current === "listening") {
                        startRecognition();
                    }
                }, 100);
            }
        };

        recognitionRef.current = recognition;

        try {
            recognition.start();
        } catch (err) {
            console.error("[Voice] Failed to start recognition:", err);
        }
    }, [abortRecognition, setVoiceState, voicePrefs?.language]);

    // ── Stop TTS ────────────────────────────────────────────────────────
    const stopTTS = useCallback(() => {
        if (typeof speechSynthesis !== "undefined") {
            speechSynthesis.cancel();
        }
    }, []);

    // ── Speak text via TTS ──────────────────────────────────────────────
    const speakText = useCallback((text: string) => {
        if (typeof speechSynthesis === "undefined" || !text.trim()) return;

        // Clean markdown/formatting from text before speaking
        const clean = text
            .replace(/\*\*(.+?)\*\*/g, "$1")
            .replace(/\*(.+?)\*/g, "$1")
            .replace(/`(.+?)`/g, "$1")
            .replace(/#{1,6}\s/g, "")
            .replace(/\[(.+?)\]\(.+?\)/g, "$1")
            .replace(/\n{2,}/g, ". ")
            .replace(/\n/g, " ")
            .trim();

        if (!clean) return;

        // 1. Set state to speaking BEFORE touching recognition
        setVoiceState("speaking");

        // 2. Abort recognition — discard any buffered/pending results
        abortRecognition();

        const utterance = new SpeechSynthesisUtterance(clean);
        const lang = voicePrefs?.language || "es-ES";
        utterance.lang = lang;

        // Try to find a voice matching the configured language
        const langPrefix = lang.split("-")[0];
        const voices = speechSynthesis.getVoices();
        const matchedVoice = voices.find(v => v.lang.startsWith(langPrefix) && v.localService) ||
                             voices.find(v => v.lang.startsWith(langPrefix));
        if (matchedVoice) {
            utterance.voice = matchedVoice;
        }

        utterance.rate = voicePrefs?.ttsRate ?? 1.05;
        utterance.pitch = voicePrefs?.ttsPitch ?? 1.0;

        utterance.onend = () => {
            if (activeRef.current) {
                // Wait for speaker audio to fully dissipate before re-opening the mic
                setTimeout(() => {
                    if (activeRef.current) {
                        setVoiceState("listening");
                        startRecognition();
                    } else {
                        setVoiceState("idle");
                    }
                }, POST_TTS_COOLDOWN);
            } else {
                setVoiceState("idle");
            }
        };

        utterance.onerror = () => {
            if (activeRef.current) {
                setTimeout(() => {
                    if (activeRef.current) {
                        setVoiceState("listening");
                        startRecognition();
                    }
                }, POST_TTS_COOLDOWN);
            } else {
                setVoiceState("idle");
            }
        };

        speechSynthesis.speak(utterance);
    }, [abortRecognition, startRecognition, setVoiceState, voicePrefs?.language, voicePrefs?.ttsRate, voicePrefs?.ttsPitch]);

    // ── Public: start voice mode ────────────────────────────────────────
    const start = useCallback(() => {
        if (!SpeechRecognitionAPI || !sessionId) return;

        activeRef.current = true;
        lastSpokenIndexRef.current = messages?.length ?? -1;
        setVoiceState("listening");
        startRecognition();
    }, [sessionId, messages?.length, startRecognition, setVoiceState]);

    // ── Public: stop voice mode ─────────────────────────────────────────
    const stop = useCallback(() => {
        activeRef.current = false;
        stopTTS();
        abortRecognition();
        recognitionRef.current = null;
        setVoiceState("idle");
        setTranscript("");
    }, [stopTTS, abortRecognition, setVoiceState]);

    // ── Public: interrupt TTS (barge-in) ────────────────────────────────
    const interrupt = useCallback(() => {
        stopTTS();
        if (activeRef.current) {
            setVoiceState("listening");
            startRecognition();
        }
    }, [stopTTS, startRecognition, setVoiceState]);

    // ── Watch for new assistant messages and speak them ──────────────────
    useEffect(() => {
        if (!activeRef.current || !messages || messages.length === 0) return;

        const lastMsg = messages[messages.length - 1];
        const currentIndex = messages.length - 1;

        // Only speak new, complete assistant messages
        if (
            lastMsg.role === "assistant" &&
            !lastMsg.isStreaming &&
            currentIndex > lastSpokenIndexRef.current
        ) {
            lastSpokenIndexRef.current = currentIndex;
            speakText(lastMsg.content);
        }
    }, [messages, speakText]);

    // ── Cleanup on unmount ──────────────────────────────────────────────
    useEffect(() => () => {
        activeRef.current = false;
        stopTTS();
        abortRecognition();
    }, [stopTTS, abortRecognition]);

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
