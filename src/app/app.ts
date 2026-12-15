import express, { Express } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from '../config/env.config.js';
import { createRoutes } from './routes.js';
import { container } from './container.js';
import { errorHandler } from '../shared/http/errorHandler.js';

export const createApp = (): Express => {
  const app = express();

  // 1. Global Middleware
  app.use(
    cors({
      origin: config.FRONTEND_URL,
      credentials: true,
    })
  );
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

  // 2. Health check
  app.get('/', (_req, res) => {
    res.send('Deeda-Mart API Running 🚀');
  });

  // 3. API Routes
  app.use('/api', createRoutes(container));

  // 4. Centralized Error Handler
  app.use(errorHandler);

  return app;
};

export const app = createApp();
