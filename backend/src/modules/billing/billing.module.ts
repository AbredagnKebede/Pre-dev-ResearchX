import {
  Module,
  MiddlewareConsumer,
  RequestMethod,
  Logger,
} from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { QueuesModule } from '../../common/queues/queues.module';
import { BILLING_PROVIDER } from './interfaces/billing-provider.interface';
import { FakeBillingProvider } from './providers/fake-billing.provider';
import { StripeBillingProvider } from './providers/stripe-billing.provider';
import { BillingService } from './services/billing.service';
import { WebhookService } from './services/webhook.service';
import { BillingSchedulerService } from './services/billing-scheduler.service';
import { UsageCounterService } from './services/usage-counter.service';
import { BillingController } from './billing.controller';
import { TierEnforcementGuard } from './guards/tier-enforcement.guard';
import { UsageLimitGuard } from './guards/usage-limit.guard';
import { RawBodyMiddleware } from './middleware/raw-body.middleware';
import { NotificationQueue } from '../../common/queues/notification.queue';
import { AdminGuard } from '../admin/guards/admin.guard';

const logger = new Logger('BillingModule');

export function createBillingProviderFromEnv() {
  const provider = process.env.BILLING_PROVIDER || 'fake';

  if (provider === 'stripe') {
    logger.log('Using StripeBillingProvider');
    return new StripeBillingProvider();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'BILLING_PROVIDER=stripe is required in production. Refusing to boot with fake billing.'
    );
  }

  logger.log(
    'Using FakeBillingProvider (set BILLING_PROVIDER=stripe for production)'
  );
  return new FakeBillingProvider();
}

@Module({
  imports: [AuthModule, QueuesModule],
  controllers: [BillingController],
  providers: [
    {
      provide: BILLING_PROVIDER,
      useFactory: createBillingProviderFromEnv,
    },
    BillingService,
    WebhookService,
    BillingSchedulerService,
    UsageCounterService,
    TierEnforcementGuard,
    UsageLimitGuard,
    AdminGuard,
    NotificationQueue,
  ],
  exports: [
    BillingService,
    UsageCounterService,
    TierEnforcementGuard,
    UsageLimitGuard,
  ],
})
export class BillingModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RawBodyMiddleware).forRoutes({
      path: 'billing/webhooks/stripe',
      method: RequestMethod.POST,
    });
  }
}
