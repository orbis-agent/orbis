---
name: "Web Research - Investigación Profunda"
description: "Investigación completa en la web: búsqueda, scraping, análisis y resumen de información"
tools: ["web_search_google", "web_scrape", "browser_navigate", "file_generate", "save_memory"]
---

# Web Research - Investigación Profunda

Protocolo completo para investigar cualquier tema en la web.

## Fase 1: Búsqueda Inicial

1. **Identificar keywords clave**
   - Extrae 3-5 términos principales del tema
   - Incluye variaciones y sinónimos

2. **Búsqueda en Google**
   - Usa `web_search_google` con cada keyword
   - Busca: artículos, papers, noticias, foros
   - Guarda URLs relevantes

3. **Filtrar resultados**
   - Prioriza: dominios oficiales, papers académicos, artículos recientes
   - Descarta: spam, ads, contenido duplicado

## Fase 2: Extracción de Datos

1. **Scraping profundo**
   - Para cada URL relevante:
     - Usa `web_scrape` con el selector apropiado
     - Extrae: títulos, párrafos, datos estructurados
     - Si falla, usa `browser_navigate` para páginas dinámicas

2. **Organizar información**
   - Agrupa por subtemas
   - Identifica patrones y tendencias
   - Nota contradicciones o discrepancias

## Fase 3: Análisis

1. **Sintetizar hallazgos**
   - Crea resumen ejecutivo (3-5 puntos clave)
   - Lista fuentes primarias
   - Identifica gaps de información

2. **Validar credibilidad**
   - Cross-reference entre múltiples fuentes
   - Verifica fechas de publicación
   - Evalúa autoridad de autores/sitios

## Fase 4: Entrega

1. **Generar reporte**
   - Usa `file_generate` para crear informe markdown
   - Estructura:
     - Executive Summary
     - Hallazgos Principales
     - Fuentes y Referencias
     - Conclusiones

2. **Guardar contexto**
   - Usa `save_memory` para recordar hallazgos clave
   - Guarda URLs importantes para futuras referencias

## Tips Avanzados

- **Para temas técnicos**: Busca en GitHub, Stack Overflow, docs oficiales
- **Para noticias**: Filtra últimas 24h, cross-reference medios
- **Para productos**: Busca reviews, comparativas, Reddit discussions
- **Para investigación académica**: Google Scholar, arXiv, ResearchGate

## Ejemplo de Uso

```
Usuario: "Investiga sobre GPT-4 Turbo y sus capacidades"

1. web_search_google("GPT-4 Turbo capabilities")
2. web_search_google("GPT-4 Turbo vs GPT-4 comparison")
3. web_scrape(openai.com/blog) → artículo oficial
4. web_scrape(reddit.com/r/OpenAI) → opiniones usuarios
5. Sintetizar → Reporte completo
6. file_generate("gpt4-turbo-research.md")
```
