import express, { Express } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from '../config/env.config.js';
import { createCorsOptions } from '../config/cors.js';
import { createRoutes } from './routes.js';
import { container } from './container.js';
import { errorHandler } from '../shared/http/errorHandler.js';
import {
  createApiStandardLimiter,
  createHelmetMiddleware,
  csrfProtection,
} from '../shared/http/securityMiddleware.js';

export const createApp = (): Express => {
  const app = express();

  // Trust Render / reverse-proxy headers (X-Forwarded-Proto, X-Forwarded-For)
  app.set('trust proxy', config.TRUST_PROXY_HOPS);

  // 1. Global Security & Parsing Middleware
  app.use(createHelmetMiddleware());
  const corsOptions = createCorsOptions({
    allowedOrigins: config.CORS_ORIGINS,
    allowVercelPreviewOrigins: config.ALLOW_VERCEL_PREVIEW_ORIGINS,
  });
  app.use(cors(corsOptions));
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());
  app.use('/api', createApiStandardLimiter());
  app.use('/api', csrfProtection);

  // 2. Health check
  app.get('/', (_req, res) => {
    res.send('Deeda-Mart API Running 🚀');
  });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      environment: config.NODE_ENV,
      socketEnabled: true,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // 3. API Routes
  app.use('/api', createRoutes(container));

  // 4. Centralized Error Handler
  app.use(errorHandler);

  return app;
};

export const app = createApp();
