import { TemplateRepository, UserJobRepository } from '@impler/dal';
import { BadRequestException, Injectable } from '@nestjs/common';
import { APIMessages } from '@shared/constants';

@Injectable()
export class GetUserJob {
  constructor(
    private readonly userJobRepository: UserJobRepository,
    private readonly templateRepository: TemplateRepository
  ) {}

  async execute({ externalUserId, projectIds }: { externalUserId: string; projectIds: string[] }) {
    // externalUserId is the customer's own end-user id, so it repeats across tenants: keep only the caller's templates.
    const templates = await this.templateRepository.find({ _projectId: { $in: projectIds } }, '_id');
    const userJob = await this.userJobRepository.find({
      externalUserId,
      _templateId: { $in: templates.map((template) => template?._id) },
    });

    if (!userJob) {
      throw new BadRequestException(APIMessages.USER_JOB_NOT_FOUND);
    }

    return userJob;
  }
}
