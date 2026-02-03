import {
  Controller,
  Put,
  Query,
  Req,
  BadRequestException,
  UnauthorizedException,
  Logger,
  RawBodyRequest,
} from '@nestjs/common';
import { Request } from 'express';
import { S3Service } from './s3.service';

/**
 * Controller to handle mock S3 file uploads via presigned PUT URLs
 * This handles the /api/v1/files/upload route returned by mock S3 service
 * Validates presigned URL signatures and expiration before accepting uploads
 */
@Controller('files')
export class S3UploadController {
  private readonly logger = new Logger(S3UploadController.name);

  constructor(private s3Service: S3Service) {}

  @Put('upload')
  async uploadFile(
    @Query('key') key: string,
    @Query('contentType') contentType: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Req() req: RawBodyRequest<Request>,
  ): Promise<{ success: boolean; key: string }> {
    if (!key) {
      throw new BadRequestException('File key is required');
    }

    if (!expires || !signature) {
      throw new BadRequestException('Presigned URL signature and expiration are required');
    }

    const expiresAt = parseInt(expires, 10);
    if (isNaN(expiresAt)) {
      throw new BadRequestException('Invalid expiration timestamp');
    }

    // Validate presigned URL signature and expiration
    const isValid = this.s3Service.validatePresignedUrlSignature(
      key,
      'PUT',
      expiresAt,
      signature,
      contentType,
    );

    if (!isValid) {
      throw new UnauthorizedException('Invalid or expired presigned URL');
    }

    if (!contentType) {
      throw new BadRequestException('Content-Type is required');
    }

    try {
      // Get raw body buffer from request
      // For presigned URLs, clients PUT binary data directly
      let fileBuffer: Buffer;
      
      if (req.rawBody) {
        fileBuffer = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(req.rawBody);
      } else if (Buffer.isBuffer(req.body)) {
        fileBuffer = req.body;
      } else if (typeof req.body === 'string') {
        fileBuffer = Buffer.from(req.body, 'binary');
      } else if (req.body && typeof req.body === 'object') {
        const bodyData = (req.body as any).data || (req.body as any).buffer || req.body;
        if (Buffer.isBuffer(bodyData)) {
          fileBuffer = bodyData;
        } else if (typeof bodyData === 'string') {
          fileBuffer = Buffer.from(bodyData, 'base64');
        } else {
          throw new BadRequestException(
            'Invalid request body format. Expected binary file data, but received parsed object. ' +
            'Ensure Content-Type header matches the file type and body is sent as binary.'
          );
        }
      } else {
        // No body at all
        fileBuffer = Buffer.from('');
      }
      
      if (!fileBuffer || fileBuffer.length === 0) {
        throw new BadRequestException('File content is required');
      }

      // Upload file using S3Service
      await this.s3Service.uploadFile(key, fileBuffer, contentType);
      this.logger.debug(`Successfully uploaded file: ${key} (${fileBuffer.length} bytes)`);

      return { success: true, key };
    } catch (error) {
      this.logger.error(`Failed to upload file ${key}: ${error instanceof Error ? error.message : String(error)}`);
      throw new BadRequestException(`Failed to upload file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
