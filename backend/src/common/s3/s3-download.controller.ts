import { Controller, Get, Query, Res, NotFoundException, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Response } from 'express';
import { S3Service } from './s3.service';
import * as path from 'path';

/**
 * Controller to serve mock S3 files for development
 * This handles the /api/v1/files/download route returned by mock S3 service
 * Validates presigned URL signatures and expiration
 */
@Controller('files')
export class S3DownloadController {
  constructor(private s3Service: S3Service) {}

  @Get('download')
  async downloadFile(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Res() res: Response,
  ) {
    if (!key) {
      throw new BadRequestException('File key is required');
    }

    // Validate presigned URL signature and expiration
    if (expires && signature) {
      const expiresAt = parseInt(expires, 10);
      if (isNaN(expiresAt)) {
        throw new BadRequestException('Invalid expiration timestamp');
      }

      const isValid = this.s3Service.validatePresignedUrlSignature(key, 'GET', expiresAt, signature);
      if (!isValid) {
        throw new UnauthorizedException('Invalid or expired presigned URL');
      }
    }

    try {
      const fileBuffer = await this.s3Service.getFile(key);
      const fileName = path.basename(key);
      const contentType = this.getContentType(fileName);

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(fileBuffer);
    } catch (error) {
      throw new NotFoundException('File not found');
    }
  }

  /**
   * Determine content type from file extension
   */
  private getContentType(fileName: string): string {
    const ext = path.extname(fileName).toLowerCase();
    const contentTypes: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xls': 'application/vnd.ms-excel',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.ppt': 'application/vnd.ms-powerpoint',
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      '.txt': 'text/plain',
      '.md': 'text/markdown',
      '.html': 'text/html',
      '.json': 'application/json',
      '.xml': 'application/xml',
      '.csv': 'text/csv',
    };
    return contentTypes[ext] || 'application/octet-stream';
  }
}

