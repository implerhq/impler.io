import { ApiOperation, ApiTags, ApiSecurity, ApiQuery, ApiOkResponse } from '@nestjs/swagger';
import { BadRequestException, Body, Controller, Get, Param, ParseArrayPipe, Post, Put, Query } from '@nestjs/common';

import { APIMessages } from '@shared/constants';
import { NoFinanceAccess } from '@shared/framework/project-access.decorator';
import { validateUploadStatus } from '@shared/helpers/upload.helpers';
import { Defaults, ACCESS_KEY_NAME, UploadStatusEnum, ReviewDataTypesEnum } from '@impler/shared';
import { UploadRepository } from '@impler/dal';

import {
  Replace,
  DoReview,
  GetUpload,
  DoReReview,
  UpdateRecord,
  StartProcess,
  DeleteRecord,
  GetUploadData,
  UpdateRecords,
} from './usecases';

import { validateNotFound } from '@shared/helpers/common.helper';
import { DeleteRecordsDto, UpdateRecordDto, ReplaceDto } from './dtos';
import { PaginationResponseDto } from '@shared/dtos/pagination-response.dto';
import { ValidateMongoId } from '@shared/validations/valid-mongo-id.validation';

@Controller('/review')
@ApiTags('Review')
@ApiSecurity(ACCESS_KEY_NAME)
@NoFinanceAccess()
export class ReviewController {
  constructor(
    private replace: Replace,
    private doReview: DoReview,
    private getUpload: GetUpload,
    private doReReview: DoReReview,
    private deleteRecord: DeleteRecord,
    private startProcess: StartProcess,
    private updateRecord: UpdateRecord,
    private updateRecords: UpdateRecords,
    private getFileInvalidData: GetUploadData,
    private uploadRepository: UploadRepository
  ) {}

  @Get(':uploadId')
  @ApiOperation({
    summary: 'Get Review data for uploaded file',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page index of data to return',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Size of data to return',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    type: String,
    enum: ReviewDataTypesEnum,
    description: 'Type of data filter to apply',
  })
  @ApiOkResponse({
    description: 'Paginated reviewed data',
    type: PaginationResponseDto,
  })
  async getReview(
    @Param('uploadId', ValidateMongoId) _uploadId: string,
    @Query('page') page = Defaults.ONE,
    @Query('limit') limit = Defaults.PAGE_LIMIT,
    @Query('type') type = ReviewDataTypesEnum.ALL
  ) {
    // Sanitize pagination params to prevent DoS via extreme values
    const safePage = Math.max(1, Math.min(Number(page) || 1, 10000));
    const safeLimit = Math.max(1, Math.min(Number(limit) || Defaults.PAGE_LIMIT, 1000));

    const uploadData = await this.getUpload.execute({
      uploadId: _uploadId,
      select: 'totalRecords validRecords invalidRecords',
    });

    if (!uploadData) throw new BadRequestException(APIMessages.UPLOAD_NOT_FOUND);

    return await this.getFileInvalidData.execute(
      _uploadId,
      safePage,
      safeLimit,
      type === ReviewDataTypesEnum.VALID
        ? uploadData.validRecords
        : type === ReviewDataTypesEnum.INVALID
        ? uploadData.invalidRecords
        : uploadData.totalRecords,
      type
    );
  }

  @Post(':uploadId')
  @ApiOperation({
    summary: 'Review Data',
  })
  async doReviewData(@Param('uploadId', ValidateMongoId) _uploadId: string) {
    const uploadData = await this.getUpload.execute({
      uploadId: _uploadId,
      select:
        'status _templateId _uploadedFileId customSchema headings extra headerRow totalRecords validRecords invalidRecords',
    });
    if (!uploadData) throw new BadRequestException(APIMessages.UPLOAD_NOT_FOUND);

    if (uploadData.status === UploadStatusEnum.MAPPED) {
      await this.doReview.execute({ _uploadId, uploadInfo: uploadData });
    } else if (uploadData.status === UploadStatusEnum.REVIEWING) {
      await this.doReReview.execute({ _uploadId, uploadInfo: uploadData });
    } else if (uploadData.status === UploadStatusEnum.TERMINATED) {
      throw new BadRequestException(APIMessages.UPLOAD_TERMINATED);
    }
  }

  @Post(':uploadId/confirm')
  @ApiOperation({
    summary: 'Confirm review data for uploaded file',
  })
  async doConfirmReview(@Param('uploadId', ValidateMongoId) _uploadId: string, @Body() body: { maxRecords?: number }) {
    // Claim the upload in one write, so a second Confirm sent at the same moment cannot send the data again
    const uploadInformation = await this.uploadRepository.findOneAndUpdate(
      { _id: _uploadId, status: UploadStatusEnum.REVIEWING },
      { status: UploadStatusEnum.CONFIRMED },
      {
        new: false,
        projection:
          'status _templateId _uploadedFileId originalFileName customSchema customRecordFormat totalRecords validRecords invalidRecords',
      }
    );

    if (!uploadInformation) {
      // only on a failed claim: read the status to return the same message as before
      const current = await this.getUpload.execute({ uploadId: _uploadId, select: 'status' });
      validateNotFound(current, 'upload');
      validateUploadStatus(current.status as UploadStatusEnum, [UploadStatusEnum.REVIEWING]);
      throw new BadRequestException(APIMessages.IN_PROGRESS);
    }

    try {
      return await this.startProcess.execute({ _uploadId, uploadInfo: uploadInformation, maxRecords: body.maxRecords });
    } catch (error) {
      // the import did not start (for example max records): give the upload back to review, as before
      await this.uploadRepository.update(
        { _id: _uploadId, status: UploadStatusEnum.CONFIRMED },
        { status: UploadStatusEnum.REVIEWING }
      );
      throw error;
    }
  }

  @Put(':uploadId/record')
  @ApiOperation({
    summary: 'Update review record for ongoing import',
  })
  async updateReviewData(@Param('uploadId', ValidateMongoId) _uploadId: string, @Body() body: UpdateRecordDto) {
    return this.updateRecord.execute(_uploadId, body);
  }

  @Put(':uploadId/records')
  @ApiOperation({
    summary: 'Delete review records for ongoing import',
  })
  async updateRecordsRoute(
    @Param('uploadId', ValidateMongoId) _uploadId: string,
    @Body(new ParseArrayPipe({ items: UpdateRecordDto })) body: UpdateRecordDto[]
  ) {
    await this.updateRecords.execute(_uploadId, body);
  }

  @Post(':uploadId/delete-records')
  @ApiOperation({
    summary: 'Delete review record for ongoing import',
  })
  async deleteReviewRecord(
    @Body() { indexes, valid, invalid }: DeleteRecordsDto,
    @Param('uploadId', ValidateMongoId) _uploadId: string
  ) {
    return await this.deleteRecord.execute(_uploadId, indexes, valid, invalid);
  }

  @Put(':uploadId/replace')
  @ApiOperation({
    summary: 'Replace review data for ongoing import',
  })
  async replaceReviewData(@Param('uploadId', ValidateMongoId) _uploadId: string, @Body() body: ReplaceDto) {
    return await this.replace.execute(_uploadId, body);
  }
}
