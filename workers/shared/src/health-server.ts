import { createServer, Server } from 'http';
import type { Worker } from 'bullmq';
import { metrics } from './metrics';
import type { StructuredLogger } from './logger';

export interface HealthServerOptions {
  port: number;
  workers: Worker[];
  logger: StructuredLogger;
}

export function startWorkerHealthServer({
  port,
  workers,
  logger,
}: HealthServerOptions): Server {
  const server = createServer((req, res) => {
    if (req.url === '/health') {
      const workerStates = workers.map((worker) => ({
        name: worker.name,
        running: worker.isRunning(),
      }));
      const healthy = workerStates.every((worker) => worker.running);

      res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: healthy ? 'healthy' : 'degraded',
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          workers: workerStates,
        }),
      );
      return;
    }

    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
      res.end(metrics.toPrometheus());
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  server.listen(port, () => {
    logger.info('Worker health server started', { port });
  });

  return server;
}
