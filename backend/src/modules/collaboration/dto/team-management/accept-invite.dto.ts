import { IsString, IsUUID, IsNotEmpty } from 'class-validator';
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
    description: 'Invite ID from email link',
    example: 'uuid',
  })
  @IsUUID()
  @IsNotEmpty()
  invite_id!: string;
}
