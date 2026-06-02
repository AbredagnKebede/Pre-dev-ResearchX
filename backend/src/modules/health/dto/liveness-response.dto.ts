import { ApiProperty } from '@nestjs/swagger';
import { LIVENESS_STATUS } from '../health.constants';

export class LivenessResponseDto {
  @ApiProperty({
    example: LIVENESS_STATUS,
    description: 'Always "ok" while the process is serving requests.',
  })
  status!: typeof LIVENESS_STATUS;

  @ApiProperty({
    example: '2026-06-10T12:00:00.000Z',
    description: 'ISO-8601 UTC timestamp captured when the check ran.',
  })
  timestamp!: string;
}
