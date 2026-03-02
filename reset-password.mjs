#!/usr/bin/env node
import { randomBytes, pbkdf2 } from 'crypto';
import pg from 'pg';

// Generate a secure password
const password = 'Orbis2026!Secure#' + randomBytes(2).toString('hex');

console.log('\n🔐 Nueva contraseña generada:');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`\n  ${password}\n`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('\n⚠️  Guarda esta contraseña en un lugar seguro!\n');

// Hash password
async function hashPassword(password) {
    const salt = randomBytes(16).toString('hex');
    return new Promise((resolve, reject) => {
        pbkdf2(password, salt, 100_000, 64, 'sha512', (err, derived) => {
            if (err) reject(err);
            else resolve(`${salt}:${derived.toString('hex')}`);
        });
    });
}

// Update database
const { Client } = pg;
const client = new Client({
    connectionString: process.env.DATABASE_URL || 'postgresql://orbis:orbis@localhost:5432/orbis'
});

try {
    await client.connect();
    console.log('✓ Conectado a la base de datos\n');

    const passwordHash = await hashPassword(password);

    await client.query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE email = $2',
        [passwordHash, 'luiggistattoo@gmail.com']
    );

    console.log('✓ Contraseña actualizada exitosamente\n');
    console.log('Ahora puedes iniciar sesión en:');
    console.log('  http://localhost:3002\n');
    console.log('Con:');
    console.log(`  Email: luiggistattoo@gmail.com`);
    console.log(`  Password: ${password}\n`);

} catch (error) {
    console.error('✗ Error:', error.message);
    process.exit(1);
} finally {
    await client.end();
}
