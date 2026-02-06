import { ApiProperty } from '@nestjs/swagger';

export class InviteResponseDto {
  @ApiProperty({ example: 'uuid' })
  invite_id!: string;

  @ApiProperty({ example: 'user@example.com' })
  email!: string;

  @ApiProperty({ example: 'editor' })
  role!: string;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  expires_at!: string;
}
