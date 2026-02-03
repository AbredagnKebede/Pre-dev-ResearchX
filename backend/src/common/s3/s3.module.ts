import { Module } from '@nestjs/common';
import { S3Service } from './s3.service';
import { S3DownloadController } from './s3-download.controller';
import { S3UploadController } from './s3-upload.controller';

@Module({
  controllers: [S3DownloadController, S3UploadController],
  providers: [S3Service],
  exports: [S3Service],
})
export class S3Module {}

