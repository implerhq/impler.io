import { ApiTags, ApiSecurity, ApiOperation } from '@nestjs/swagger';
import { Body, Controller, Delete, Get, Param, ParseArrayPipe, Post, Put, Req } from '@nestjs/common';
import {
  CreateUserJob,
  UpdateUserJob,
  CreateJobMapping,
  GetColumnSchemaMapping,
  GetUserJob,
  UserJobPause,
  UserJobDelete,
  UserJobResume,
  UserJobTerminate,
} from './usecase';
import { ACCESS_KEY_NAME } from '@impler/shared';
import { NoFinanceAccess } from '@shared/framework/project-access.decorator';
import { IProjectAccess } from '@shared/framework/auth.guard';
import { ValidateMongoId } from '@shared/validations/valid-mongo-id.validation';
import { UpdateJobDto, CreateUserJobDto, UpdateJobMappingDto } from './dtos';

@ApiTags('Import Jobs')
@Controller('/import-jobs')
@ApiSecurity(ACCESS_KEY_NAME)
@NoFinanceAccess()
export class ImportJobsController {
  constructor(
    private createUserJob: CreateUserJob,
    private updateJobMapping: CreateJobMapping,
    private getColumnSchemaMapping: GetColumnSchemaMapping,
    private getUserJob: GetUserJob,
    private updateUserJob: UpdateUserJob,
    private userJobPause: UserJobPause,
    private userJobResume: UserJobResume,
    private userJobDelete: UserJobDelete,
    private userJobTerminate: UserJobTerminate
  ) {}

  @Post(':templateId')
  @ApiOperation({ summary: 'Create User-Job' })
  @ApiSecurity(ACCESS_KEY_NAME)
  async createUserJobRoute(@Param('templateId') templateId: string, @Body() jobData: CreateUserJobDto) {
    return this.createUserJob.execute({
      webSocketSessionId: jobData.webSocketSessionId,
      _templateId: templateId,
      url: jobData.url,
      extra: jobData.extra,
      externalUserId: jobData.externalUserId,
      authHeaderValue: jobData.authHeaderValue,
      cron: jobData.cron,
    });
  }

  @Get(':jobId/mappings')
  @ApiOperation({ summary: 'Fetch the User-Job Mapping Information based on jobId' })
  @ApiSecurity(ACCESS_KEY_NAME)
  async getImportJobInfoRoute(@Param('jobId', ValidateMongoId) _jobId: string) {
    return this.getColumnSchemaMapping.execute(_jobId);
  }

  @Put(':jobId/mappings')
  @ApiOperation({ summary: 'Update User-Job Mappings' })
  async updateJobMappingRoute(@Body(new ParseArrayPipe({ items: UpdateJobMappingDto })) body: UpdateJobMappingDto[]) {
    return this.updateJobMapping.execute(body);
  }

  @Put(':jobId')
  @ApiOperation({ summary: 'Update User-Job Fields' })
  async updateUserJobRoute(@Param('jobId') _jobId: string, @Body() userJobData: UpdateJobDto) {
    return this.updateUserJob.execute(_jobId, userJobData);
  }

  @Get('/user/:externalUserId')
  @ApiOperation({ summary: 'Get User Jobs' })
  async getUserJobs(@Param('externalUserId') externalUserId: string, @Req() req: { projectAccess?: IProjectAccess }) {
    return this.getUserJob.execute({ externalUserId, projectIds: req?.projectAccess?.projectIds || [] });
  }

  @Put('/user/:jobId/pause')
  @ApiOperation({ summary: 'Pause User-Job from Running' })
  async pauseCronJob(@Param('jobId') jobId: string) {
    return await this.userJobPause.execute(jobId);
  }

  @Put('/user/:jobId/resume')
  @ApiOperation({ summary: 'Resume stopped User-Job' })
  async resumeUserJobRoute(@Param('jobId') _jobId: string) {
    return await this.userJobResume.execute(_jobId);
  }

  @Delete('/user/:externalUserId/:jobId')
  @ApiOperation({ summary: 'Delete User-Job' })
  async deleteJob(@Param('externalUserId') externalUserId: string, @Param('jobId', ValidateMongoId) _jobId: string) {
    return await this.userJobDelete.execute({ externalUserId, _jobId });
  }

  @Delete(':jobId')
  @ApiOperation({ summary: 'Delete User-Job and Update the status of UserJob to TERMINATED' })
  async deleteJobRoute(@Param('jobId', ValidateMongoId) _jobId: string) {
    return await this.userJobTerminate.execute(_jobId);
  }
}
