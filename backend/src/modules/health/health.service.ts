import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { LivenessResponseDto } from './dto/liveness-response.dto';
import { ReadinessResponseDto } from './dto/readiness-response.dto';
import {
  DEPENDENCY_STATUS,
  DependencyStatus,
  LIVENESS_STATUS,
  READINESS_PROBE_TIMEOUT_MS,
  READINESS_STATUS,
} from './health.constants';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService
  ) {}

  checkHealth(): LivenessResponseDto {
    return { status: LIVENESS_STATUS, timestamp: new Date().toISOString() };
  }

  async checkReady(): Promise<ReadinessResponseDto> {
    const [database, redis] = await Promise.all([
      this.probe('postgres', () => this.prisma.$queryRaw`SELECT 1`),
      this.probe('redis', () => this.redis.getClient().ping()),
    ]);

    const ready =
      database === DEPENDENCY_STATUS.CONNECTED &&
      redis === DEPENDENCY_STATUS.CONNECTED;

    return {
      status: ready ? READINESS_STATUS.READY : READINESS_STATUS.NOT_READY,
      database,
      redis,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Runs one dependency probe and never throws: any error or timeout is mapped
   * to DISCONNECTED. This keeps `checkReady` a pure status response and stops a
   * single failing dependency from crashing the check for the others.
   */
  private async probe(
    name: string,
    check: () => Promise<unknown>
  ): Promise<DependencyStatus> {
    try {
      await this.withTimeout(check(), READINESS_PROBE_TIMEOUT_MS, name);
      return DEPENDENCY_STATUS.CONNECTED;
    } catch (error) {
      this.logger.error(
        `Readiness probe "${name}" failed`,
        error instanceof Error ? error.stack : String(error)
      );
      return DEPENDENCY_STATUS.DISCONNECTED;
    }
  }

  private withTimeout<T>(
    work: Promise<T>,
    ms: number,
    label: string
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} probe timed out after ${ms}ms`)),
        ms
      );
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }
}
