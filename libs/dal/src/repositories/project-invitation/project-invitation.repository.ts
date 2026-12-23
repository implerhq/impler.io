import { Types } from 'mongoose';
import { ProjectEntity } from '../project';
import { BaseRepository } from '../base-repository';
import { ProjectInvitation } from './project-invitation.schema';
import { ProjectInvitationEntity } from './project-invitation.entity';

export class ProjectInvitationRepository extends BaseRepository<ProjectInvitationEntity> {
  constructor() {
    super(ProjectInvitation, ProjectInvitationEntity);
  }
  async getInvitationData(invitationId: string) {
    const invitation = await ProjectInvitation.findOne({ _id: new Types.ObjectId(invitationId) }).populate(
      '_projectId',
      'name'
    );
    if (!invitation) return null;

    return {
      email: invitation.invitationToEmail,
      invitedBy: invitation.invitedBy,
      projectName: (invitation._projectId as unknown as ProjectEntity).name,
    };
  }

  // Project invitations sent by invitedBy or sent to any of emails, in one read (find() would wrap a top-level $or in $eq)
  async getSentOrToEmails({
    projectId,
    invitedBy,
    emails,
  }: {
    projectId: string;
    invitedBy: string;
    emails: string[];
  }): Promise<Pick<ProjectInvitationEntity, '_id' | 'invitedBy' | 'invitationToEmail'>[]> {
    return ProjectInvitation.find(
      { _projectId: projectId, $or: [{ invitedBy: { $eq: invitedBy } }, { invitationToEmail: { $in: emails } }] },
      'invitedBy invitationToEmail'
    ).lean();
  }
}
