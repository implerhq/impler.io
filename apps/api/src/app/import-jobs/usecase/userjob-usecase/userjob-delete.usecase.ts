import { Injectable } from '@nestjs/common';
import { UserJobEntity, UserJobRepository } from '@impler/dal';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

@Injectable()
export class UserJobDelete {
  constructor(private readonly userJobRepository: UserJobRepository) {}

  async execute({ externalUserId, _jobId }: { externalUserId: string; _jobId: string }): Promise<UserJobEntity> {
    // Deletes and returns the job in one call; null means no job with this id for this external user
    const deletedUserJob = await this.userJobRepository.delete({ _id: _jobId, externalUserId });

    if (!deletedUserJob) {
      throw new DocumentNotFoundException(
        'Userjob',
        _jobId,
        `Userjob with JobId ${_jobId} and externalUserId ${externalUserId} not found`
      );
    }

    return deletedUserJob;
  }
}
