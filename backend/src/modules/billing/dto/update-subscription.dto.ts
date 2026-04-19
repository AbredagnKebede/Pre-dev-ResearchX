import { IsIn, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateSubscriptionDto {
  @ApiProperty({
    description: 'New subscription tier',
    enum: ['basic', 'premium', 'enterprise'],
    example: 'premium',
  })
  @IsString()
  @IsIn(['basic', 'premium', 'enterprise'], {
    message: 'Tier must be one of: basic, premium, enterprise',
  })
  tier!: string;
}
