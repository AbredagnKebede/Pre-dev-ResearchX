import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TierLimitsDto {
  @ApiProperty({ example: 5 })
  researches_per_month!: number;

  @ApiProperty({ example: 500 })
  chat_messages_per_project!: number;

  @ApiProperty({ example: 180 })
  retention_days!: number;

  @ApiProperty({ example: false })
  collaboration!: boolean;

  @ApiProperty({ example: false })
  monitoring!: boolean;
}

export class SubscriptionResponseDto {
  @ApiPropertyOptional({ example: 'uuid' })
  subscription_id?: string;

  @ApiProperty({ example: 'premium' })
  tier!: string;

  @ApiProperty({ example: 'active' })
  status!: string;

  @ApiPropertyOptional({ example: '2024-01-01T00:00:00Z' })
  current_period_start!: string | null;

  @ApiPropertyOptional({ example: '2024-02-01T00:00:00Z' })
  current_period_end!: string | null;

  @ApiProperty({ example: false })
  cancel_at_period_end!: boolean;

  @ApiProperty({ type: TierLimitsDto })
  limits!: TierLimitsDto;
}

export class InvoiceResponseDto {
  @ApiProperty({ example: 'inv_123' })
  id!: string;

  @ApiProperty({ example: 2900 })
  amount!: number;

  @ApiProperty({ example: 'usd' })
  currency!: string;

  @ApiProperty({ example: 'paid' })
  status!: string;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  createdAt!: string;

  @ApiPropertyOptional({ example: 'https://billing.example/invoice.pdf' })
  pdfUrl?: string;
}

export class InvoicesListResponseDto {
  @ApiProperty({ type: [InvoiceResponseDto] })
  data!: InvoiceResponseDto[];

  @ApiProperty({ example: 1 })
  total!: number;
}

export class SubscribeResponseDto {
  @ApiPropertyOptional({ example: false })
  requires_confirmation?: boolean;

  @ApiPropertyOptional({ example: 'uuid' })
  subscription_id?: string;

  @ApiPropertyOptional({ example: 'cs_test_123' })
  checkout_session_id?: string;

  @ApiPropertyOptional({ example: 'https://checkout.stripe.com/...' })
  checkout_url?: string;

  @ApiPropertyOptional({ example: 'premium' })
  tier_pending?: string;

  @ApiPropertyOptional({ example: 'premium' })
  tier?: string;

  @ApiPropertyOptional({ example: 'active' })
  status?: string;

  @ApiPropertyOptional({
    example:
      'Complete the Stripe checkout session to activate your subscription and tier access.',
  })
  message?: string;
}

export class UpdateSubscriptionResponseDto {
  @ApiPropertyOptional({ example: true })
  requires_confirmation?: boolean;

  @ApiPropertyOptional({ example: 'basic' })
  current_tier?: string;

  @ApiPropertyOptional({ example: 'premium' })
  requested_tier?: string;

  @ApiPropertyOptional({ example: 'active' })
  status?: string;

  @ApiPropertyOptional({ example: 'uuid' })
  subscription_id?: string;

  @ApiPropertyOptional({ example: 'premium' })
  tier?: string;

  @ApiPropertyOptional()
  message?: string;
}

export class CancelSubscriptionResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: true })
  cancel_at_period_end!: boolean;

  @ApiPropertyOptional({ example: '2024-02-01T00:00:00Z' })
  effective_date?: string | null;
}
