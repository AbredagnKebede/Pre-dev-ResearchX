import { PrismaClient } from '@prisma/client';
import { createConnection } from './redis';

const prisma = new PrismaClient();
const redisConnection = createConnection();

export function getWorkerPrisma(): PrismaClient {
  return prisma;
}

export function getWorkerRedisConnection() {
  return redisConnection;
}

export async function disconnectWorkerDependencies(): Promise<void> {
  await Promise.allSettled([prisma.$disconnect(), redisConnection.quit()]);
}
