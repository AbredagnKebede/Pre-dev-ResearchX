import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { CommentService } from '../services/comment.service';
import { CreateCommentDto } from '../dto/comments/create-comment.dto';
import { UpdateCommentDto } from '../dto/comments/update-comment.dto';
import { CommentResponseDto } from '../dto/comments/comment-response.dto';
import { PaginatedCommentsResponseDto } from '../dto/comments/paginated-comments-response.dto';
import { CommentQueryDto } from '../dto/comments/comment-query.dto';

@ApiTags('Comments')
@Controller('research')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CommentsController {
  constructor(private readonly commentService: CommentService) {}

  @Post(':id/comments')
  @ApiOperation({ summary: 'Create a new comment' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({
    status: 201,
    description: 'Comment created',
    type: CommentResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({
    status: 404,
    description: 'Research project or parent comment not found',
  })
  async createComment(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Body() createCommentDto: CreateCommentDto,
    @CurrentUser('sub') userId: string
  ): Promise<CommentResponseDto> {
    return this.commentService.createComment(
      researchProjectId,
      userId,
      createCommentDto.content,
      createCommentDto.section_name || null,
      createCommentDto.parent_comment_id || null
    );
  }

  @Get(':id/comments')
  @ApiOperation({ summary: 'Get comments with threading' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiQuery({ name: 'section_name', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiResponse({
    status: 200,
    description: 'List of comments',
    type: PaginatedCommentsResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Research project not found' })
  async getComments(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Query() query: CommentQueryDto,
    @CurrentUser('sub') userId?: string
  ): Promise<PaginatedCommentsResponseDto> {
    return this.commentService.getComments(
      researchProjectId,
      userId!,
      query.section_name || null,
      query.page,
      query.limit
    );
  }

  @Put(':id/comments/:commentId')
  @ApiOperation({ summary: 'Update a comment' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'commentId', description: 'Comment ID' })
  @ApiResponse({
    status: 200,
    description: 'Comment updated',
    type: CommentResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Comment not found' })
  async updateComment(
    @Param('id', ParseUUIDPipe) _researchProjectId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() updateCommentDto: UpdateCommentDto,
    @CurrentUser('sub') userId: string
  ): Promise<CommentResponseDto> {
    return this.commentService.updateComment(
      commentId,
      userId,
      updateCommentDto.content,
      updateCommentDto.is_resolved
    );
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({ summary: 'Delete a comment (soft delete)' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'commentId', description: 'Comment ID' })
  @ApiResponse({ status: 200, description: 'Comment deleted' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Comment not found' })
  async deleteComment(
    @Param('id', ParseUUIDPipe) _researchProjectId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @CurrentUser('sub') userId: string
  ) {
    return this.commentService.deleteComment(commentId, userId);
  }
}
