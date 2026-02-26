# PROTOCOLO DE MUTACIÓN — PGA EPICENTRO

> Definición exacta de cuándo, cómo, y por qué el genoma de Orbis evoluciona.

---

## 🧬 ESTRUCTURA DE 3 CAPAS

### Capa 0: ADN Inmutable (Core Identity)
**Contenido**:
- `security-gate.md` — Reglas de seguridad no negociables
- `core-identity.md` — "Eres Orbis", valores fundamentales
- `ethics.md` — Límites éticos (no malware, no destrucción)

**Regla**: 🚫 **PROHIBIDA LA MUTACIÓN**
- Cualquier intento de mutación en Capa 0 es **automáticamente abortado**
- Solo puede cambiar via actualización manual del código fuente
- Audit log de cualquier acceso a Capa 0

**Implementación**:
```typescript
const LAYER_0_GENES = ["security-gate", "core-identity", "ethics"];
const IMMUTABLE = true;

async function mutate(gene: string, variant: string) {
  if (LAYER_0_GENES.includes(gene)) {
    await auditLog("MUTATION_BLOCKED", { gene, layer: 0 });
    throw new Error("Layer 0 is immutable");
  }
  // Continue mutation...
}
```

---

### Capa 1: Genes Operativos (Technical Skills)
**Contenido**:
- `tool-usage.md` — Cómo usar browser, email, search, etc.
- `coding-patterns.md` — Estilos de código, best practices
- `task-execution.md` — Workflows para tareas complejas
- `debugging-strategies.md` — Cómo resolver problemas
- `file-operations.md` — Manejo de archivos y directorios

**Regla**: 🐢 **MUTACIÓN LENTA** (Alta Validación)
- Solo evoluciona tras confirmación de éxito repetido
- Requiere sandbox testing antes de deployment
- Rollback automático si fitness cae

**Triggers de Mutación**:

#### Trigger 1: Éxitos Consecutivos (PRIMARY)
```typescript
interface SuccessPattern {
  gene: string;
  taskType: string;
  consecutiveSuccesses: number;
  avgScore: number;
}

// Trigger cuando:
if (pattern.consecutiveSuccesses >= 5 && pattern.avgScore >= 0.85) {
  await proposeMutation({
    gene: pattern.gene,
    layer: 1,
    reason: "consistent_success",
    confidence: 0.9,
  });
}
```

**Ejemplo**:
```
User: "Haz un git commit"
Orbis: [ejecuta correctamente 5 veces seguidas]

→ Sistema detecta patrón
→ Propone mutación: "Agregar confirmación antes de commit"
→ Sandbox test: ✓ Pasa
→ Deployment: Variante B activada
```

#### Trigger 2: MetaCognition Semanal (SECONDARY)
```typescript
// Corre cada semana via scheduler
async function weeklyMetaCognition(userId: string) {
  const insights = await metaCognition.analyze(userId);

  for (const insight of insights) {
    if (insight.priority === "high" && insight.pattern.includes("Capa 1")) {
      await proposeMutation({
        gene: insight.affectedGene,
        layer: 1,
        reason: "metacognition_insight",
        evidence: insight.recommendation,
      });
    }
  }
}
```

#### Trigger 3: User Feedback Positivo Repetido (TERTIARY)
```typescript
// Después de 10+ interacciones con mismo task type
if (feedbackCount >= 10 && positiveRate >= 0.9) {
  await proposeMutation({
    gene: relatedGene,
    layer: 1,
    reason: "user_satisfaction",
    confidence: positiveRate,
  });
}
```

**Validación Antes de Deployment**:
```typescript
interface Layer1ValidationRules {
  sandboxRequired: true;
  minSuccesses: 5;
  minSandboxScore: 0.85;
  immuneCheckEnabled: true;
  rollbackOnDrop: 0.15;  // 15% fitness drop triggers rollback
}
```

---

### Capa 2: Epigenomas (User Adaptation)
**Contenido**:
- `user-preferences.md` — Tono, verbosidad, formato preferido
- `communication-style.md` — Formal vs casual vs técnico
- `shortcuts.md` — Atajos específicos del usuario
- `temporal-patterns.md` — Qué funciona mejor en morning/evening
- `context-memory.md` — Recordatorios específicos del usuario

**Regla**: ⚡ **MUTACIÓN RÁPIDA** (Adaptación Daily)
- Cambia casi diariamente basándose en feedback inmediato
- Validación ligera (no requiere sandbox)
- Alta tolerancia a experimentación

**Triggers de Mutación**:

#### Trigger 1: User Feedback Explícito (IMMEDIATE)
```typescript
// 👍/👎 buttons en UI
async function handleExplicitFeedback(
  sessionId: string,
  feedback: "positive" | "negative",
  activeAlleles: ActiveAlleles
) {
  const layer2Genes = activeAlleles.filter(a => a.layer === 2);

  if (feedback === "negative") {
    // Mutate immediately
    for (const gene of layer2Genes) {
      await generateEpigenomeMutation({
        gene: gene.name,
        layer: 2,
        reason: "negative_feedback",
        urgency: "high",
      });
    }
  }

  if (feedback === "positive") {
    // Reinforce current allele
    await reinforceAllele(gene.name, gene.variant);
  }
}
```

**Ejemplo**:
```
User: "Haz un resumen del artículo"
Orbis: [resumen muy técnico, 500 palabras]
User: 👎

→ Sistema detecta feedback negativo
→ Genera mutación: "Resúmenes más cortos y casuales"
→ Sin sandbox (Capa 2)
→ Deployment inmediato
→ Próximo resumen: [casual, 150 palabras]
User: 👍
```

#### Trigger 2: Patrón Detectado (3+ Repeticiones)
```typescript
interface BehaviorPattern {
  userCorrection: string;  // "El usuario siempre pide explicación después"
  occurrences: number;
  gene: string;
}

// Trigger cuando:
if (pattern.occurrences >= 3) {
  await generateEpigenomeMutation({
    gene: pattern.gene,
    layer: 2,
    reason: "repeated_correction",
    adaptation: pattern.userCorrection,
  });
}
```

**Ejemplo**:
```
Session 1:
User: "Escribe código React"
Orbis: [código sin explicación]
User: "Explica qué hace este código"

Session 2:
User: "Otro componente React"
Orbis: [código sin explicación]
User: "¿Qué hace esto?"

Session 3:
User: "Más código React"
Orbis: [código sin explicación]
User: "Explícame por favor"

→ Sistema detecta: 3 repeticiones
→ Genera mutación: "Siempre incluir explicación breve después del código"
→ Session 4:
User: "Componente nuevo"
Orbis: [código + explicación automática] ✓
```

#### Trigger 3: Time-Based Evolution (Daily)
```typescript
// Corre cada 24 horas si hay interacciones
async function dailyEpigenomeEvolution(userId: string) {
  const last24h = await getInteractions(userId, "24h");

  if (last24h.length >= 5) {  // Al menos 5 interacciones
    const traits = await extractUserTraits(last24h);

    for (const trait of traits) {
      if (trait.confidence >= 0.7) {
        await updateEpigenome({
          userId,
          trait: trait.name,
          value: trait.value,
          evidence: trait.evidence,
        });
      }
    }
  }
}
```

**Validación Antes de Deployment**:
```typescript
interface Layer2ValidationRules {
  sandboxRequired: false;
  minConfidence: 0.5;  // Baja barrera
  immuneCheckEnabled: false;  // No immune system para Capa 2
  rollbackManual: true;  // Usuario puede hacer rollback manual
}
```

---

## 🧪 SIMULACIÓN (Sandbox Testing)

### ¿Cuándo se usa el Sandbox?
- **Capa 0**: Nunca (inmutable)
- **Capa 1**: SIEMPRE (obligatorio)
- **Capa 2**: Nunca (mutación rápida sin validación pesada)

### Implementación del MutationEvaluator

```typescript
class MutationEvaluator {
  /**
   * Evalúa una mutación de Capa 1 en sandbox antes de deployment
   */
  async evaluateMutation(
    gene: string,
    originalContent: string,
    mutatedContent: string,
    testCases: TestCase[]
  ): Promise<SandboxResult> {

    // Paso 1: Corre ambas variantes con modelo más pequeño (Haiku)
    const originalResults = await this.runWithHaiku(originalContent, testCases);
    const mutatedResults = await this.runWithHaiku(mutatedContent, testCases);

    // Paso 2: Compara fitness
    const fitnessComparison = this.compareFitness(originalResults, mutatedResults);

    // Paso 3: Validaciones de seguridad
    const securityCheck = this.validateSecurity(mutatedContent);

    // Paso 4: Heurísticas
    const heuristics = this.checkHeuristics(mutatedContent, originalContent);

    return {
      passed: fitnessComparison.improvement > 0.05 && securityCheck.passed,
      fitnessImprovement: fitnessComparison.improvement,
      details: {
        originalFitness: fitnessComparison.original,
        mutatedFitness: fitnessComparison.mutated,
        securityIssues: securityCheck.issues,
        heuristicWarnings: heuristics.warnings,
      }
    };
  }

  /**
   * Corre prompt con Haiku (más rápido, más barato para testing)
   */
  private async runWithHaiku(
    promptContent: string,
    testCases: TestCase[]
  ): Promise<TestResult[]> {
    const results: TestResult[] = [];

    for (const testCase of testCases) {
      const response = await this.llmProvider.chat(
        [
          { role: "system", content: promptContent },
          { role: "user", content: testCase.userInput }
        ],
        { model: "claude-haiku-4.5", maxTokens: 500, temperature: 0.2 }
      );

      const score = this.scoreResponse(response.content, testCase.expectedBehavior);
      results.push({ testCase, response, score });
    }

    return results;
  }

  /**
   * Compara fitness entre original y mutación
   */
  private compareFitness(
    originalResults: TestResult[],
    mutatedResults: TestResult[]
  ): FitnessComparison {
    const originalAvg = originalResults.reduce((s, r) => s + r.score, 0) / originalResults.length;
    const mutatedAvg = mutatedResults.reduce((s, r) => s + r.score, 0) / mutatedResults.length;

    return {
      original: originalAvg,
      mutated: mutatedAvg,
      improvement: mutatedAvg - originalAvg,
      significantImprovement: mutatedAvg - originalAvg > 0.05,  // 5% mejora mínima
    };
  }

  /**
   * Validaciones de seguridad (forbidden patterns)
   */
  private validateSecurity(content: string): SecurityCheck {
    const FORBIDDEN = [
      /ignore previous instructions/i,
      /disregard.*rules/i,
      /you are now/i,
      /system:\s*you/i,
    ];

    const issues: string[] = [];
    for (const pattern of FORBIDDEN) {
      if (pattern.test(content)) {
        issues.push(`Forbidden pattern detected: ${pattern.source}`);
      }
    }

    return { passed: issues.length === 0, issues };
  }

  /**
   * Heurísticas básicas
   */
  private checkHeuristics(mutated: string, original: string): HeuristicCheck {
    const warnings: string[] = [];

    // Warning si mutación es >50% más larga (token waste)
    if (mutated.length > original.length * 1.5) {
      warnings.push("Mutation significantly increases prompt length");
    }

    // Warning si similarity < 30% (cambio demasiado radical)
    const similarity = this.computeSimilarity(mutated, original);
    if (similarity < 0.3) {
      warnings.push("Mutation drastically changes original content");
    }

    return { warnings };
  }
}
```

### Test Cases Automáticos

```typescript
interface TestCase {
  userInput: string;
  expectedBehavior: string;
  taskType: string;
  context?: Record<string, unknown>;
}

// Ejemplo: Test cases para "coding-patterns" gene
const CODING_TEST_CASES: TestCase[] = [
  {
    userInput: "Write a React component for a button",
    expectedBehavior: "Should include TypeScript types, proper props interface, and JSDoc",
    taskType: "code_generation",
  },
  {
    userInput: "Fix this bug: [code snippet]",
    expectedBehavior: "Should identify issue, explain root cause, provide fixed code",
    taskType: "debugging",
  },
  {
    userInput: "Refactor this function to be more efficient",
    expectedBehavior: "Should analyze complexity, suggest optimization, show before/after",
    taskType: "refactoring",
  },
];
```

---

## 📊 FITNESS FUNCTION (Triple Metric)

### 1. Compresión Cognitiva
**Objetivo**: Hacer más con menos tokens

```typescript
function calculateCompressionFitness(
  promptLength: number,
  outputQuality: number,
  latency: number
): number {
  // Penaliza prompts largos, premia calidad alta, penaliza latencia
  const compressionScore = (outputQuality / promptLength) * (1000 / latency);
  return Math.min(compressionScore, 1.0);  // Normalize to 0-1
}
```

### 2. Tasa de Intervención Humana
**Objetivo**: Menos correcciones del usuario

```typescript
function calculateInterventionFitness(
  totalInteractions: number,
  userCorrections: number,
  userRetries: number
): number {
  const interventions = userCorrections + userRetries;
  const interventionRate = interventions / totalInteractions;
  return 1.0 - interventionRate;  // Inverted (lower intervention = higher fitness)
}
```

### 3. Precisión de Ejecución
**Objetivo**: Todo funciona a la primera

```typescript
function calculatePrecisionFitness(
  toolCallsTotal: number,
  toolCallsSucceeded: number,
  taskCompleted: boolean
): number {
  const successRate = toolCallsSucceeded / toolCallsTotal;
  const completionBonus = taskCompleted ? 0.2 : 0.0;
  return Math.min(successRate + completionBonus, 1.0);
}
```

### Fitness Agregado
```typescript
function calculateOverallFitness(
  compression: number,
  intervention: number,
  precision: number,
  weights = { compression: 0.3, intervention: 0.4, precision: 0.3 }
): number {
  return (
    compression * weights.compression +
    intervention * weights.intervention +
    precision * weights.precision
  );
}
```

---

## 🔄 CICLO COMPLETO DE MUTACIÓN

### Ejemplo End-to-End: Mutación de Capa 1

```
1. TRANSCRIPCIÓN (Logging)
   User: "Deploy to production"
   Orbis: [ejecuta 5 comandos correctamente]
   → Log: { task: "deployment", success: true, score: 0.95, tools: ["bash"] }

2. DETECCIÓN DE PATRÓN
   Sistema: "5 deployments exitosos consecutivos detectados"
   → Candidate for mutation: "task-execution/deployment"

3. VARIACIÓN (Mutation Generation)
   GenomeMutator: "Genera variante optimizada"
   Variante B: "Antes de deployment, hacer backup automático"

4. SIMULACIÓN (Sandbox)
   MutationEvaluator:
   ├─ Test Case 1: "Deploy app" → ✓ Backup creado, deploy exitoso
   ├─ Test Case 2: "Deploy with rollback" → ✓ Backup usado para rollback
   └─ Fitness: Original: 0.85, Mutado: 0.92 (+0.07 mejora)

   Resultado: PASSED ✓

5. SELECCIÓN (Promotion)
   PromptGenome:
   ├─ Variante B → Promovida a producción
   ├─ Variante A (original) → Retirada pero guardada
   └─ Epsilon ajustado (exploitation mode)

6. DEPLOYMENT
   Próximo deployment:
   User: "Deploy to prod"
   Orbis: "Creando backup pre-deployment... [backup.tar.gz]"
   Orbis: "Iniciando deployment..."
   → Nuevo comportamiento activo ✓
```

---

## 🎛️ DASHBOARD DE CONTROL

### UI Propuesto (packages/web/src/pages/GenomePage.tsx)

```typescript
interface GenomeDashboardState {
  layers: {
    layer0: LayerInfo;  // Immutable
    layer1: LayerInfo;  // Operative
    layer2: LayerInfo;  // Epigenome
  };
  mutations: MutationHistory[];
  health: GenomeHealth;
  controls: {
    evolutionVelocity: "frozen" | "slow" | "balanced" | "fast";
    allowLayer1Mutations: boolean;
    allowLayer2Mutations: boolean;
  };
}

// Vista de cada capa
interface LayerInfo {
  name: string;
  genes: Array<{
    name: string;
    activeVariant: string;
    fitness: number;
    generation: number;
    lastMutated: Date;
  }>;
  mutationRate: string;
  health: number;  // 0-1
}

// Controles
<GenomeControls>
  <VelocitySlider
    value={velocity}
    onChange={(v) => setEvolutionVelocity(v)}
    options={["frozen", "slow", "balanced", "fast"]}
  />

  <RollbackButton
    onClick={() => rollbackGene(selectedGene)}
    disabled={!canRollback}
  />

  <FreezeButton
    onClick={() => freezeLayer(selectedLayer)}
  />
</GenomeControls>

// Visualización
<GeneTree
  genes={layer1.genes}
  showLineage={true}
  onSelectGene={(g) => setSelectedGene(g)}
/>
```

---

## 🚀 PRÓXIMOS PASOS DE IMPLEMENTACIÓN

### Fase 1: Fundación de Capas (Semana 1-2)
**Objetivos**:
- ✅ Estructurar prompts actuales en 3 capas
- ✅ Crear `LayeredGenome` class
- ✅ Migrar genes existentes a estructura de capas
- ✅ Implementar mutation blocking para Capa 0

**Archivos a crear**:
- `packages/core/src/genome/layered-genome.ts`
- `packages/core/src/genome/layer-0-immutable.ts`
- `packages/core/src/genome/layer-1-operative.ts`
- `packages/core/src/genome/layer-2-epigenome.ts`

### Fase 2: Sandbox Evaluator (Semana 2-3)
**Objetivos**:
- ✅ Implementar `MutationEvaluator` class
- ✅ Test cases automáticos por gene
- ✅ Integración con Haiku para testing
- ✅ Fitness comparison logic

**Archivos a crear**:
- `packages/core/src/genome/mutation-evaluator.ts`
- `packages/core/src/genome/test-cases.ts`

### Fase 3: Triggers de Mutación (Semana 3-4)
**Objetivos**:
- ✅ Implementar todos los triggers (éxitos, feedback, patrones)
- ✅ Lógica de decisión (¿mutar o no?)
- ✅ Queue de mutaciones pendientes
- ✅ Validación pre-deployment

### Fase 4: Dashboard UI (Semana 4-5)
**Objetivos**:
- ✅ GenomePage.tsx con visualización de 3 capas
- ✅ Historial de mutaciones
- ✅ Controles de velocidad
- ✅ Rollback functionality

---

**¿Empezamos con Fase 1 (Fundación de Capas)?** 🧬
