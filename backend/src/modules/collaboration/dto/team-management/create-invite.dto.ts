import { IsEmail, IsEnum, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export class CreateInviteDto {
  @ApiProperty({
    description: 'Email address of the user to invite',
    example: 'user@example.com',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value
  )
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({
    description: 'Role to assign to the invited user',
    enum: ['editor', 'viewer', 'commenter'],
    example: 'editor',
  })
  @IsEnum(['editor', 'viewer', 'commenter'])
  @IsNotEmpty()
  role!: 'editor' | 'viewer' | 'commenter';
}
