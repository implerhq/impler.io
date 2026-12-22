import { UserJobEntity, UserJobRepository, WebhookDestinationRepository } from '@impler/dal';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { UserJobImportStatusEnum } from '@impler/shared';
import * as dayjs from 'dayjs';
const parser = require('cron-parser');
import parseCronExpression from '@impler/shared/src/utils/cronstrue';
import { UserJobTriggerService } from 'app/import-jobs/usecase/userjob-usecase/userjob-trigger.usecase';

@Injectable()
export class AutoImportJobsSchedular {
  constructor(
    private readonly userJobRepository: UserJobRepository,
    private readonly webhookDestinationRepository: WebhookDestinationRepository,
    private readonly userJobTriggerService: UserJobTriggerService
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handleCronSchedular() {
    const startTime = new Date();
    const memUsageStart = process.memoryUsage();
    const cpuUsageStart = process.cpuUsage();

    console.log('========================================');
    console.log(`[AUTO-IMPORT-JOBS-SCHEDULER] Cron Started at ${startTime.toISOString()}`);
    console.log(
      `[AUTO-IMPORT-JOBS-SCHEDULER] Memory Usage (Start): RSS=${(memUsageStart.rss / 1024 / 1024).toFixed(
        2
      )}MB, Heap=${(memUsageStart.heapUsed / 1024 / 1024).toFixed(2)}MB`
    );
    console.log('========================================');

    try {
      await this.fetchAndExecuteScheduledJobs();

      const endTime = new Date();
      const duration = endTime.getTime() - startTime.getTime();
      const memUsageEnd = process.memoryUsage();
      const cpuUsageEnd = process.cpuUsage(cpuUsageStart);

      console.log('========================================');
      console.log(`[AUTO-IMPORT-JOBS-SCHEDULER] Cron Completed at ${endTime.toISOString()}`);
      console.log(`[AUTO-IMPORT-JOBS-SCHEDULER] Duration: ${duration}ms`);
      console.log(
        `[AUTO-IMPORT-JOBS-SCHEDULER] Memory Usage (End): RSS=${(memUsageEnd.rss / 1024 / 1024).toFixed(2)}MB, Heap=${(
          memUsageEnd.heapUsed /
          1024 /
          1024
        ).toFixed(2)}MB`
      );
      console.log(
        `[AUTO-IMPORT-JOBS-SCHEDULER] Memory Delta: RSS=${((memUsageEnd.rss - memUsageStart.rss) / 1024 / 1024).toFixed(
          2
        )}MB, Heap=${((memUsageEnd.heapUsed - memUsageStart.heapUsed) / 1024 / 1024).toFixed(2)}MB`
      );
      console.log(
        `[AUTO-IMPORT-JOBS-SCHEDULER] CPU Usage: User=${(cpuUsageEnd.user / 1000).toFixed(2)}ms, System=${(
          cpuUsageEnd.system / 1000
        ).toFixed(2)}ms`
      );

      if (duration > 5000) {
        console.warn(`[AUTO-IMPORT-JOBS-SCHEDULER] ⚠️ WARNING: Cron execution took ${duration}ms (>5s threshold)`);
      }
      console.log('========================================');
    } catch (error) {
      const endTime = new Date();
      const duration = endTime.getTime() - startTime.getTime();

      console.error('========================================');
      console.error(`[AUTO-IMPORT-JOBS-SCHEDULER] ❌ ERROR at ${endTime.toISOString()}`);
      console.error(`[AUTO-IMPORT-JOBS-SCHEDULER] Duration before error: ${duration}ms`);
      console.error('[AUTO-IMPORT-JOBS-SCHEDULER] Error details:', error);
      console.error('========================================');
    }
  }

  private async fetchAndExecuteScheduledJobs() {
    const now = dayjs();
    const userJobs = await this.userJobRepository.find(
      {
        status: { $ne: UserJobImportStatusEnum.PAUSED },
        nextRun: { $ne: null, $lte: now.endOf('minute').toDate() },
        // Matches a missing, null or future end date, like the old in-memory check.
        endsOn: { $not: { $lt: now.toDate() } },
      },
      '_id status cron nextRun endsOn _templateId'
    );

    console.log(`[AUTO-IMPORT-JOBS-SCHEDULER] Total jobs found: ${userJobs.length}`);

    const completedTemplateIds = userJobs
      .filter((userJob) => userJob?.status === UserJobImportStatusEnum.COMPLETED)
      .map((userJob) => userJob?._templateId);
    let webhookDestinations = [];
    if (completedTemplateIds.length) {
      webhookDestinations = await this.webhookDestinationRepository.find(
        { _templateId: { $in: completedTemplateIds } },
        '_templateId'
      );
    }
    const templateIdsWithDestination = new Set(
      webhookDestinations.map((webhookDestination) => String(webhookDestination?._templateId))
    );

    let jobsProcessed = 0;
    let jobsSkipped = 0;
    let jobsExecuted = 0;

    await Promise.allSettled(
      userJobs.map(async (userJob) => {
        const jobStartTime = Date.now();
        try {
          if (this.shouldCroneRun({ userJob, templateIdsWithDestination })) {
            if (this.isJobDueNow(userJob?.nextRun, now)) {
              console.log(
                `[AUTO-IMPORT-JOBS-SCHEDULER] Job is due now - JobID: ${userJob._id}, Time: ${new Date().toISOString()}`
              );

              const isOverdue = dayjs(userJob?.nextRun).isBefore(now, 'minute');
              const nextRunBase = isOverdue ? now.toDate() : userJob?.nextRun;
              const nextScheduledTime = this.calculateNextRun(userJob?.cron, nextRunBase);
              const nextRun = this.getNextRunValue({
                nextRunSchedule: nextScheduledTime,
                endsOn: userJob?.endsOn ? dayjs(userJob.endsOn) : null,
              });

              const executeStartTime = Date.now();
              const isTriggered = await this.userJobTriggerService.execute({
                jobId: userJob?._id,
                previousNextRun: userJob?.nextRun,
                nextRun,
              });
              if (!isTriggered) {
                jobsSkipped++;

                return;
              }
              const executeDuration = Date.now() - executeStartTime;

              jobsExecuted++;
              console.log(
                `[AUTO-IMPORT-JOBS-SCHEDULER] Job executed - JobID: ${userJob._id}, Duration: ${executeDuration}ms`
              );

              if (executeDuration > 5000) {
                console.warn(
                  `[AUTO-IMPORT-JOBS-SCHEDULER] ⚠️ WARNING: Job execution took ${executeDuration}ms (>5s) - JobID: ${userJob._id}`
                );
              }
            } else {
              jobsSkipped++;
            }
          } else {
            jobsSkipped++;
          }

          jobsProcessed++;
          const jobDuration = Date.now() - jobStartTime;
          if (jobDuration > 1000) {
            console.log(`[AUTO-IMPORT-JOBS-SCHEDULER] Job processing took ${jobDuration}ms - JobID: ${userJob._id}`);
          }
        } catch (error) {
          console.error(
            `[AUTO-IMPORT-JOBS-SCHEDULER] ❌ Error processing job ${userJob._id} at ${new Date().toISOString()}`,
            error
          );
        }
      })
    );

    console.log(
      `[AUTO-IMPORT-JOBS-SCHEDULER] Summary - Processed: ${jobsProcessed}, Executed: ${jobsExecuted}, Skipped: ${jobsSkipped}`
    );
  }

  calculateNextRun(cronExpression: string, currentNextRun: Date): dayjs.Dayjs {
    try {
      if (!cronExpression || typeof cronExpression !== 'string' || cronExpression.trim() === '') {
        return dayjs(currentNextRun).add(24, 'hours');
      }

      const interval = parser.parseExpression(cronExpression.trim(), {
        currentDate: currentNextRun,
        tz: 'Asia/Kolkata',
      });

      const nextRun = interval.next().toDate();

      return dayjs(nextRun);
    } catch (error) {
      return dayjs(currentNextRun).add(24, 'hours');
    }
  }

  getNextRunValue({
    nextRunSchedule,
    endsOn,
  }: {
    nextRunSchedule: dayjs.Dayjs;
    endsOn: dayjs.Dayjs | null;
  }): dayjs.Dayjs | undefined {
    const hasEndDate = !!endsOn;
    const isPastEndDate = hasEndDate && dayjs(nextRunSchedule).isAfter(endsOn);

    return isPastEndDate ? undefined : nextRunSchedule;
  }

  async parseCronExpression(userCronExpression: string) {
    if (!userCronExpression || userCronExpression.trim() === '') {
      throw new Error('Cron expression is empty');
    }

    return parseCronExpression.toString(userCronExpression);
  }

  private isJobDueNow(nextRunDate: Date, currentDate: dayjs.Dayjs): boolean {
    if (!nextRunDate) {
      return false;
    }

    const nextRun = dayjs(nextRunDate);

    // Due or overdue: an exact-minute match left a job stuck forever once a minute was missed.
    return !nextRun.isAfter(currentDate, 'minute');
  }

  shouldCroneRun({
    userJob,
    templateIdsWithDestination,
  }: {
    userJob: UserJobEntity;
    templateIdsWithDestination: Set<string>;
  }): boolean {
    const now = dayjs();

    if (userJob.status === UserJobImportStatusEnum.PAUSED) {
      return false;
    }

    if (userJob.endsOn && dayjs(userJob.endsOn).isBefore(now)) {
      return false;
    }

    if (!userJob.nextRun) {
      return false;
    }

    if (
      userJob.cron &&
      (userJob.status === UserJobImportStatusEnum.SCHEDULING ||
        userJob.status === UserJobImportStatusEnum.RUNNING ||
        (userJob.status === UserJobImportStatusEnum.COMPLETED &&
          templateIdsWithDestination.has(String(userJob?._templateId))))
    ) {
      return true;
    }

    return false;
  }
}
