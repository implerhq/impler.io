import { randomBytes } from 'crypto';
import { Injectable, BadRequestException } from '@nestjs/common';
import { EmailService, PaymentAPIService } from '@impler/services';
import { BILLABLEMETRIC_CODE_ENUM, EMAIL_SUBJECT } from '@impler/shared';
import { ProjectInvitationEntity, ProjectInvitationRepository, EnvironmentRepository } from '@impler/dal';

import { InviteCommand } from './invite.command';
import { CONSTANTS } from '@shared/constants';

@Injectable()
export class Invite {
  constructor(
    private emailService: EmailService,
    private projectInvitationRepository: ProjectInvitationRepository,
    private environmentRepository: EnvironmentRepository,
    private paymentAPIService: PaymentAPIService
  ) {}

  async exec(command: InviteCommand) {
    try {
      // One read serves both checks: invitations this user sent, and invitations to the emails being invited
      const projectInvitations = await this.projectInvitationRepository.getSentOrToEmails({
        projectId: command.projectId,
        invitedBy: command.invitatedBy,
        emails: command.invitationEmailsTo,
      });
      const existingInvitationsCount = projectInvitations.filter(
        (invitation) => invitation?.invitedBy === command.invitatedBy
      ).length;

      const totalInvitationsCount = existingInvitationsCount + command.invitationEmailsTo.length;
      if (totalInvitationsCount > CONSTANTS.MAX_PENDING_INVITATIONS) {
        throw new BadRequestException(
          'You cannot invite more than 4 emails at a time, including already sent invitations.'
        );
      }

      const teamMembers = await this.environmentRepository.getProjectTeamMembers(command.projectId, 'email');

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      const memberEmails = new Set(teamMembers.map((teamMember) => teamMember?._userId?.email));
      const alreadyInvitedEmails = new Set(projectInvitations.map((invitation) => invitation?.invitationToEmail));

      // Validate all emails upfront before any writes
      for (const invitationEmailTo of command.invitationEmailsTo) {
        if (memberEmails.has(invitationEmailTo)) {
          throw new BadRequestException(`The email ${invitationEmailTo} is already a member of the project.`);
        }
        if (alreadyInvitedEmails.has(invitationEmailTo)) {
          throw new BadRequestException(`The email ${invitationEmailTo} has already been invited.`);
        }
      }

      // Create all invitations in one write (insertMany adds each _id), then send emails + payment events in parallel
      const invitedOn = new Date().toDateString();
      const newInvitations = command.invitationEmailsTo.map((invitationEmailTo) => ({
        invitationToEmail: invitationEmailTo,
        invitedOn,
        role: command.role,
        invitedBy: command.invitatedBy,
        _projectId: command.projectId,
        token: randomBytes(16).toString('hex'),
      }));
      const invitations = await this.projectInvitationRepository.createMany(
        newInvitations as ProjectInvitationEntity[]
      );

      await Promise.allSettled(
        invitations.map(async (invitation) => {
          const emailContents = this.emailService.getEmailContent({
            type: 'TEAM_INVITATION_EMAIL',
            data: {
              invitedBy: command.invitatedBy,
              projectName: command.projectName,
              invitationUrl: `${process.env.WEB_BASE_URL}/auth/invitation/${invitation._id}`,
            },
          });
          const sentEmail = await this.emailService.sendEmail({
            to: invitation.invitationToEmail,
            subject: `${EMAIL_SUBJECT.PROJECT_INVITATION} ${command.projectName}`,
            html: emailContents,
            from: process.env.EMAIL_FROM,
            senderName: process.env.EMAIL_FROM_NAME,
          });

          if (sentEmail) {
            await this.paymentAPIService.createEvent(
              { units: 1, billableMetricCode: BILLABLEMETRIC_CODE_ENUM.TEAM_MEMBERS },
              command.invitatedBy
            );
          }
        })
      );
    } catch (error) {
      throw new BadRequestException(error);
    }
  }
}
