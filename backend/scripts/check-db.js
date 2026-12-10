import { readdir } from 'node:fs/promises';
import { readConfig } from '../src/config/env.js';
import { createPool } from '../src/db/pool.js';

let pool;

try {
    const files = await readdir(
        new URL('../db/migrations/', import.meta.url)
    );

    const expected = files
        .filter(file => /^\d+_.*\.sql$/.test(file))
        .map(file => Number(file.split('_')[0]))
        .sort((a, b) => a - b);

    if (!expected.length || new Set(expected).size !== expected.length) {
        throw new Error('Invalid local migration files');
    }

    pool = createPool(readConfig());

    const { rows } = await pool.query(
        'SELECT version FROM marketplace.schema_migrations ORDER BY version'
    );

    const applied = rows.map(row => Number(row.version));

    const missing = expected.filter(
        version => !applied.includes(version)
    );

    if (missing.length) {
        console.error('FAIL: Missing migrations:', missing.join(', '));
        process.exitCode = 1;
    } else {
        console.log('PASS: Database connection successful');
        console.log('PASS: Required migrations:', expected.join(', '));
        console.log('PASS: All local migration versions are applied');
    }

} catch (error) {
    console.error('FAIL: Database verification failed', {
        code: error.code ?? 'VERIFICATION_FAILED'
    });

    process.exitCode = 1;

} finally {
    if (pool) await pool.end();
}
