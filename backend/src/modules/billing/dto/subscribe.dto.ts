import { IsIn, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SubscribeDto {
  @ApiProperty({
    description: 'Subscription tier to subscribe to',
    enum: ['basic', 'premium', 'enterprise'],
    example: 'basic',
  })
  @IsString()
  @IsIn(['basic', 'premium', 'enterprise'], {
    message: 'Tier must be one of: basic, premium, enterprise',
  })
  tier!: string;
}
