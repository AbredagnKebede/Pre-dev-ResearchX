import { ApiProperty } from '@nestjs/swagger';

export class ActivityUserDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'John Doe', nullable: true })
  name!: string | null;

  @ApiProperty({ example: 'user@example.com' })
  email!: string;
}

export class ActivityResponseDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'commented' })
  action!: string;

  @ApiProperty({ type: 'object', example: { comment_id: 'uuid' } })
  details!: Record<string, unknown>;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  created_at!: string;

  @ApiProperty({ type: ActivityUserDto, nullable: true })
  user!: ActivityUserDto | null;
}
