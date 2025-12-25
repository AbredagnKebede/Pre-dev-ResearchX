import { Controller, Get, Query, Res, NotFoundException } from '@nestjs/common';
import { Response } from 'express';
import { S3Service } from './s3.service';
import * as path from 'path';

/**
 * Controller to serve mock S3 files for development
 * This handles the /api/v1/files/download route returned by mock S3 service
 */
@Controller('files')
export class S3DownloadController {
  constructor(private s3Service: S3Service) {}

  @Get('download')
  async downloadFile(@Query('key') key: string, @Res() res: Response) {
    if (!key) {
      throw new NotFoundException('File key is required');
    }

    try {
      const fileBuffer = await this.s3Service.getFile(key);
      const fileName = path.basename(key);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(fileBuffer);
    } catch (error) {
      throw new NotFoundException('File not found');
    }
  }
}

