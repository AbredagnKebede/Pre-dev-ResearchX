import { IsEnum, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateMemberRoleDto {
  @ApiProperty({
    description: 'New role for the team member',
    enum: ['editor', 'viewer', 'commenter'],
    example: 'editor',
  })
  @IsEnum(['editor', 'viewer', 'commenter'])
  @IsNotEmpty()
  role!: 'editor' | 'viewer' | 'commenter';
}
