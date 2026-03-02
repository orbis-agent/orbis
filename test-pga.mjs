/**
 * Script de prueba para PGA (Prompts Genómicos Autoevolutivos)
 * Prueba las funcionalidades básicas del sistema
 */

import { execSync } from 'child_process';

console.log('\n🧬 PRUEBA PGA — Prompts Genómicos Autoevolutivos\n');
console.log('Created by Luis Alfredo Velasquez Duran (Germany, 2025)\n');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const TEST_TOKEN = process.env.TEST_TOKEN || '';

if (!TEST_TOKEN) {
    console.log('⚠️  Para probar la API necesitas un token de autenticación.');
    console.log('   Configura TEST_TOKEN en tu .env o pásalo como variable de entorno\n');
    console.log('📝 Pruebas disponibles sin autenticación:\n');
    console.log('   1. Verificar que las migraciones están aplicadas');
    console.log('   2. Verificar que los archivos seed existen');
    console.log('   3. Verificar que el código compila\n');
} else {
    console.log('✅ Token de autenticación encontrado\n');
}

// Test 1: Verificar archivos seed
console.log('📦 Test 1: Verificando archivos seed...');
try {
    const seedFiles = [
        'packages/core/src/genome/seeds/layer0-security-gate.md',
        'packages/core/src/genome/seeds/layer0-core-identity.md',
        'packages/core/src/genome/seeds/layer0-ethics.md',
        'packages/core/src/genome/seeds/layer1-tool-usage.md',
        'packages/core/src/genome/seeds/layer1-coding-patterns.md',
        'packages/core/src/genome/seeds/layer2-communication-style.md',
    ];

    let allExist = true;
    for (const file of seedFiles) {
        try {
            execSync(`test -f ${file}`, { stdio: 'ignore' });
            console.log(`   ✅ ${file.split('/').pop()}`);
        } catch {
            console.log(`   ❌ ${file.split('/').pop()} - FALTA`);
            allExist = false;
        }
    }

    if (allExist) {
        console.log('   ✅ Todos los archivos seed existen\n');
    } else {
        console.log('   ⚠️  Faltan algunos archivos seed\n');
    }
} catch (error) {
    console.log('   ❌ Error verificando seeds:', error.message, '\n');
}

// Test 2: Verificar migraciones SQL
console.log('🗄️  Test 2: Verificando migraciones SQL...');
try {
    const migrationFiles = [
        'packages/core/sql/020_pga_layers.sql',
    ];

    for (const file of migrationFiles) {
        try {
            execSync(`test -f ${file}`, { stdio: 'ignore' });
            console.log(`   ✅ ${file.split('/').pop()}`);
        } catch {
            console.log(`   ❌ ${file.split('/').pop()} - FALTA`);
        }
    }
    console.log();
} catch (error) {
    console.log('   ❌ Error verificando migraciones:', error.message, '\n');
}

// Test 3: Verificar compilación
console.log('🔨 Test 3: Verificando compilación TypeScript...');
try {
    execSync('cd packages/core && npm run build', { stdio: 'ignore' });
    console.log('   ✅ Compilación exitosa\n');
} catch (error) {
    console.log('   ❌ Error en compilación\n');
}

// Test 4: API Health (si hay token)
if (TEST_TOKEN) {
    console.log('🏥 Test 4: Probando API /api/pga/health...');
    try {
        const curlCmd = `curl -s -H "Authorization: Bearer ${TEST_TOKEN}" ${BASE_URL}/api/pga/health`;
        const result = execSync(curlCmd, { encoding: 'utf-8' });
        const health = JSON.parse(result);

        if (health.enabled) {
            console.log('   ✅ PGA está HABILITADO');
            console.log('   ✅ Genome:', health.components.genome ? '✓' : '✗');
            console.log('   ✅ Orchestrator:', health.components.orchestrator ? '✓' : '✗');
            console.log('   ✅ DNAFingerprinter:', health.components.dnaFingerprinter ? '✓' : '✗');
        } else {
            console.log('   ⚠️  PGA está DESHABILITADO (PGA_ENABLED=false)');
        }
        console.log();
    } catch (error) {
        console.log('   ⚠️  No se pudo conectar al servidor o falta autenticación\n');
    }
}

console.log('═══════════════════════════════════════════════════════\n');
console.log('📋 Siguiente paso para activar PGA:\n');
console.log('   1. Agrega a tu .env:');
console.log('      PGA_ENABLED=true');
console.log('      PGA_SANDBOX_ENABLED=true\n');
console.log('   2. Reinicia el servidor: npm run dev\n');
console.log('   3. Verifica los logs al iniciar:');
console.log('      🧬 PGA: Loading initial seed prompts...');
console.log('      🧬 PGA enabled (Luis Alfredo Velasquez Duran, 2025)\n');
console.log('═══════════════════════════════════════════════════════\n');
