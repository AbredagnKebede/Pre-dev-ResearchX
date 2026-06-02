import { ApiProperty } from '@nestjs/swagger';
import {
  DEPENDENCY_STATUS,
  DependencyStatus,
  READINESS_STATUS,
  ReadinessStatus,
} from '../health.constants';

export class ReadinessResponseDto {
  @ApiProperty({
    enum: Object.values(READINESS_STATUS),
    example: READINESS_STATUS.READY,
    description: '"ready" only when every critical dependency is reachable.',
  })
  status!: ReadinessStatus;

  @ApiProperty({
    enum: Object.values(DEPENDENCY_STATUS),
    example: DEPENDENCY_STATUS.CONNECTED,
    description: 'PostgreSQL connectivity.',
  })
  database!: DependencyStatus;

  @ApiProperty({
    enum: Object.values(DEPENDENCY_STATUS),
    example: DEPENDENCY_STATUS.CONNECTED,
    description: 'Redis connectivity (BullMQ producer, rate limiting, cache).',
  })
  redis!: DependencyStatus;

  @ApiProperty({
    example: '2026-06-10T12:00:00.000Z',
    description: 'ISO-8601 UTC timestamp captured when the check ran.',
  })
  timestamp!: string;
}
