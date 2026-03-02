# PGA Platform Migration Plan

**Status**: Preparation Complete, Ready for Execution
**Created**: 2026-02-27
**Author**: Luis Alfredo Velasquez Duran

---

## Objective

Migrate Orbis from internal PGA implementation to using PGA Platform as an external npm package (@pga/core).

**Why**: Validate PGA Platform as standalone open-source product before public launch.

---

## ✅ Completed (Session 1)

1. **Backup & Safety**
   - ✅ Created branch: `backup-before-pga-migration`
   - ✅ Created branch: `feature/pga-platform-integration`
   - ✅ Database backup: `orbis_backup_YYYYMMDD_HHMMSS.sql`

2. **PGA Platform Preparation**
   - ✅ Built all packages: `npm run build` in pga-platform
   - ✅ npm link global:
     - `@pga/core`
     - `@pga/adapters-llm-anthropic`
     - `@pga/adapters-storage-postgres`

3. **Analysis**
   - ✅ Identified 20 files to remove from Orbis
   - ✅ Identified integration points in agent.ts and server.ts
   - ✅ Mapped database schema differences

---

## 🎯 TODO (Session 2 - PGA Platform Repo)

### Step 1: Remove Internal PGA from Orbis

**Files to DELETE** (20 total):

#### Core Genome System (10 files)
```
packages/core/src/genome/layered-genome.ts
packages/core/src/genome/mutation-orchestrator.ts
packages/core/src/genome/mutation-evaluator.ts
packages/core/src/genome/mutation-triggers.ts
packages/core/src/genome/dna-fingerprinter.ts
packages/core/src/genome/gene-splicer.ts
packages/core/src/genome/genome-mutator.ts
packages/core/src/genome/prompt-genome.ts
packages/core/src/genome/ab-testing.ts
packages/core/src/genome/seed-loader.ts
```

#### Seed Prompts (6 files)
```
packages/core/src/genome/seeds/layer0-security-gate.md
packages/core/src/genome/seeds/layer0-core-identity.md
packages/core/src/genome/seeds/layer0-ethics.md
packages/core/src/genome/seeds/layer1-tool-usage.md
packages/core/src/genome/seeds/layer1-coding-patterns.md
packages/core/src/genome/seeds/layer2-communication-style.md
```

#### Database & Routes (2 files)
```
packages/core/sql/020_pga_layers.sql
packages/core/src/routes/pga.ts
```

#### Frontend (2 files)
```
packages/web/src/pages/GenomePage.tsx
packages/web/src/hooks/useGenome.ts
```

**Command**:
```bash
cd /Users/luisvelasquez/orbis
rm -rf packages/core/src/genome/
rm packages/core/sql/020_pga_layers.sql
rm packages/core/src/routes/pga.ts
rm packages/web/src/pages/GenomePage.tsx
rm packages/web/src/hooks/useGenome.ts
```

---

### Step 2: Modify Existing Files

#### `packages/core/src/server.ts`

**Remove lines**:
- Lines 64-65: Genome imports
- Lines 278-287: PGA seed loader initialization
- Lines 436-440: PGA router registration
- Lines 521-540: PGA mutation scheduler

#### `packages/core/src/agent/agent.ts`

**Remove**:
- Lines 38-40: Genome imports
- Line 208: `pgaGenome` property
- Line 210: `mutationOrchestrator` property
- Lines 252-259: PGA initialization block
- Lines 322-338: PGA getter methods
- Lines 338+: `runPGAMutationCycle()` method

#### `packages/web/src/app/App.tsx`

**Remove**: References to GenomePage route

#### `packages/web/src/components/ui/Sidebar.tsx`

**Remove**: Genome navigation link

---

### Step 3: Install PGA Platform Packages

```bash
cd /Users/luisvelasquez/orbis/packages/core

# Link the packages we prepared
npm link @pga/core
npm link @pga/adapters-llm-anthropic
npm link @pga/adapters-storage-postgres

# Add to package.json
npm install --save @pga/core@latest @pga/adapters-llm-anthropic@latest @pga/adapters-storage-postgres@latest
```

---

### Step 4: Integrate PGA Platform

#### Update `packages/core/src/agent/agent.ts`

**Add imports**:
```typescript
import { PGA, GenomeInstance } from '@pga/core';
import { ClaudeAdapter } from '@pga/adapters-llm-anthropic';
import { PostgresAdapter } from '@pga/adapters-storage-postgres';
```

**Initialize in constructor**:
```typescript
constructor(db: DatabaseClient) {
    this.db = db;

    if (process.env.PGA_ENABLED === "true") {
        this.pga = new PGA({
            llm: new ClaudeAdapter({
                apiKey: process.env.ANTHROPIC_API_KEY!,
            }),
            storage: new PostgresAdapter({
                connectionString: process.env.DATABASE_URL!,
            }),
        });
    }
}
```

**Add property**:
```typescript
private pga?: PGA;
private genomeInstance?: GenomeInstance;
```

**Initialize genome**:
```typescript
async initializeGenome(userId: string) {
    if (!this.pga) return;

    await this.pga.initialize();

    // Load or create genome for this user
    const genomes = await this.pga.listGenomes();
    const existingGenome = genomes.find(g => g.userId === userId);

    if (existingGenome) {
        this.genomeInstance = await this.pga.loadGenome(existingGenome.id);
    } else {
        this.genomeInstance = await this.pga.createGenome({
            name: `orbis-${userId}`,
            userId,
        });
    }
}
```

#### Update `packages/core/src/server.ts`

**No PGA-specific code needed** - PGA Platform handles its own initialization.

---

### Step 5: Database Migration

#### Option A: Fresh Start (if no important data)
```bash
docker exec -it orbis-db-1 psql -U orbis -d orbis -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
```

Then let @pga/adapters-storage-postgres create its schema.

#### Option B: Data Migration (if data exists)

Create migration script: `scripts/migrate-pga-data.ts`

```typescript
// Map old schema to new schema
// prompt_layers → genomes table
// user_dna → user_profiles table
// mutation_log → evolution_history table
```

---

### Step 6: Test & Validate

```bash
cd /Users/luisvelasquez/orbis

# Build
npm run build

# Check for TypeScript errors
npm run typecheck

# Start server
npm run dev

# Test PGA functionality
# 1. Create a genome
# 2. Chat with agent
# 3. Record feedback
# 4. Trigger evolution
# 5. Check metrics
```

---

### Step 7: Frontend (Future - @pga/ui-react)

**Create in PGA Platform repo**:
```
pga-platform/packages/ui-react/
├── src/
│   ├── components/
│   │   ├── GenomeVisualization.tsx
│   │   ├── DNAProfileCard.tsx
│   │   ├── MutationHistory.tsx
│   │   └── FitnessChart.tsx
│   └── index.ts
└── package.json
```

**Then use in Orbis**:
```bash
npm install @pga/ui-react
```

```tsx
import { GenomeVisualization } from '@pga/ui-react';

<GenomeVisualization genomeId={genomeId} />
```

---

## Rollback Plan

If anything breaks:

```bash
# Go back to backup branch
git checkout backup-before-pga-migration

# Restore database
cat orbis_backup_YYYYMMDD_HHMMSS.sql | docker exec -i orbis-db-1 psql -U orbis -d orbis
```

---

## Success Criteria

- [ ] Orbis builds without errors
- [ ] TypeScript compiles cleanly
- [ ] PGA Platform integration works
- [ ] Can create genomes
- [ ] Can evolve genomes
- [ ] Database migrations complete
- [ ] No internal PGA code remains

---

## Next Session Command

When you open PGA Platform session:

```
Read PGA-MIGRATION-PLAN.md in /Users/luisvelasquez/orbis/ and continue
the migration from Step 1. We have backups, branches, and npm link ready.
```

---

**Status**: Ready for execution in PGA Platform session.
