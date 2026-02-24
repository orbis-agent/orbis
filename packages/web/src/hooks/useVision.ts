/**
 * useVision — Camera capture hook for Orbis visual awareness.
 *
 * Captures JPEG frames from the user's webcam at a configurable interval
 * and sends them to the backend via the agent's WebSocket connection.
 * No video is displayed — the camera runs silently in the background.
 */

import { useState, useRef, useCallback, useEffect } from "react";

export type VisionState = "disabled" | "requesting" | "active" | "error";

export interface VisionPrefs {
    frameIntervalMs?: number;
    jpegQuality?: number;
}

interface UseVisionReturn {
    state: VisionState;
    isActive: boolean;
    error: string | null;
    enable: () => void;
    disable: () => void;
    toggle: () => void;
}

const DEFAULT_FRAME_INTERVAL_MS = 4000;
const FRAME_WIDTH = 640;
const FRAME_HEIGHT = 480;
const DEFAULT_JPEG_QUALITY = 0.7;

export function useVision(
    sessionId: string | null,
    sendFrame: (base64: string) => void,
    visionPrefs?: VisionPrefs,
): UseVisionReturn {
    const frameInterval = visionPrefs?.frameIntervalMs ?? DEFAULT_FRAME_INTERVAL_MS;
    const jpegQuality = visionPrefs?.jpegQuality ?? DEFAULT_JPEG_QUALITY;
    const [state, setState] = useState<VisionState>("disabled");
    const [error, setError] = useState<string | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const sendFrameRef = useRef(sendFrame);

    // Keep sendFrame ref current without causing re-renders
    useEffect(() => {
        sendFrameRef.current = sendFrame;
    }, [sendFrame]);

    const captureAndSend = useCallback(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2) return;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        canvas.width = FRAME_WIDTH;
        canvas.height = FRAME_HEIGHT;
        ctx.drawImage(video, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);

        canvas.toBlob(
            (blob) => {
                if (!blob) return;
                const reader = new FileReader();
                reader.onloadend = () => {
                    const dataUrl = reader.result as string;
                    const base64 = dataUrl.split(",")[1];
                    if (base64) {
                        sendFrameRef.current(base64);
                    }
                };
                reader.readAsDataURL(blob);
            },
            "image/jpeg",
            jpegQuality,
        );
    }, [jpegQuality]);

    const enable = useCallback(async () => {
        if (!sessionId) {
            setError("No active session");
            return;
        }

        setState("requesting");
        setError(null);

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: FRAME_WIDTH, height: FRAME_HEIGHT, facingMode: "user" },
                audio: false,
            });

            streamRef.current = stream;

            // Create hidden video element to receive the camera stream
            const video = document.createElement("video");
            video.srcObject = stream;
            video.muted = true;
            video.playsInline = true;
            video.style.position = "absolute";
            video.style.opacity = "0";
            video.style.pointerEvents = "none";
            video.style.width = "1px";
            video.style.height = "1px";
            document.body.appendChild(video);
            videoRef.current = video;

            // Create hidden canvas for frame capture
            const canvas = document.createElement("canvas");
            canvasRef.current = canvas;

            await video.play();

            setState("active");

            // Capture first frame after a short warmup
            setTimeout(captureAndSend, 500);

            // Then capture at interval
            intervalRef.current = setInterval(captureAndSend, frameInterval);
        } catch (err) {
            console.error("[Vision] Camera access denied:", err);
            setError("Camera access denied");
            setState("error");
        }
    }, [sessionId, captureAndSend, frameInterval]);

    const disable = useCallback(() => {
        // Stop camera tracks
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;

        // Remove hidden video element
        if (videoRef.current) {
            videoRef.current.srcObject = null;
            videoRef.current.remove();
            videoRef.current = null;
        }

        // Clear canvas
        canvasRef.current = null;

        // Clear interval
        if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
        }

        setState("disabled");
        setError(null);
    }, []);

    const toggle = useCallback(() => {
        if (state === "active") {
            disable();
        } else if (state === "disabled" || state === "error") {
            enable();
        }
    }, [state, enable, disable]);

    // Restart interval when prefs change while active
    useEffect(() => {
        if (state !== "active" || !intervalRef.current) return;
        clearInterval(intervalRef.current);
        intervalRef.current = setInterval(captureAndSend, frameInterval);
    }, [frameInterval, captureAndSend, state]);

    // Cleanup on unmount
    useEffect(() => () => disable(), [disable]);

    return {
        state,
        isActive: state === "active",
        error,
        enable,
        disable,
        toggle,
    };
}
