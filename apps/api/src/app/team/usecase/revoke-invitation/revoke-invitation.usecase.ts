import { Injectable } from '@nestjs/common';
import { ProjectInvitationRepository } from '@impler/dal';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

@Injectable()
export class RevokeInvitation {
  constructor(private projectInvitationRepository: ProjectInvitationRepository) {}

  async exec(invitationId: string) {
    // Read and delete in one atomic call; the deleted invitation is returned as before
    const invitation = await this.projectInvitationRepository.delete({ _id: invitationId });

    if (!invitation) {
      throw new DocumentNotFoundException('ProjectInvitations', invitationId);
    }

    return invitation;
  }
}
