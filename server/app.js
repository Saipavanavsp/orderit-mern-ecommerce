// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { quota, invalidate } from './services/cache.js';
import { activity } from './services/activity.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { observe, metrics } from './middleware/monitor.js';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import apiRoutes from './routes/index.js';
import { mongoSanitizer, xssSanitizer } from './middleware/sanitize.js';
import { apiLimiter } from './middleware/rateLimiters.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { mountDocs } from './docs/swagger.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  if (env.isProd) app.set('trust proxy', 1); // behind Render / Railway proxies

  app.use(
    helmet({
      // Product images are loaded cross-origin by the two front-ends.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin(origin, cb) {
        // Allow non-browser clients (curl, Postman, server-to-server) which send no Origin.
        if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Client-App'],
    }),
  );

  app.use(observe);
  app.get('/metrics', metrics);
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin ? !env.corsOrigins.includes(origin) : req.get('sec-fetch-site') === 'cross-site') {
      return res.status(403).json({ success: false, message: 'Untrusted request origin' });
    }
    next();
  });

  app.use(express.json({
    limit: '1mb',
    verify(req, _res, bytes) {
      if (req.path === env.apiPrefix + '/payments/webhook') req.rawBody = bytes;
    },
  }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());
  app.use(mongoSanitizer);
  app.use(xssSanitizer);

  app.use('/uploads', express.static(env.paths.uploads, { maxAge: '7d', fallthrough: false }));

  mountDocs(app);

  app.use(env.apiPrefix, apiLimiter, quota, activity, (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
        /^\/(products|categories|brands|reviews|admin\/reviews|admin\/products)(\/|$)/.test(req.path)) {
      res.once('finish', () => {
        if (res.statusCode < 400) void invalidate();
      });
    }
    next();
  }, apiRoutes);

  app.get('/', (_req, res) =>
    res.json({ success: true, data: { name: 'OrderIt API', docs: '/api-docs', health: `${env.apiPrefix}/health` } }),
  );

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export default createApp;
