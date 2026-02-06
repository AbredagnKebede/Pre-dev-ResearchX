import { IsString, IsOptional, IsUUID, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AcceptInviteDto {
  @ApiProperty({
    description: 'Invite token from email link',
    example: 'abc123...',
  })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({
    description: 'Invite ID (optional, helps with lookup)',
    example: 'uuid',
    required: false,
  })
  @IsUUID()
  @IsOptional()
  invite_id?: string;
}
