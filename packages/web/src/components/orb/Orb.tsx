/**
 * The Orbis Orb — 3D animated sphere that represents the agent.
 *
 * Living Orb State System:
 * - Phase: idle / listening / processing / speaking (smooth lerp)
 * - Confidence: Warm glow when confident, cool blue when uncertain
 * - Cognitive Load: Displacement intensity + animation speed scale
 * - Security Alert: Amber/red pulse overlay for approval/blocked states
 *
 * Built with React Three Fiber + Three.js
 */

import React, { useRef, useMemo } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { OrbState } from "../../hooks/useOrbState.js";

interface OrbProps {
    orbState: OrbState;
    onClick: () => void;
}

/** Lerp toward target at the given speed (0–1 per frame) */
function lerpTo(current: number, target: number, speed: number): number {
    return current + (target - current) * speed;
}

function OrbMesh({ orbState }: { orbState: OrbState }) {
    const meshRef = useRef<THREE.Mesh>(null!);
    const materialRef = useRef<THREE.ShaderMaterial>(null!);

    // Internal lerp'd values (updated per frame, not per React render)
    const lerped = useRef({
        phase: 0,
        confidence: 0.7,
        cognitiveLoad: 0,
        securityIntensity: 0,
    });

    const shaderMaterial = useMemo(() => {
        return new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uPhase: { value: 0 },           // 0=idle, 1=listening, 2=processing, 3=speaking
                uConfidence: { value: 0.7 },     // 0–1
                uCognitiveLoad: { value: 0 },    // 0–1
                uSecurityIntensity: { value: 0 }, // 0–1
                uSecurityType: { value: 0 },      // 0=none, 1=auto_approved, 2=approval_required, 3=blocked
                uColor1: { value: new THREE.Color("#1a73e8") },
                uColor2: { value: new THREE.Color("#7c3aed") },
                uColor3: { value: new THREE.Color("#06b6d4") },
            },
            vertexShader: `
                uniform float uTime;
                uniform float uPhase;
                uniform float uConfidence;
                uniform float uCognitiveLoad;
                uniform float uSecurityIntensity;
                varying vec3 vNormal;
                varying vec3 vPosition;
                varying float vDisplacement;

                // Simplex noise approximation
                vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
                vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
                vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }

                float snoise(vec3 v) {
                    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
                    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
                    vec3 i = floor(v + dot(v, C.yyy));
                    vec3 x0 = v - i + dot(i, C.xxx);
                    vec3 g = step(x0.yzx, x0.xyz);
                    vec3 l = 1.0 - g;
                    vec3 i1 = min(g.xyz, l.zxy);
                    vec3 i2 = max(g.xyz, l.zxy);
                    vec3 x1 = x0 - i1 + C.xxx;
                    vec3 x2 = x0 - i2 + C.yyy;
                    vec3 x3 = x0 - D.yyy;
                    i = mod289(i);
                    vec4 p = permute(permute(permute(
                        i.z + vec4(0.0, i1.z, i2.z, 1.0))
                        + i.y + vec4(0.0, i1.y, i2.y, 1.0))
                        + i.x + vec4(0.0, i1.x, i2.x, 1.0));
                    float n_ = 0.142857142857;
                    vec3 ns = n_ * D.wyz - D.xzx;
                    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
                    vec4 x_ = floor(j * ns.z);
                    vec4 y_ = floor(j - 7.0 * x_);
                    vec4 x = x_ * ns.x + ns.yyyy;
                    vec4 y = y_ * ns.x + ns.yyyy;
                    vec4 h = 1.0 - abs(x) - abs(y);
                    vec4 b0 = vec4(x.xy, y.xy);
                    vec4 b1 = vec4(x.zw, y.zw);
                    vec4 s0 = floor(b0) * 2.0 + 1.0;
                    vec4 s1 = floor(b1) * 2.0 + 1.0;
                    vec4 sh = -step(h, vec4(0.0));
                    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
                    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
                    vec3 p0 = vec3(a0.xy, h.x);
                    vec3 p1 = vec3(a0.zw, h.y);
                    vec3 p2 = vec3(a1.xy, h.z);
                    vec3 p3 = vec3(a1.zw, h.w);
                    vec4 norm = 1.79284291400159 - 0.85373472095314 * vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3));
                    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
                    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
                    m = m * m;
                    return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
                }

                void main() {
                    vNormal = normal;
                    vPosition = position;

                    // Base displacement per phase (smooth interpolation)
                    float idleIntensity = 0.05;
                    float listenIntensity = 0.12;
                    float processIntensity = 0.2;
                    float speakIntensity = 0.15;

                    float idleSpeed = 0.3;
                    float listenSpeed = 0.5;
                    float processSpeed = 1.2;
                    float speakSpeed = 0.8;

                    // Smoothly blend between phases
                    float p = uPhase;
                    float intensity, speed;
                    if (p < 1.0) {
                        intensity = mix(idleIntensity, listenIntensity, p);
                        speed = mix(idleSpeed, listenSpeed, p);
                    } else if (p < 2.0) {
                        intensity = mix(listenIntensity, processIntensity, p - 1.0);
                        speed = mix(listenSpeed, processSpeed, p - 1.0);
                    } else {
                        intensity = mix(processIntensity, speakIntensity, p - 2.0);
                        speed = mix(processSpeed, speakSpeed, p - 2.0);
                    }

                    // Cognitive load amplifies displacement
                    intensity += uCognitiveLoad * 0.08;
                    speed += uCognitiveLoad * 0.4;

                    // Security alert adds rapid surface distortion
                    float securityNoise = uSecurityIntensity * 0.06 * sin(uTime * 8.0 + position.y * 5.0);
                    intensity += abs(securityNoise);

                    float noise = snoise(position * 2.0 + uTime * speed);
                    vDisplacement = noise * intensity;

                    vec3 newPosition = position + normal * vDisplacement;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(newPosition, 1.0);
                }
            `,
            fragmentShader: `
                uniform float uTime;
                uniform float uPhase;
                uniform float uConfidence;
                uniform float uCognitiveLoad;
                uniform float uSecurityIntensity;
                uniform float uSecurityType;
                uniform vec3 uColor1;
                uniform vec3 uColor2;
                uniform vec3 uColor3;
                varying vec3 vNormal;
                varying vec3 vPosition;
                varying float vDisplacement;

                void main() {
                    // Base color mix from position and time
                    float mixFactor = sin(vPosition.y * 3.0 + uTime * 0.5) * 0.5 + 0.5;
                    vec3 color = mix(uColor1, uColor2, mixFactor);
                    color = mix(color, uColor3, sin(vPosition.x * 2.0 + uTime * 0.3) * 0.3 + 0.3);

                    // Confidence shifts color warmth
                    // High confidence → warmer (toward cyan-green #00e5cc)
                    // Low confidence → cooler (toward blue-purple)
                    vec3 warmTint = vec3(0.0, 0.9, 0.8);  // #00e5cc
                    vec3 coolTint = vec3(0.4, 0.2, 0.8);   // purple-blue
                    vec3 confidenceTint = mix(coolTint, warmTint, uConfidence);
                    color = mix(color, confidenceTint, 0.25);

                    // Brightness from smoothed phase
                    float brightness = 0.6;  // idle base
                    float p = uPhase;
                    if (p < 1.0) {
                        brightness = mix(0.6, 0.85, p);
                    } else if (p < 2.0) {
                        brightness = mix(0.85, 1.0, p - 1.0);
                    } else {
                        brightness = mix(1.0, 0.9, p - 2.0);
                    }

                    // Confidence modulates brightness slightly
                    brightness += (uConfidence - 0.5) * 0.1;

                    // Fresnel edge glow — intensity scales with confidence
                    vec3 viewDir = normalize(cameraPosition - vPosition);
                    float fresnel = pow(1.0 - max(dot(viewDir, vNormal), 0.0), 3.0);
                    float fresnelIntensity = 0.8 + uConfidence * 0.4;
                    color += fresnel * confidenceTint * fresnelIntensity * brightness;

                    // Displacement coloring
                    color += vDisplacement * vec3(0.5, 0.2, 0.8);

                    // ─── Security alert overlay ───────────────────
                    if (uSecurityIntensity > 0.01) {
                        // Alert type: 1=auto_approved (green flash), 2=approval_required (amber), 3=blocked (red)
                        vec3 alertColor;
                        if (uSecurityType > 2.5) {
                            alertColor = vec3(1.0, 0.15, 0.1);  // Red — blocked
                        } else if (uSecurityType > 1.5) {
                            alertColor = vec3(1.0, 0.7, 0.1);   // Amber — approval required
                        } else {
                            alertColor = vec3(0.1, 0.9, 0.6);   // Green — auto approved
                        }
                        // Pulsing overlay
                        float pulse = sin(uTime * 6.0) * 0.5 + 0.5;
                        color = mix(color, alertColor, uSecurityIntensity * pulse * 0.4);
                    }

                    gl_FragColor = vec4(color * brightness, 0.95);
                }
            `,
            transparent: true,
        });
    }, []);

    useFrame(({ clock }) => {
        const t = clock.getElapsedTime();
        const l = lerped.current;

        // Smooth lerp all values per frame (60fps organic transitions)
        l.phase = lerpTo(l.phase, orbState.smoothPhase, 0.06);
        l.confidence = lerpTo(l.confidence, orbState.confidence, 0.04);
        l.cognitiveLoad = lerpTo(l.cognitiveLoad, orbState.cognitiveLoad, 0.08);
        l.securityIntensity = lerpTo(l.securityIntensity, orbState.securityIntensity, 0.1);

        // Map security alert type to number
        const secTypeMap: Record<string, number> = {
            none: 0, auto_approved: 1, approval_required: 2, blocked: 3,
        };

        // Update shader uniforms
        shaderMaterial.uniforms.uTime.value = t;
        shaderMaterial.uniforms.uPhase.value = l.phase;
        shaderMaterial.uniforms.uConfidence.value = l.confidence;
        shaderMaterial.uniforms.uCognitiveLoad.value = l.cognitiveLoad;
        shaderMaterial.uniforms.uSecurityIntensity.value = l.securityIntensity;
        shaderMaterial.uniforms.uSecurityType.value = secTypeMap[orbState.securityAlert] || 0;

        // Gentle rotation — speed influenced by cognitive load
        if (meshRef.current) {
            const rotSpeed = 0.1 + l.cognitiveLoad * 0.15;
            meshRef.current.rotation.y = t * rotSpeed;
            meshRef.current.rotation.x = Math.sin(t * 0.2) * (0.1 + l.cognitiveLoad * 0.05);
        }
    });

    return (
        <mesh ref={meshRef} material={shaderMaterial}>
            <icosahedronGeometry args={[1.5, 64]} />
        </mesh>
    );
}

export function Orb({ orbState, onClick }: OrbProps) {
    return (
        <div
            onClick={onClick}
            style={{ width: "100%", height: "100%", cursor: "pointer" }}
        >
            <Canvas camera={{ position: [0, 0, 4], fov: 45 }}>
                <ambientLight intensity={0.2} />
                <pointLight position={[5, 5, 5]} intensity={0.5} color="#00e5cc" />
                <pointLight position={[-5, -3, 3]} intensity={0.3} color="#7c3aed" />
                <OrbMesh orbState={orbState} />
            </Canvas>
        </div>
    );
}
