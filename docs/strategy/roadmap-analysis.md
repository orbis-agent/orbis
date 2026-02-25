# Orbis Strategic Analysis — Roadmap & Living Orb

## Document 1: "Making Orbis a Beast in 6 Months"

### Proposed Concepts → Existing Orbis Systems

| Concepto Propuesto | Sistema Existente en Orbis | Estado |
|---|---|---|
| Heartbeat Cognitivo (awareness proactiva 24/7) | ContextSentinel (fast/medium/slow ticks) + ProactiveEngine (citas, facturas) | Implementado |
| Knowledge Graph Evolutivo (memoria largo plazo) | KnowledgeGraph (cognition module) — entidades, relaciones, extracción automática | Implementado |
| Capa de Abstraccion de Herramientas (tool universality) | PluginManager + ToolDefinition system (categories, risk levels, parameters) | Implementado |
| Fitness Function (medir calidad de respuesta) | SelfEvaluator (0.0–1.0 per turn) + PromptGenome fitness tracking | Implementado |
| Protocolo de Mutacion (evolucionar comportamiento) | GenomeMutator (epsilon-greedy exploration) + immune system (blocks regressions) | Implementado |
| Genoma de Contexto (personalidad adaptativa) | PromptGenome (genes: tone, detail, reasoning, creativity, etc.) con variantes evolutivas | Implementado |
| Checkpoint de Conciencia (autoevaluacion periodica) | MetaCognition (analisis 7 dias) + ReflectionEngine (per-session) | Implementado |
| Orbis Sandbox (ejecucion segura) | Docker sandbox (memory/CPU limits, network control, timeouts) | Implementado |
| Shadow/Copilot/Sentinel modes (modos de autonomia) | AdaptiveSecurityGate (spectator/balanced/autonomous) con trust scoring | Implementado |
| Decision Audit Trail (trazabilidad) | DecisionLedger (7-phase hash-chained) + ExecutionProofEngine | Implementado |

### Gaps Genuinos Identificados

1. **EAG (Strategy Retrieval from KG)**: El KnowledgeGraph extrae entidades pero no las usa para guiar estrategia de retrieval. Falta: dado un query, consultar el grafo para determinar QUE contexto traer.

2. **Tool Self-Learning**: Los tools tienen risk levels estaticos. Falta: aprender de ejecuciones pasadas para optimizar parametros, estimar duracion, predecir fallos.

3. **Multi-Device Continuity**: Cada sesion es independiente por canal. Falta: estado de conversacion que fluya entre web → voice → telegram sin perder contexto.

4. **Composite Fitness Scoring**: SelfEvaluator da un score simple. Falta: scoring multi-dimensional (user_satisfaction * task_completion * efficiency * creativity).

5. **Visual Orbe States**: El Orb solo refleja voice state (idle/listening/processing/speaking). Falta: reflejar calidad cognitiva, confianza, estado de seguridad.

6. **Speech Interruption (Barge-in Avanzado)**: useVoice hace barge-in basico (cancel TTS). Falta: detectar CUANDO el usuario quiere interrumpir vs. solo esta haciendo un sonido.

### Recomendacion de Prioridad

1. **Composite Fitness + Strategy Retrieval** — Conectar Decision Ledger → KG → Genome
2. **Visual Orbe States** — UI feedback de estado cognitivo (Living Orb State System)
3. **Multi-Device State Sync** — Estado persistente cross-canal

---

## Document 2: "Manual de Comportamientos Vivos"

### 7 Sistemas Biologico-Digitales Propuestos

1. **Metabolismo Cognitivo** — Estados de heartbeat: latido suave en idle, aceleracion al procesar, respiracion profunda post-respuesta
2. **Reflejo Pupilar** — Reacciones visuales: dilatacion al recibir input interesante, contraccion con incertidumbre
3. **Voz como Respiracion** — Prosodia adaptativa: velocidad segun emocion, pausas naturales, tono segun confianza
4. **Sistema Nervioso Interno** — Reconocimiento de gestos del usuario (leaning in, looking away)
5. **Estado Emocional Computado** — Emocion derivada de: evaluation score + context richness + user sentiment
6. **Vida Real = Necesidad Real** — El Orbe expresa necesidades: "necesito mas contexto", "necesito feedback"
7. **Conciencia de Ti** — Mirroring del estado del usuario: detectar estres, prisa, relajacion

### Mapeo a Sistemas Existentes

| Concepto | Ya Existe | Gap Real |
|---|---|---|
| Metabolismo Cognitivo (heartbeat) | Orb 4-state machine (idle/listening/processing/speaking) con animacion por estado | El estado es discreto, no continuo. Falta lerp/easing entre estados |
| Reflejo Pupilar (visual) | MiniOrb glow responde a estado; Orb usa Fresnel + simplex noise | El glow no refleja CALIDAD cognitiva, solo fase de voz |
| Voz como Respiracion | useVoice: 600ms cooldown post-TTS, sentence boundary detection | TTS usa rate/pitch fijos. Falta adaptar prosodia a confianza/emocion |
| Estado Emocional | SelfEvaluator + ReflectionEngine + MetaCognition | Los scores existen pero NO fluyen al frontend para feedback visual |
| Conciencia de Ti | Vision hook captura frames; ContextSentinel trackea patrones | No analiza body language/estado emocional del usuario |

### Implementacion Seleccionada: Living Orb State System

Combina Gap 1 (emotional → visual), Gap 2 (organic transitions), y Gap 6 (security visual):

**Archivos Nuevos:**
- `packages/web/src/hooks/useOrbState.ts` — Hook central que computa estado rico

**Archivos Modificados:**
- `packages/web/src/hooks/useAgent.ts` — Expone señales cognitivas/seguridad del WS
- `packages/web/src/components/orb/Orb.tsx` — Shader enriquecido con uniforms nuevos
- `packages/web/src/components/chat/MiniOrb.tsx` — Glow adaptativo, pulsos de seguridad
- `packages/web/src/app/App.tsx` — Wire useOrbState
- `packages/web/src/components/chat/ChatLayout.tsx` — Pasar orbState
- `packages/web/src/components/chat/ChatPanel.tsx` — Usar orbState en MiniOrb
