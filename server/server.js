// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { rebuildAffinity } from './services/affinity.js';
import { listenForOrders } from './services/orderEvents.js';
import { refreshVectors } from './services/vectorIndex.js';
import { drainMail } from './services/delivery.js';
import { drainPayments, reconcilePayments } from './services/payment.service.js';
import { reconcileStock } from './services/reconcile.js';
import { expireReservations } from './services/order.service.js';
import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection:', reason);
});

async function start() {
  try {
    await connectDB();
  } catch {
    process.exit(1);
  }

  const refreshAffinity = () => rebuildAffinity().catch(() => logger.warn('Recommendation refresh unavailable'));
  if (!process.env.REDIS_URL) refreshAffinity();
  const recommendations = setInterval(() => {
    if (!process.env.REDIS_URL) refreshAffinity();
  }, 900000);
  recommendations.unref();
  const subscriber = listenForOrders();
  const refresh = () => {
    if (process.env.HYBRID_SEARCH !== 'off') refreshVectors().catch(() => logger.warn('Vector training unavailable'));
  };
  refresh();
  const training = setInterval(refresh, 300000);
  training.unref();
  const timer = setInterval(() => expireReservations().catch(() => logger.error('Reservation sweep failed')), 30000);
  timer.unref();
  const audit = setInterval(() => reconcileStock().catch(() => logger.error('Stock check failed')), 300000);
  audit.unref();
  const payments = setInterval(() => reconcilePayments().catch(() => logger.error('Payment check failed')), 60000);
  payments.unref();
  const deliveries = setInterval(() => {
    drainMail().catch(() => logger.warn('Mail retry scheduled'));
    drainPayments().catch(() => logger.warn('Payment event retry scheduled'));
  }, 15000);
  deliveries.unref();
  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info(`OrderIt API listening on http://localhost:${env.port}${env.apiPrefix} (${env.nodeEnv}) - developed by Sai Pavan`);
    logger.info(`Swagger docs at http://localhost:${env.port}/api-docs`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      logger.error(
        `Port ${env.port} is already in use. PowerShell: netstat -ano | findstr :${env.port}  then  taskkill /PID <pid> /F`,
      );
    } else {
      logger.error('Server error:', err);
    }
    process.exit(1);
  });

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down gracefully...`);
    clearInterval(timer);
    clearInterval(recommendations);
    subscriber?.disconnect();
    clearInterval(training);
    clearInterval(audit);
    clearInterval(payments);
    clearInterval(deliveries);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();
