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
import { TeamInviteService } from '../services/team-invite.service';
import { TeamMemberService } from '../services/team-member.service';
import { CreateInviteDto } from '../dto/team-management/create-invite.dto';
import { AcceptInviteDto } from '../dto/team-management/accept-invite.dto';
import { UpdateMemberRoleDto } from '../dto/team-management/update-member-role.dto';
import { InviteResponseDto } from '../dto/team-management/invite-response.dto';
import { InviteListQueryDto } from '../dto/team-management/invite-list-query.dto';
import { PaginatedInvitesResponseDto } from '../dto/team-management/paginated-invites-response.dto';
import { PaginatedMembersResponseDto } from '../dto/team-management/paginated-members-response.dto';
import { PaginationQueryDto } from '../dto/pagination-query.dto';

@ApiTags('Team Management')
@Controller('research')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class TeamManagementController {
  constructor(
    private readonly teamInviteService: TeamInviteService,
    private readonly teamMemberService: TeamMemberService
  ) {}

  @Post(':id/invite')
  @ApiOperation({
    summary: 'Invite a user to collaborate on a research project',
  })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({
    status: 201,
    description: 'Invite created',
    type: InviteResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Research project not found' })
  @ApiResponse({
    status: 409,
    description: 'User already member or invite exists',
  })
  async createInvite(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Body() createInviteDto: CreateInviteDto,
    @CurrentUser('sub') userId: string
  ): Promise<InviteResponseDto> {
    return this.teamInviteService.createInvite(
      researchProjectId,
      createInviteDto.email,
      createInviteDto.role,
      userId
    );
  }

  @Post('invites/accept')
  @ApiOperation({ summary: 'Accept a team invite' })
  @ApiResponse({ status: 200, description: 'Invite accepted' })
  @ApiResponse({ status: 400, description: 'Invalid token or invite' })
  @ApiResponse({ status: 404, description: 'Invite not found' })
  @ApiResponse({ status: 409, description: 'User already team member' })
  async acceptInvite(
    @Body() acceptInviteDto: AcceptInviteDto,
    @CurrentUser('sub') userId: string
  ) {
    return this.teamInviteService.acceptInvite(
      acceptInviteDto.token,
      acceptInviteDto.invite_id,
      userId
    );
  }

  @Get(':id/invites')
  @ApiOperation({ summary: 'List project invites (owner only)' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['pending', 'accepted', 'revoked', 'expired'],
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated invite list',
    type: PaginatedInvitesResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async listInvites(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Query() query: InviteListQueryDto,
    @CurrentUser('sub') userId: string
  ): Promise<PaginatedInvitesResponseDto> {
    return this.teamInviteService.listInvites(
      researchProjectId,
      userId,
      query.page,
      query.limit,
      query.status
    );
  }

  @Post(':id/invites/:inviteId/revoke')
  @ApiOperation({ summary: 'Revoke a pending invite (owner only)' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'inviteId', description: 'Invite ID' })
  @ApiResponse({ status: 200, description: 'Invite revoked' })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Invite not found' })
  async revokeInvite(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
    @CurrentUser('sub') userId: string
  ) {
    return this.teamInviteService.revokeInvite(
      inviteId,
      researchProjectId,
      userId
    );
  }

  @Post(':id/invites/:inviteId/resend')
  @ApiOperation({ summary: 'Resend a pending invite (owner only)' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'inviteId', description: 'Invite ID' })
  @ApiResponse({ status: 200, description: 'Invite resent' })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Invite not found' })
  async resendInvite(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
    @CurrentUser('sub') userId: string
  ) {
    return this.teamInviteService.resendInvite(
      inviteId,
      researchProjectId,
      userId
    );
  }

  @Get(':id/members')
  @ApiOperation({ summary: 'Get list of team members' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiResponse({
    status: 200,
    description: 'List of team members',
    type: PaginatedMembersResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Research project not found' })
  async getMembers(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser('sub') userId?: string
  ): Promise<PaginatedMembersResponseDto> {
    return this.teamMemberService.getMembers(
      researchProjectId,
      userId!,
      query.page,
      query.limit
    );
  }

  @Put(':id/members/:userId/role')
  @ApiOperation({ summary: 'Update team member role (owner only)' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({ status: 200, description: 'Role updated' })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async updateMemberRole(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @Body() updateRoleDto: UpdateMemberRoleDto,
    @CurrentUser('sub') userId: string
  ) {
    return this.teamMemberService.updateMemberRole(
      researchProjectId,
      targetUserId,
      updateRoleDto.role,
      userId
    );
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: 'Remove team member (owner only)' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({ status: 200, description: 'Member removed' })
  @ApiResponse({ status: 400, description: 'Invalid request' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async removeMember(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @CurrentUser('sub') userId: string
  ) {
    return this.teamMemberService.removeMember(
      researchProjectId,
      targetUserId,
      userId
    );
  }
}
