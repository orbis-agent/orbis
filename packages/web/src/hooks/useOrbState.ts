/**
 * useOrbState — Computes a rich, continuous Orb visual state from multiple signals.
 *
 * Inputs:
 *   - voiceState (idle / listening / processing / speaking)
 *   - isLoading (agent is processing a message)
 *   - orbSignals (cognitive / security events forwarded from useAgent WS)
 *
 * Outputs:
 *   - phase: discrete base state
 *   - confidence: 0–1 (from evaluation scores, decays to 0.7 baseline)
 *   - cognitiveLoad: 0–1 (spikes during processing, decays)
 *   - securityAlert: "none" | "auto_approved" | "approval_required" | "blocked"
 *   - securityIntensity: 0–1 (decays over time after alert)
 *   - smoothPhase: lerp'd 0–3 for shader interpolation
 *
 * All continuous values use exponential smoothing (EMA) at 60fps for organic transitions.
 */

import { useState, useRef, useEffect, useCallback } from "react";

// ─── Types ──────────────────────────────────────────────

export type OrbPhase = "idle" | "listening" | "processing" | "speaking";
export type SecurityAlertType = "none" | "auto_approved" | "approval_required" | "blocked";

export interface OrbSignal {
    type: string;
    timestamp: number;
    data: Record<string, unknown>;
}

export interface OrbState {
    /** Discrete phase (for logic branching) */
    phase: OrbPhase;
    /** Smoothly interpolated phase (0=idle, 1=listening, 2=processing, 3=speaking) */
    smoothPhase: number;
    /** Agent confidence 0–1 (derived from evaluation scores) */
    confidence: number;
    /** Cognitive load 0–1 (spikes during processing, tool calls) */
    cognitiveLoad: number;
    /** Current security alert overlay */
    securityAlert: SecurityAlertType;
    /** Security alert intensity 0–1 (decays after event) */
    securityIntensity: number;
}

// ─── Constants ──────────────────────────────────────────

const PHASE_MAP: Record<OrbPhase, number> = { idle: 0, listening: 1, processing: 2, speaking: 3 };
const BASELINE_CONFIDENCE = 0.7;
const CONFIDENCE_DECAY = 0.002;       // Per frame decay toward baseline
const COGNITIVE_LOAD_DECAY = 0.015;   // Per frame decay toward 0
const SECURITY_DECAY = 0.008;         // Per frame decay toward 0
const PHASE_LERP_SPEED = 0.08;        // How fast phase transitions (0-1, higher = faster)
const CONFIDENCE_LERP = 0.05;         // Smoothing for confidence changes
const LOAD_LERP = 0.1;               // Smoothing for load spikes

// ─── Hook ───────────────────────────────────────────────

export function useOrbState(
    voiceState: OrbPhase,
    isLoading: boolean,
    signals: OrbSignal[],
): OrbState {
    // Internal continuous state (updated at 60fps)
    const stateRef = useRef({
        smoothPhase: 0,
        confidence: BASELINE_CONFIDENCE,
        cognitiveLoad: 0,
        securityAlert: "none" as SecurityAlertType,
        securityIntensity: 0,
        targetConfidence: BASELINE_CONFIDENCE,
        targetLoad: 0,
    });

    // Track processed signal count to detect new ones
    const processedSignals = useRef(0);

    // React state (updated at ~20fps to avoid excessive re-renders)
    const [orbState, setOrbState] = useState<OrbState>({
        phase: "idle",
        smoothPhase: 0,
        confidence: BASELINE_CONFIDENCE,
        cognitiveLoad: 0,
        securityAlert: "none",
        securityIntensity: 0,
    });

    // Determine effective phase from voice state + loading
    const effectivePhase: OrbPhase = voiceState !== "idle"
        ? voiceState
        : isLoading ? "processing" : "idle";

    // Process new signals
    const processSignals = useCallback(() => {
        const s = stateRef.current;
        const newSignals = signals.slice(processedSignals.current);
        processedSignals.current = signals.length;

        for (const signal of newSignals) {
            switch (signal.type) {
                // ─── Cognition signals ─────────────────
                case "cognition.evaluation.completed": {
                    const score = signal.data.score as number;
                    if (typeof score === "number") {
                        s.targetConfidence = Math.max(0, Math.min(1, score));
                    }
                    break;
                }

                // ─── Tool activity → cognitive load ────
                case "tool.started":
                    s.targetLoad = Math.min(1, s.targetLoad + 0.3);
                    break;
                case "tool.completed":
                    s.targetLoad = Math.max(0, s.targetLoad - 0.15);
                    break;

                // ─── Security signals ──────────────────
                case "security.auto_approved":
                    s.securityAlert = "auto_approved";
                    s.securityIntensity = 0.6;
                    break;
                case "tool.approval_required":
                    s.securityAlert = "approval_required";
                    s.securityIntensity = 1.0;
                    break;
                case "tool.approval_result": {
                    const approved = signal.data.approved as boolean;
                    if (!approved) {
                        s.securityAlert = "blocked";
                        s.securityIntensity = 1.0;
                    } else {
                        s.securityIntensity = Math.max(0, s.securityIntensity - 0.3);
                    }
                    break;
                }
                case "security.trust.updated":
                    // Subtle confidence boost from trust
                    s.targetConfidence = Math.min(1, s.targetConfidence + 0.05);
                    break;

                // ─── Ledger signals ────────────────────
                case "ledger.entry.created": {
                    const toolCount = signal.data.toolCount as number;
                    if (typeof toolCount === "number" && toolCount > 3) {
                        s.targetLoad = Math.min(1, 0.2 + toolCount * 0.1);
                    }
                    break;
                }
            }
        }
    }, [signals]);

    // Animation loop at 60fps
    useEffect(() => {
        let frameId: number;
        let frameCount = 0;
        const targetPhase = PHASE_MAP[effectivePhase];

        const tick = () => {
            const s = stateRef.current;

            // Process any new signals
            processSignals();

            // ─── Lerp phase (organic transition) ───────
            const phaseDiff = targetPhase - s.smoothPhase;
            s.smoothPhase += phaseDiff * PHASE_LERP_SPEED;
            // Snap if very close
            if (Math.abs(phaseDiff) < 0.01) s.smoothPhase = targetPhase;

            // ─── Lerp confidence toward target, decay target toward baseline ───
            s.targetConfidence += (BASELINE_CONFIDENCE - s.targetConfidence) * CONFIDENCE_DECAY;
            s.confidence += (s.targetConfidence - s.confidence) * CONFIDENCE_LERP;

            // ─── Lerp cognitive load (spike + decay) ───
            if (effectivePhase === "processing") {
                s.targetLoad = Math.max(s.targetLoad, 0.4); // Minimum load while processing
            } else {
                s.targetLoad = Math.max(0, s.targetLoad - COGNITIVE_LOAD_DECAY);
            }
            s.cognitiveLoad += (s.targetLoad - s.cognitiveLoad) * LOAD_LERP;

            // ─── Security intensity decay ──────────────
            if (s.securityIntensity > 0) {
                s.securityIntensity = Math.max(0, s.securityIntensity - SECURITY_DECAY);
                if (s.securityIntensity < 0.01) {
                    s.securityAlert = "none";
                    s.securityIntensity = 0;
                }
            }

            // Update React state at ~20fps (every 3rd frame)
            frameCount++;
            if (frameCount % 3 === 0) {
                setOrbState({
                    phase: effectivePhase,
                    smoothPhase: s.smoothPhase,
                    confidence: s.confidence,
                    cognitiveLoad: s.cognitiveLoad,
                    securityAlert: s.securityAlert,
                    securityIntensity: s.securityIntensity,
                });
            }

            frameId = requestAnimationFrame(tick);
        };

        frameId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frameId);
    }, [effectivePhase, processSignals]);

    return orbState;
}
