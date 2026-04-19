import { IsObject, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SimulateWebhookDto {
  @ApiProperty({
    description: 'Webhook event type to simulate',
    example: 'customer.subscription.updated',
  })
  @IsString()
  type!: string;

  @ApiProperty({
    description: 'Event data payload',
    example: {
      subscription_id: 'fake_sub_123',
      tier: 'premium',
      status: 'active',
    },
  })
  @IsObject()
  data!: Record<string, unknown>;
}
