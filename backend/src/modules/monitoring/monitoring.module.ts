import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { QueuesModule } from '../../common/queues/queues.module';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { BillingModule } from '../billing/billing.module';
import { MonitoringService } from './services/monitoring.service';
import { MonitoringController } from './controllers/monitoring.controller';

@Module({
  imports: [PrismaModule, QueuesModule, CollaborationModule, BillingModule],
  providers: [MonitoringService],
  controllers: [MonitoringController],
  exports: [MonitoringService],
})
export class MonitoringModule {}
