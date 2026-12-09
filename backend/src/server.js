import { readConfig } from './config/env.js';
import { createPool, verifyDatabase } from './db/pool.js';
import { createApp } from './app.js';

let pool;
try {
  const config = readConfig();
  pool = createPool(config);
  const result = await verifyDatabase(pool);
  console.log(`Database connected; marketplace migration ${result.migration} verified`);
  const app = createApp({ origins: config.origins, checkDatabase: () => verifyDatabase(pool) });
  const server = app.listen(config.port, config.host, () => console.log(`Marketplace API running at http://${config.host}:${config.port}/api/v1`));
  server.on('error', async error => {
    console.error('HTTP startup failed', { code: error.code ?? 'UNKNOWN' });
    await pool.end(); process.exitCode = 1;
  });
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 12000); deadline.unref();
    server.close(async () => {
      try { await pool.end(); clearTimeout(deadline); } catch { process.exitCode = 1; }
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error('Startup failed. Check backend/.env, Neon connectivity and migration 1.', { code: error.code ?? 'CONFIG_OR_CONNECTION' });
  if (pool) await pool.end();
  process.exitCode = 1;
}
