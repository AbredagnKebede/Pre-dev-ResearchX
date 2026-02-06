import { ApiProperty } from '@nestjs/swagger';

export class MemberResponseDto {
  @ApiProperty({ example: 'uuid' })
  user_id!: string;

  @ApiProperty({ example: 'user@example.com' })
  email!: string;

  @ApiProperty({ example: 'John Doe', nullable: true })
  name!: string | null;

  @ApiProperty({ example: 'editor' })
  role!: string;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  joined_at!: string;

  @ApiProperty({ example: 'uuid', nullable: true })
  invited_by!: string | null;
}
