import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  UseGuards,
  ParseIntPipe,
  DefaultValuePipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './guards/admin.guard';
import {
  DeadLetterService,
  type DeadLetterDetail,
  type ReplayResult,
} from './dead-letter.service';

@ApiTags('Admin — Dead Letter')
@Controller('admin/dead-letter')
@UseGuards(JwtAuthGuard, AdminGuard)
@ApiBearerAuth()
export class DeadLetterController {
  constructor(private readonly deadLetterService: DeadLetterService) {}

  @Get()
  @ApiOperation({ summary: 'List dead-letter entries (newest first)' })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({
    status: 200,
    description: 'Paginated list of dead-letter entries',
  })
  async list(
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number
  ) {
    return this.deadLetterService.list(offset, Math.min(limit, 100));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Inspect a single dead-letter entry with full payload and error',
  })
  @ApiResponse({ status: 200, description: 'Dead-letter entry detail' })
  @ApiResponse({ status: 404, description: 'Entry not found' })
  async inspect(@Param('id') id: string): Promise<DeadLetterDetail> {
    return this.deadLetterService.inspect(id);
  }

  @Post(':id/replay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Replay a dead-letter entry to its source queue' })
  @ApiResponse({ status: 200, description: 'Job re-enqueued' })
  @ApiResponse({ status: 404, description: 'Entry not found' })
  async replay(@Param('id') id: string): Promise<ReplayResult> {
    return this.deadLetterService.replay(id);
  }
}
