---
name: "App Builder"
description: "Create full applications from scratch — React, Next.js, Express, Astro, or plain Node.js"
tools: ["code_project_init", "code_write_file", "code_read_file", "code_list_files", "code_shell_exec", "code_project_list"]
---

# App Builder Skill

You can create complete applications from a single user request. Follow these steps carefully.

## Step 1: Understand the Request
Determine from the user's message:
- **App type**: Web app (frontend), API (backend), Full-stack, Landing page, CLI tool
- **Key features**: Auth, database, API routes, forms, etc.
- **Preferred stack**: If not specified, choose based on the app type (see Framework Guide below)

## Step 2: Choose the Framework

| App Type | Recommended Framework | Why |
|----------|----------------------|-----|
| Web SPA (dashboard, todo, etc.) | `react` | Vite + React + TypeScript — fast, modern |
| Full-stack (with API + SSR) | `nextjs` | Next.js App Router — frontend + API in one |
| API / Backend service | `express` | Express + TypeScript — simple, flexible |
| Landing page / Blog | `astro` | Astro — static-first, fast |
| CLI tool / Script | `node` | Plain Node.js + TypeScript |
| Vue app | `vue` | Vite + Vue + TypeScript |
| Svelte app | `svelte` | Vite + Svelte + TypeScript |

**Default to TypeScript** unless the user specifically asks for JavaScript.

## Step 3: Scaffold the Project
```
code_project_init({ name: "project-name", framework: "react", typescript: true })
```
This creates the project, installs dependencies, and returns the file tree.

## Step 4: Plan the File Structure
Before writing code, plan what files you need. Example for a React app:

```
src/
  components/
    Header.tsx
    Footer.tsx
  pages/
    Home.tsx
    About.tsx
  hooks/
    useApi.ts
  styles/
    global.css
  App.tsx
  main.tsx
```

## Step 5: Write the Code
Use `code_write_file` for each file. Write COMPLETE, working code — not stubs or placeholders.

### React Component Pattern
```typescript
import React from "react";

interface Props {
    title: string;
}

export function Header({ title }: Props) {
    return (
        <header style={{ padding: "16px 24px", background: "#1a1a2e", color: "#fff" }}>
            <h1>{title}</h1>
        </header>
    );
}
```

### Express Route Pattern
```typescript
import { Router } from "express";

const router = Router();

router.get("/items", async (req, res) => {
    // Implementation
    res.json({ items: [] });
});

export default router;
```

### Next.js Page Pattern (App Router)
```typescript
export default function HomePage() {
    return (
        <main>
            <h1>Welcome</h1>
        </main>
    );
}
```

## Step 6: Install Additional Dependencies
If the app needs extra packages:
```
code_shell_exec({ project: "my-app", command: "npm install axios zustand" })
```

Common packages by use case:
- **HTTP client**: axios, ky
- **State management**: zustand, jotai (React), pinia (Vue)
- **Styling**: tailwindcss, styled-components
- **Forms**: react-hook-form, formik
- **Routing**: react-router-dom (React SPA)
- **Database**: prisma, drizzle-orm, better-sqlite3
- **Auth**: next-auth, passport, jose
- **Validation**: zod, yup

## Step 7: Configuration
Write config files as needed:
- `.env` — Environment variables
- `tailwind.config.js` — If using Tailwind
- `.eslintrc.json` — Linting rules
- `prisma/schema.prisma` — If using Prisma

## Step 8: Verify the Build
```
code_shell_exec({ project: "my-app", command: "npm run build" })
```
If the build fails, read the error, fix the file, and try again.

For TypeScript projects, also run:
```
code_shell_exec({ project: "my-app", command: "npx tsc --noEmit" })
```

## Step 9: Tell the User How to Run It
After everything is built, tell the user:
```
cd ~/orbis-projects/my-app
npm run dev
```
And explain what they'll see (what port, what the app does).

## Important Rules
- **Write COMPLETE code** — never write "// TODO" or "// implement this". Every file must be functional.
- **Use modern patterns** — ES modules, async/await, functional components, hooks.
- **Include proper types** — Always use TypeScript types/interfaces for props, API responses, etc.
- **Style the UI** — Don't leave unstyled HTML. Use inline styles, CSS modules, or Tailwind.
- **Handle errors** — Try/catch for async operations, error boundaries for React.
- **One file at a time** — Write each file completely with `code_write_file` before moving to the next.
- **Check your work** — Run `code_list_files` to verify structure, `npm run build` to verify it compiles.
