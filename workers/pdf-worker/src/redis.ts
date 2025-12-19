import IORedis from 'ioredis';

export function createConnection(): IORedis {
  return new IORedis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
    maxRetriesPerRequest: null,
  });
}
