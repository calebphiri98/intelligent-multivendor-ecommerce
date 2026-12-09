import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { healthRouter } from './routes/health.js';
import { errorHandler, notFound } from './middleware/errors.js';

export function createApp({ origins, checkDatabase }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    req.id = randomUUID();
    res.set('X-Request-ID', req.id);
    next();
  });
  app.use(helmet());
  app.use(cors({ origin(origin, callback) {
    if (!origin || origins.includes(origin)) return callback(null, true);
    const error = new Error('Origin not allowed'); error.code = 'ORIGIN_DENIED';
    callback(error);
  } }));
  app.use(express.json({ limit: '100kb' }));
  app.get('/api/v1', (_req, res) => res.json({ name: 'Intelligent Marketplace API', version: 'v1' }));
  app.use('/api/v1/health', healthRouter(checkDatabase));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
