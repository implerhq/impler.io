import { Injectable, BadRequestException } from '@nestjs/common';

import { UserJobImportStatusEnum } from '@impler/shared';
import { CommonRepository, UserJobEntity, UserJobRepository } from '@impler/dal';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

@Injectable()
export class UserJobResume {
  constructor(
    private readonly userJobRepository: UserJobRepository,
    private readonly commonRepository: CommonRepository
  ) {}

  async execute(_jobId: string): Promise<UserJobEntity> {
    // An invalid id stays a not-found, as findById returned null for it
    if (!this.commonRepository.validMongoId(_jobId)) {
      throw new DocumentNotFoundException(`Userjob`, _jobId);
    }

    // Only a paused job is resumed; the status is checked and changed in one write
    const updatedUserJob = await this.userJobRepository.findOneAndUpdate(
      { _id: _jobId, status: UserJobImportStatusEnum.PAUSED },
      { $set: { status: UserJobImportStatusEnum.RUNNING } },
      { returnDocument: 'after' }
    );
    if (updatedUserJob) return updatedUserJob;

    // Read again only on failure, to tell a missing job (404) from one that is not paused (400)
    const userJob = await this.userJobRepository.findById(_jobId, 'status');
    if (!userJob) {
      throw new DocumentNotFoundException(`Userjob`, _jobId);
    }

    throw new BadRequestException(`Userjob with id ${_jobId} is not paused. Current status: ${userJob.status}`);
  }
}
