import { Injectable } from '@nestjs/common';
import { UserJobImportStatusEnum } from '@impler/shared';
import { CommonRepository, UserJobEntity, UserJobRepository } from '@impler/dal';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

@Injectable()
export class UserJobPause {
  constructor(
    private readonly userJobRepository: UserJobRepository,
    private readonly commonRepository: CommonRepository
  ) {}

  async execute(_jobId: string): Promise<UserJobEntity> {
    // An invalid id stays a not-found, as findById returned null for it
    let updatedUserJob: UserJobEntity = null;
    if (this.commonRepository.validMongoId(_jobId)) {
      updatedUserJob = await this.userJobRepository.findOneAndUpdate(
        { _id: _jobId },
        { $set: { status: UserJobImportStatusEnum.PAUSED } },
        { returnDocument: 'after' }
      );
    }
    if (!updatedUserJob) {
      throw new DocumentNotFoundException('Userjob', _jobId);
    }

    return updatedUserJob;
  }
}
