import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  DefaultValuePipe,
  ParseBoolPipe,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { FilesService } from './files.service';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { PresignUploadResponseDto } from './dto/presign-upload-response.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { AttachmentMetadataResponseDto } from './dto/attachment-metadata-response.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Files')
@Controller('files')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('presign-upload')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generate presigned URL for file upload' })
  @ApiResponse({
    status: 201,
    description: 'Presigned upload URL generated successfully',
    type: PresignUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid request - invalid content type, file too large, or validation error',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - missing or invalid JWT token',
  })
  @ApiResponse({
    status: 403,
    description:
      'Forbidden - user does not have access to the research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Research project not found',
  })
  async presignUpload(
    @CurrentUser('sub') userId: string,
    @Body() dto: PresignUploadRequestDto
  ): Promise<PresignUploadResponseDto> {
    return this.filesService.presignUpload(userId, dto);
  }

  @Post('complete-upload')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete file upload and finalize attachment metadata',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload completed successfully',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid request - missing attachment_id or validation error',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - missing or invalid JWT token',
  })
  @ApiResponse({
    status: 403,
    description:
      'Forbidden - user does not have access to the research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Attachment not found',
  })
  @ApiResponse({
    status: 409,
    description:
      'Conflict - attachment is in a terminal state incompatible with completion',
  })
  async completeUpload(
    @CurrentUser('sub') userId: string,
    @Body() dto: CompleteUploadRequestDto
  ): Promise<CompleteUploadResponseDto> {
    return this.filesService.completeUpload(userId, dto);
  }

  @Get(':attachmentId')
  @ApiOperation({
    summary: 'Get attachment metadata and optionally a presigned download URL',
  })
  @ApiQuery({
    name: 'include_download_url',
    required: false,
    type: Boolean,
    description:
      'Whether to include presigned download URL (only if status is completed)',
    example: false,
  })
  @ApiResponse({
    status: 200,
    description: 'Attachment metadata retrieved successfully',
    type: AttachmentMetadataResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - missing or invalid JWT token',
  })
  @ApiResponse({
    status: 403,
    description:
      'Forbidden - user does not have access to the research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Attachment not found',
  })
  async getAttachment(
    @CurrentUser('sub') userId: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Query('include_download_url', new DefaultValuePipe(false), ParseBoolPipe)
    includeDownloadUrl: boolean
  ): Promise<AttachmentMetadataResponseDto> {
    return this.filesService.getAttachment(
      userId,
      attachmentId,
      includeDownloadUrl
    );
  }
}
