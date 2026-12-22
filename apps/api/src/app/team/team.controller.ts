import { Response } from 'express';
import { ApiOperation } from '@nestjs/swagger';
import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res } from '@nestjs/common';

import { IJwtPayload } from '@impler/shared';
import {
  Invite,
  SentInvitations,
  GetInvitation,
  AcceptInvitation,
  ListTeamMembers,
  UpdateTeamMember,
  RemoveTeamMember,
  RevokeInvitation,
  DeclineInvitation,
  TeamMemberMeta,
} from './usecase';
import { AdminAccess, ProjectAccess } from '@shared/framework/project-access.decorator';
import { CONSTANTS, COOKIE_CONFIG } from '@shared/constants';
import { UserSession } from '@shared/framework/user.decorator';
import { InvitationDto } from './dto/invtation.dto';
import { UpdateTeamMemberDto } from './dto/update-team-member.dto';

@Controller('team')
export class TeamController {
  constructor(
    private invite: Invite,
    private sentInvitations: SentInvitations,
    private getInvitation: GetInvitation,
    private acceptInvitation: AcceptInvitation,
    private listTeamMembers: ListTeamMembers,
    private updateTeamMember: UpdateTeamMember,
    private removeTeamMember: RemoveTeamMember,
    private revokeInvitation: RevokeInvitation,
    private declineInvitation: DeclineInvitation,
    private teamMemberMeta: TeamMemberMeta
  ) {}

  @Get('/members')
  @ApiOperation({
    summary:
      'List out the members who have accepted the project invitation and now a part of a team and working on the same project',
  })
  async listTeamMembersRoute(@UserSession() user: IJwtPayload) {
    return await this.listTeamMembers.exec(user._projectId);
  }

  @Get('/invitations')
  @ApiOperation({
    summary: 'Fetch Team members details who have got the invitation',
  })
  @ProjectAccess()
  async sentProjectInvitationRoute(@UserSession() user: IJwtPayload) {
    return this.sentInvitations.exec({
      email: user.email,
      projectId: user._projectId,
    });
  }

  @Post()
  @ApiOperation({
    summary: 'Invite Other Team Members to the Project',
  })
  @AdminAccess()
  async projectInvitationRoute(@UserSession() user: IJwtPayload, @Body() invitationDto: InvitationDto) {
    return await this.invite.exec({
      invitatedBy: user.email,
      projectName: invitationDto.projectName,
      invitationEmailsTo: invitationDto.invitationEmailsTo,
      role: invitationDto.role,
      userName: user.firstName,
      projectId: invitationDto.projectId,
    });
  }

  @Put('/:memberId')
  @ApiOperation({
    summary: 'Change the role of a particular team member',
  })
  @AdminAccess()
  async updateTeamMemberRoleRoute(
    @UserSession() user: IJwtPayload,
    @Param('memberId') memberId: string,
    @Body() updateTeamMemberData: UpdateTeamMemberDto
  ) {
    return this.updateTeamMember.exec(memberId, updateTeamMemberData, user._projectId);
  }

  @Delete('/:memberId')
  @ApiOperation({
    summary: 'Remove a team member from the project',
  })
  @AdminAccess()
  async removeTeamMemberRoute(@UserSession() user: IJwtPayload, @Param('memberId') memberId: string) {
    return await this.removeTeamMember.exec(memberId, user._projectId);
  }

  // invitation routes
  @Get('/:invitationId')
  @ApiOperation({
    summary: 'Fetch an already sent invitation when the user tries to accept the invitation',
  })
  async getProjectInvitationRoute(@Param('invitationId') invitationId: string) {
    return this.getInvitation.exec(invitationId);
  }

  @Post('/:invitationId/accept')
  @ApiOperation({
    summary: 'Accept a sent Invitation',
  })
  async acceptInvitationRoute(
    @UserSession() user: IJwtPayload,
    @Query('invitationId') invitationId: string,
    @Res({ passthrough: true }) response: Response
  ) {
    const { accessToken, screen } = await this.acceptInvitation.exec({ invitationId, user });
    response.cookie(CONSTANTS.AUTH_COOKIE_NAME, accessToken, {
      ...COOKIE_CONFIG,
      domain: process.env.COOKIE_DOMAIN,
    });

    return { screen };
  }

  @Delete('/:invitationId/decline')
  @ApiOperation({
    summary: 'Decline an Invitation',
  })
  async declineInvitationRoute(@Param('invitationId') invitationId: string, @UserSession() user: IJwtPayload) {
    return this.declineInvitation.exec({
      invitationId,
      user,
    });
  }

  @Get(':projectId/members')
  @ApiOperation({
    summary: 'Fetch Meta Related to TeamMembers in Current Plan',
  })
  @ProjectAccess()
  async teamMembersMetaRoute(@Param('projectId') projectId: string) {
    return this.teamMemberMeta.exec(projectId);
  }

  @Delete('/:invitationId/revoke')
  @ApiOperation({
    summary: 'Revoke sent invitation',
  })
  @AdminAccess()
  async cancelInvitationRoute(@Param('invitationId') invitationId: string) {
    return await this.revokeInvitation.exec(invitationId);
  }
}
