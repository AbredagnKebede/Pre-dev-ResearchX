import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { S3Module } from '../../common/s3/s3.module';
import { ResearchAccessModule } from '../research-access/research-access.module';
import { FilesCleanupService } from './files-cleanup.service';

@Module({
  imports: [PrismaModule, AuthModule, S3Module, ResearchAccessModule],
  controllers: [FilesController],
  providers: [FilesService, FilesCleanupService],
  exports: [FilesService, FilesCleanupService],
})
export class FilesModule {}
