import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ResearchProjectAccessService } from './research-project-access.service';

@Module({
  imports: [PrismaModule],
  providers: [ResearchProjectAccessService],
  exports: [ResearchProjectAccessService],
})
export class ResearchAccessModule {}
