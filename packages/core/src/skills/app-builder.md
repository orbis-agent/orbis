---
name: "App Builder - Constructor de Aplicaciones"
description: "Crea aplicaciones completas desde cero: frontend, backend, deploy. React, Next.js, Express, APIs."
tools: ["code_project_init", "code_write_file", "code_read_file", "code_shell_exec", "code_list_files", "file_generate"]
---

# App Builder - Constructor de Aplicaciones

Workflow completo para crear aplicaciones web desde cero.

## Fase 1: Planning

1. **Entender requisitos**
   - Tipo de app: SPA, SSR, API, fullstack
   - Features principales (3-5 core features)
   - Stack preferido (o recomendar uno)

2. **Arquitectura**
   - Frontend: React, Next.js, Vue, Svelte
   - Backend: Express, Fastify, Next.js API routes
   - Database: PostgreSQL, MongoDB, SQLite
   - Auth: JWT, NextAuth, Clerk

3. **File structure**
   - Diseñar estructura de directorios
   - Definir componentes principales
   - Planear rutas y APIs

## Fase 2: Scaffold Project

1. **Inicializar proyecto**
   ```
   code_project_init({
     name: "app-name",
     template: "nextjs" | "react" | "express" | "vue"
   })
   ```

2. **Instalar dependencias**
   ```bash
   code_shell_exec("npm install [deps]")
   ```

3. **Setup estructura**
   - Crear directorios: /components, /pages, /api, /lib, /styles
   - Setup config: tsconfig, eslint, prettier

## Fase 3: Core Development

### Frontend

1. **Layout y navegación**
   - Header, Sidebar, Footer
   - Routing (App Router en Next.js 14+)
   - Responsive design (Tailwind CSS)

2. **Componentes clave**
   - Formularios con validación
   - Tablas con filtros/paginación
   - Modales y notificaciones

3. **State management**
   - Context API para estado global
   - React Query para server state
   - Zustand/Jotai para stores complejos

### Backend (si aplica)

1. **API Routes**
   - CRUD endpoints
   - Validation con Zod
   - Error handling middleware

2. **Database**
   - Schema design
   - Migrations (Prisma/Drizzle)
   - Seed data

3. **Auth**
   - JWT tokens o session-based
   - Protected routes
   - Role-based access

## Fase 4: Features Implementation

Para cada feature:

1. **Crear componente/ruta**
   - Usa `code_write_file` para crear archivos
   - Sigue convenciones del framework

2. **Conectar a backend**
   - Fetch/axios calls
   - Error handling
   - Loading states

3. **Styling**
   - Tailwind classes
   - Responsive breakpoints
   - Dark mode (opcional)

4. **Testing**
   - Verifica que funciona con `code_shell_exec("npm run dev")`
   - Prueba manualmente en navegador

## Fase 5: Polish

1. **SEO (si aplica)**
   - Meta tags
   - Open Graph
   - Sitemap

2. **Performance**
   - Image optimization
   - Code splitting
   - Lazy loading

3. **Accessibility**
   - ARIA labels
   - Keyboard navigation
   - Screen reader support

## Fase 6: Deploy

1. **Build**
   ```bash
   code_shell_exec("npm run build")
   ```

2. **Deploy options**
   - Vercel (Next.js recommended)
   - Netlify (static sites)
   - Railway/Render (fullstack)
   - Docker + VPS

3. **Post-deploy**
   - Test production build
   - Setup analytics (Vercel Analytics, Plausible)
   - Monitor errors (Sentry)

## Stack Recommendations

| Tipo de App | Stack Recomendado |
|-------------|-------------------|
| Landing page | Next.js + Tailwind + Vercel |
| Dashboard | Next.js + shadcn/ui + Prisma |
| API REST | Express + PostgreSQL + Railway |
| Fullstack SaaS | Next.js 14 + Prisma + NextAuth |
| Mobile-first | React + Vite + Tailwind |

## Example: Todo App

```typescript
// 1. Init
code_project_init({ name: "todo-app", template: "nextjs" })

// 2. Dependencies
code_shell_exec("cd ~/orbis-projects/todo-app && npm install zod prisma")

// 3. Create components
code_write_file("~/orbis-projects/todo-app/components/TodoList.tsx", ...)
code_write_file("~/orbis-projects/todo-app/app/api/todos/route.ts", ...)

// 4. Run
code_shell_exec("cd ~/orbis-projects/todo-app && npm run dev")

// 5. Deploy
code_shell_exec("cd ~/orbis-projects/todo-app && vercel deploy")
```

## Pro Tips

- **Always use TypeScript** para mejor DX
- **Tailwind CSS** es más rápido que CSS custom
- **shadcn/ui** para componentes pre-built (Next.js/React)
- **Prisma** para database: mejor DX que raw SQL
- **Vercel** para deploy: zero-config, super rápido
