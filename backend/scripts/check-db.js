import { readConfig } from '../src/config/env.js';
import { createPool, verifyDatabase } from '../src/db/pool.js';
let pool;
try {
  pool = createPool(readConfig());
  const result = await verifyDatabase(pool);
  console.log(`PASS: marketplace schema migration ${result.migration} is accessible`);
} catch (error) {
  console.error('FAIL: database configuration, connectivity or migration check', { code: error.code ?? 'UNKNOWN' });
  process.exitCode = 1;
} finally { if (pool) await pool.end(); }
