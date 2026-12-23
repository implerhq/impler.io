import { Injectable } from '@nestjs/common';
import { ProjectInvitationRepository } from '@impler/dal';

@Injectable()
export class SentInvitations {
  constructor(private projectInvitationRepository: ProjectInvitationRepository) {}

  async exec({ email, projectId }: { email: string; projectId: string }) {
    // Newest first; invitations sent together share createdAt, so _id keeps their order stable
    const invitations = await this.projectInvitationRepository.find({ invitedBy: email, _projectId: projectId }, '', {
      sort: { createdAt: -1, _id: -1 },
    });

    const sentInvitations = invitations.map((sentInvitation) => {
      const invitationLink = `${process.env.WEB_BASE_URL}/auth/invitation/${sentInvitation._id}`;

      return {
        ...sentInvitation,
        invitationLink,
      };
    });

    return sentInvitations;
  }
}
