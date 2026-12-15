import http from 'node:http';
import { app } from './app/app.js';
import { container } from './app/container.js';
import { config } from './config/env.config.js';
import { logger } from './shared/logger/Logger.js';

const PORT = config.PORT || 5000;

const httpServer = http.createServer(app);
const realtimeGateway = container.initRealtime(httpServer);

httpServer.listen(PORT, () => {
  logger.info(`Server running on port ${PORT}`);
  void container.emailTransport.verifyConnection();
  container.emailRetryWorker.start();
  container.notificationWorker.start();
  container.reservationExpiryWorker.start();
});

const shutdown = async (signal: string) => {
  logger.info(`Received ${signal}; shutting down gracefully`);
  container.emailRetryWorker.stop();
  container.notificationWorker.stop();
  container.reservationExpiryWorker.stop();
  await realtimeGateway.close();
  httpServer.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
