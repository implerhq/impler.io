import * as dayjs from 'dayjs';
import { Injectable } from '@nestjs/common';
import { QueueService } from '@shared/services/queue.service';
import { QueuesEnum, UserJobImportStatusEnum } from '@impler/shared';
import { UserJobRepository } from '@impler/dal';
@Injectable()
export class UserJobTriggerService {
  constructor(
    private readonly queueService: QueueService,
    private readonly userJobRepository: UserJobRepository
  ) {}

  async execute({
    jobId,
    previousNextRun,
    nextRun,
  }: {
    jobId: string;
    previousNextRun: Date;
    nextRun: dayjs.Dayjs | undefined;
  }): Promise<boolean> {
    if (!jobId) return false;

    console.log('Triggering job', jobId);
    const updateBody: { $set: Record<string, unknown>; $unset?: Record<string, number> } = {
      $set: { status: UserJobImportStatusEnum.RUNNING, nextRun },
    };
    // Mongoose drops `undefined` from $set, so a job past its end date needs an explicit $unset to stop it.
    if (!nextRun) {
      updateBody.$set = { status: UserJobImportStatusEnum.RUNNING };
      updateBody.$unset = { nextRun: 1 };
    }

    // Matching on the previous nextRun makes this a claim: if another instance already moved it, nothing updates.
    const updatedJob = await this.userJobRepository.findOneAndUpdate(
      { _id: jobId, nextRun: previousNextRun },
      updateBody,
      { new: true, projection: { _id: 1 } }
    );
    if (!updatedJob) return false;

    await this.queueService.publishToQueue(QueuesEnum.GET_IMPORT_JOB_DATA, { _jobId: jobId });

    return true;
  }
}
