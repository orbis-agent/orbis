/**
 * useVoice — Voice interaction with server TTS upgrade.
 *
 * STT: SpeechRecognition (Chrome, Edge, Safari)
 * TTS: Server-side (ElevenLabs/OpenAI) with browser fallback
 *
 * Flow: User speaks → STT → sendMessage(text) → agent responds → TTS speaks response
 *
 * Anti-feedback: Recognition is fully aborted during TTS playback and a
 * cooldown guard prevents the mic from picking up tail-end speaker audio.
 */

import { useState, useRef, useCallback, useEffect } from "react";
import { apiFetch, getAccessToken } from "../auth/api.js";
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

/** Clean markdown/formatting from text before speaking */
function cleanTextForTTS(text: string): string {
    return text
        .replace(/\*\*(.+?)\*\*/g, "$1")
        .replace(/\*(.+?)\*/g, "$1")
        .replace(/`(.+?)`/g, "$1")
        .replace(/#{1,6}\s/g, "")
        .replace(/\[(.+?)\]\(.+?\)/g, "$1")
        .replace(/```[\s\S]*?```/g, "")        // code blocks
        .replace(/\|.*\|/g, "")                 // markdown tables
        .replace(/^[-*]\s+/gm, "")              // list bullets
        .replace(/\n{2,}/g, ". ")
        .replace(/\n/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();
}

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
    /** Current audio element for server TTS (for interrupts) */
    const audioRef = useRef<HTMLAudioElement | null>(null);
    /** Whether server TTS is available (checked once on mount) */
    const serverTTSRef = useRef<boolean | null>(null);

    // Helper: set both React state and the ref in sync
    const setVoiceState = useCallback((s: VoiceState) => {
        stateRef.current = s;
        setState(s);
    }, []);

    // Keep ref current
    useEffect(() => {
        sendMessageRef.current = sendMessage;
    }, [sendMessage]);

    // Check if server TTS is available on mount
    useEffect(() => {
        apiFetch<{ available: boolean }>("/api/tts/status")
            .then(r => { serverTTSRef.current = r.available; })
            .catch(() => { serverTTSRef.current = false; });
    }, []);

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

    // ── Common: resume listening after TTS ends ─────────────────────────
    const resumeListening = useCallback(() => {
        if (activeRef.current) {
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
    }, [setVoiceState, startRecognition]);

    // ── Stop TTS (both server audio and browser) ────────────────────────
    const stopTTS = useCallback(() => {
        // Stop server-side audio
        if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.src = "";
            audioRef.current = null;
        }
        // Stop browser TTS
        if (typeof speechSynthesis !== "undefined") {
            speechSynthesis.cancel();
        }
    }, []);

    // ── Speak text via Server TTS (high quality) ────────────────────────
    const speakServerTTS = useCallback(async (text: string): Promise<boolean> => {
        try {
            const response = await fetch("/api/tts", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${getAccessToken() || ""}`,
                },
                body: JSON.stringify({
                    text,
                    language: voicePrefs?.language || "es-ES",
                }),
            });

            if (!response.ok) return false;

            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audioRef.current = audio;

            // Set playback rate from preferences
            audio.playbackRate = voicePrefs?.ttsRate ?? 1.0;

            return new Promise<boolean>((resolve) => {
                audio.onended = () => {
                    URL.revokeObjectURL(url);
                    audioRef.current = null;
                    resumeListening();
                    resolve(true);
                };
                audio.onerror = () => {
                    URL.revokeObjectURL(url);
                    audioRef.current = null;
                    resolve(false);
                };
                audio.play().catch(() => resolve(false));
            });
        } catch {
            return false;
        }
    }, [voicePrefs?.language, voicePrefs?.ttsRate, resumeListening]);

    // ── Speak text via Browser TTS (fallback) ───────────────────────────
    const speakBrowserTTS = useCallback((text: string) => {
        if (typeof speechSynthesis === "undefined") return;

        const utterance = new SpeechSynthesisUtterance(text);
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

        utterance.onend = resumeListening;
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
    }, [resumeListening, startRecognition, setVoiceState, voicePrefs?.language, voicePrefs?.ttsRate, voicePrefs?.ttsPitch]);

    // ── Speak text — tries server first, falls back to browser ──────────
    const speakText = useCallback(async (text: string) => {
        const clean = cleanTextForTTS(text);
        if (!clean) return;

        // 1. Set state to speaking BEFORE touching recognition
        setVoiceState("speaking");

        // 2. Abort recognition — discard any buffered/pending results
        abortRecognition();

        // 3. Try server TTS (ElevenLabs / OpenAI) — much better quality
        if (serverTTSRef.current) {
            const success = await speakServerTTS(clean);
            if (success) return; // Server TTS worked, done
            // Fall through to browser TTS
        }

        // 4. Browser TTS fallback
        speakBrowserTTS(clean);
    }, [abortRecognition, setVoiceState, speakServerTTS, speakBrowserTTS]);

    // ── Public: start voice mode ────────────────────────────────────────
    const start = useCallback(() => {
        if (!SpeechRecognitionAPI) return;

        activeRef.current = true;
        lastSpokenIndexRef.current = messages?.length ?? -1;
        setVoiceState("listening");
        startRecognition();
    }, [messages?.length, startRecognition, setVoiceState]);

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
