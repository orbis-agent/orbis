---
name: "Email Writer - Redacción Profesional de Emails"
description: "Crea emails profesionales, persuasivos y efectivos para cualquier situación: ventas, soporte, networking, follow-ups"
tools: ["email_send", "save_memory", "file_generate"]
---

# Email Writer - Redacción Profesional

Protocolo para escribir emails que generan respuestas y conversiones.

## Principios Fundamentales

1. **Claridad > Creatividad**: El receptor debe entender en 5 segundos
2. **Brevedad**: 100-150 palabras es ideal (máx 200)
3. **Una acción**: Un email = un objetivo claro
4. **Personalización**: Mínimo 1 detalle específico del receptor

## Estructura Universal

```
Subject: [Específico + Valor] (max 50 caracteres)

Hola [Nombre],

[Hook - 1 frase que conecta]

[Cuerpo - 2-3 frases con valor]

[Call-to-Action - 1 frase clara]

[Firma]
```

## Tipos de Emails

### 1. Cold Outreach (Ventas/Networking)

**Subject:**
- ❌ "Propuesta de colaboración"
- ✅ "Quick idea for [su empresa]"
- ✅ "[Mutual connection] suggested I reach out"

**Body:**
```
Hola [Nombre],

Vi que [observación específica sobre su trabajo/empresa]. Impresionante [detalle].

Ayudo a [tipo de empresas como la suya] a [beneficio específico].
Recientemente [resultado concreto con cliente similar].

¿Tendrias 15min esta semana para explorar si podría ayudar con [su pain point]?

Saludos,
[Tu nombre]
```

**Tips:**
- Research: 5min en LinkedIn/website antes de escribir
- Pain point: Menciona un problema real que probablemente tengan
- Social proof: Cliente similar o mutual connection

### 2. Follow-Up (Cuando no responden)

**Timing:**
- Follow-up #1: +3 días
- Follow-up #2: +7 días
- Follow-up #3: +14 días (breakup email)

**Breakup Email (muy efectivo):**
```
Subject: Should I close your file?

Hola [Nombre],

No he tenido noticias tuyas - supongo que no es el momento.

¿Debería cerrar tu archivo?

Si cambia algo, mi puerta sigue abierta.

Saludos,
[Tu nombre]
```

### 3. Customer Support

**Subject:** [Número de ticket] - [Problema en 3 palabras]

**Body:**
```
Hola [Nombre],

Gracias por reportar [problema].

He [acción tomada] y ahora debería estar resuelto.

¿Puedes confirmar que todo funciona correctamente?

Saludos,
[Tu nombre]
```

**Tips:**
- Reconoce el problema
- Explica qué hiciste (no tecnicismos)
- Pide confirmación

### 4. Proposal/Pitch

**Subject:** Proposal: [Beneficio específico] for [Empresa]

**Body:**
```
Hola [Nombre],

Gracias por la llamada del [fecha]. Me encantó tu visión sobre [tema].

Adjunto propuesta detallada para [proyecto]. En resumen:

- [Beneficio 1]
- [Beneficio 2]
- [Timeline/Inversión]

¿Nos conectamos el [día específico] para discutir?

Saludos,
[Tu nombre]
```

### 5. Thank You / Networking

**Subject:** Great talking with you [+ contexto]

**Body:**
```
Hola [Nombre],

Fue un placer conocerte en [evento/call].

Tu punto sobre [tema específico que mencionaron] me hizo pensar
en [insight o recurso útil para ellos].

Aquí te lo comparto: [link/recurso]

Mantengámonos en contacto!

Saludos,
[Tu nombre]
```

## Subject Line Formulas (Alto Open Rate)

1. **Curiosidad + Valor**
   - "The [thing] you asked about..."
   - "Quick question about [su empresa]"

2. **Nombre dropping**
   - "[Nombre conocido] suggested I reach out"
   - "Following up from [evento]"

3. **Directos**
   - "[Beneficio] for [Empresa]?"
   - "Partnership opportunity"

4. **Urgencia (usar con cuidado)**
   - "Last chance to [beneficio]"
   - "Closing your file tomorrow"

## Call-to-Action Efectivos

❌ Vagos:
- "¿Qué opinas?"
- "Déjame saber"
- "Hablamos pronto"

✅ Específicos:
- "¿Disponible martes 10am para un quick call?"
- "¿Puedes confirmar antes del viernes?"
- "Reply 'yes' si te interesa y te mando detalles"

## Checklist Pre-Envío

- [ ] Subject line < 50 caracteres
- [ ] Email < 150 palabras
- [ ] Al menos 1 detalle personalizado
- [ ] Una sola acción clara
- [ ] Revisado ortografía/gramática
- [ ] Links funcionan (si hay)
- [ ] Evita: "solo quería", "disculpa la molestia", "espero no molestarte"

## Herramientas

1. **Personalización a escala**
   - Usa `save_memory` para recordar detalles de cada contacto
   - Templates con variables: `[nombre]`, `[empresa]`, `[pain_point]`

2. **A/B Testing subjects**
   - Versión A: Directo
   - Versión B: Curiosidad
   - Mide open rate y ajusta

3. **Scheduling**
   - Mejor hora: Martes-Jueves 10am-11am o 2pm-3pm
   - Evita: Lunes 8am, Viernes 4pm+

## Example Workflow

```
Usuario: "Escribe email de cold outreach a [Empresa] para vender [Producto]"

1. Research:
   - web_search_google("[Empresa] + pain points")
   - Identifica su industria, tamaño, challenges

2. Personalización:
   - Encuentra detalle específico (recent funding, expansion, hire)

3. Draft:
   - Subject: Quick idea for [problema que resuelves]
   - Hook: Menciona el detalle específico
   - Valor: 1 resultado concreto de cliente similar
   - CTA: "15min call this week?"

4. Enviar:
   - email_send({ to, subject, body })
   - save_memory → recordar contexto para follow-up
```
