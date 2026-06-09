import {
  Controller,
  Post,
  Put,
  Get,
  Body,
  Query,
  Req,
  HttpCode,
  HttpStatus,
  UseGuards,
  BadRequestException,
  ForbiddenException,
  ParseIntPipe,
  DefaultValuePipe,
  Headers,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from '../admin/guards/admin.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { User } from '@prisma/client';
import { BillingService } from './services/billing.service';
import { WebhookService } from './services/webhook.service';
import { SubscribeDto } from './dto/subscribe.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';
import { SimulateWebhookDto } from './dto/simulate-webhook.dto';
import {
  CancelSubscriptionResponseDto,
  InvoicesListResponseDto,
  SubscribeResponseDto,
  SubscriptionResponseDto,
  UpdateSubscriptionResponseDto,
} from './dto/billing-response.dto';

type RawBodyRequest = Request & { rawBody?: Buffer };

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly webhookService: WebhookService
  ) {}

  @Post('subscribe')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new subscription' })
  @ApiResponse({
    status: 201,
    description: 'Subscription created',
    type: SubscribeResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid tier' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 409, description: 'Already subscribed' })
  async subscribe(@CurrentUser() user: User, @Body() dto: SubscribeDto) {
    return this.billingService.subscribe(user.id, dto.tier);
  }

  @Put('update')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update subscription tier' })
  @ApiResponse({
    status: 200,
    description: 'Subscription updated',
    type: UpdateSubscriptionResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid tier or same tier' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'No active subscription' })
  async updateSubscription(
    @CurrentUser() user: User,
    @Body() dto: UpdateSubscriptionDto
  ) {
    return this.billingService.updateSubscription(user.id, dto.tier);
  }

  @Post('cancel')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel subscription at period end' })
  @ApiResponse({
    status: 200,
    description: 'Cancellation scheduled',
    type: CancelSubscriptionResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'No active subscription' })
  async cancelSubscription(@CurrentUser() user: User) {
    return this.billingService.cancelSubscription(user.id);
  }

  @Get('subscription')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current subscription details' })
  @ApiResponse({
    status: 200,
    description: 'Subscription details',
    type: SubscriptionResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getSubscription(@CurrentUser() user: User) {
    return this.billingService.getSubscription(user.id);
  }

  @Get('invoices')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get invoice history' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({
    status: 200,
    description: 'Invoice list',
    type: InvoicesListResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getInvoices(
    @CurrentUser() user: User,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number
  ) {
    const data = await this.billingService.getInvoices(user.id, limit);
    return { data, total: data.length };
  }

  // ---- Webhook endpoints (no JWT auth) ----

  @Post('webhooks/stripe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Stripe webhook handler' })
  @ApiResponse({ status: 200, description: 'Webhook processed' })
  @ApiResponse({ status: 400, description: 'Invalid signature' })
  async stripeWebhook(
    @Req() req: Request,
    @Headers('stripe-signature') signature: string
  ) {
    // rawBody is preserved by NestJS (rawBody: true in main.ts bootstrap)
    const rawBody = (req as RawBodyRequest).rawBody;

    if (!rawBody) {
      throw new BadRequestException(
        'Raw body not available. Ensure rawBody: true is set in NestFactory.create options.'
      );
    }

    await this.webhookService.handleWebhook(rawBody, signature || '');
    return { received: true };
  }

  // Replaying a webhook re-drives subscription state transitions, so it is a
  // platform-operator action gated by AdminGuard (ADMIN_USER_IDS allowlist) —
  // NOT @Roles('enterprise'), which would expose it to any paying enterprise
  // customer (RolesGuard is subscription-tier-based, not staff-based).
  @Post('webhooks/stripe/replay')
  @UseGuards(JwtAuthGuard, AdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Replay a failed Stripe webhook event (admin only)',
  })
  async replayStripeWebhook(
    @CurrentUser() user: User,
    @Body('stripe_event_id') stripeEventId: string
  ) {
    await this.webhookService.replayEvent(stripeEventId, user.id);
    return { replayed: true };
  }

  @Post('webhooks/simulate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Simulate a webhook event (development only)',
  })
  @ApiResponse({ status: 200, description: 'Simulated event processed' })
  @ApiResponse({ status: 403, description: 'Not available in production' })
  async simulateWebhook(@Body() dto: SimulateWebhookDto) {
    if (
      process.env.NODE_ENV === 'production' ||
      (process.env.BILLING_PROVIDER || 'fake') === 'stripe'
    ) {
      throw new ForbiddenException(
        'Webhook simulation is only available in non-production fake billing mode'
      );
    }

    await this.webhookService.handleSimulatedWebhook(dto.type, dto.data);
    return { received: true, simulated: true };
  }
}
