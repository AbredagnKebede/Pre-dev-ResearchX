import { Module } from '@nestjs/common';
import { S3Service } from './s3.service';
import { S3DownloadController } from './s3-download.controller';

@Module({
  controllers: [S3DownloadController],
  providers: [S3Service],
  exports: [S3Service],
})
export class S3Module {}

