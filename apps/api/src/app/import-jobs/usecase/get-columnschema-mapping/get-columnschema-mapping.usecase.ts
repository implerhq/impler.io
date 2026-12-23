import { BadRequestException, Injectable } from '@nestjs/common';
import { ColumnRepository, UserJobRepository, JobMappingEntity } from '@impler/dal';
import { UserJobImportStatusEnum } from '@impler/shared';
import { APIMessages } from '@shared/constants';

@Injectable()
export class GetColumnSchemaMapping {
  constructor(
    private readonly userJobRepository: UserJobRepository,
    private readonly columnRepository: ColumnRepository
  ) {}

  async execute(_jobId: string): Promise<JobMappingEntity[]> {
    // Sets the status and returns the template id in one call; null means the job does not exist
    const userJob = await this.userJobRepository.findOneAndUpdate(
      { _id: _jobId },
      { $set: { status: UserJobImportStatusEnum.MAPPING } },
      { projection: '_templateId' }
    );

    if (!userJob) {
      throw new BadRequestException(APIMessages.USER_JOB_NOT_FOUND);
    }

    const columns = await this.columnRepository.find({ _templateId: userJob._templateId }, 'key name isRequired');
    const jobsMapping = columns.map((column) => ({
      key: column.key,
      name: column.name,
      isRequired: column.isRequired,
      path: undefined,
      _jobId,
    }));

    return jobsMapping;
  }
}
