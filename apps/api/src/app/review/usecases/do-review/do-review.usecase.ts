/* eslint-disable multiline-comment-style */
import { Model } from 'mongoose';
import { Writable } from 'stream';
import { Injectable, BadRequestException, InternalServerErrorException } from '@nestjs/common';

import { APIMessages } from '@shared/constants';
import { BILLABLEMETRIC_CODE_ENUM, EMAIL_SUBJECT } from '@impler/shared';
import { BaseReview } from './base-review.usecase';
import { UniqueWithValidationType, ValidationTypesEnum } from '@impler/client';
import { BATCH_LIMIT } from '@shared/services/sandbox';
import { StorageService, PaymentAPIService, EmailService } from '@impler/services';
import { ColumnTypesEnum, UploadStatusEnum, ITemplateSchemaItem, ColumnDelimiterEnum } from '@impler/shared';
import {
  UploadRepository,
  ValidatorRepository,
  FileRepository,
  DalService,
  UploadEntity,
  TemplateRepository,
  EnvironmentRepository,
} from '@impler/dal';
import { UsageLimitExceededException } from '@shared/exceptions/import-limit-exceeded.exception';

interface ISaveResults {
  uploadId: string;
  _templateId: string;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
}

@Injectable()
export class DoReview extends BaseReview {
  // the records model is resolved per call from uploadId: this usecase is a singleton shared by parallel requests
  constructor(
    private templateRepository: TemplateRepository,
    private environmentRepository: EnvironmentRepository,
    private storageService: StorageService,
    private uploadRepository: UploadRepository,
    private validatorRepository: ValidatorRepository,
    private fileRepository: FileRepository,
    private dalService: DalService,
    private emailService: EmailService,
    private paymentAPIService: PaymentAPIService
  ) {
    super();
  }

  // uploadInfo is the upload the controller already read, so uploads is not read again here
  async execute({ _uploadId, uploadInfo }: { _uploadId: string; uploadInfo: UploadEntity }) {
    console.log('Called The Do Review.execute');
    if (!uploadInfo) {
      throw new BadRequestException(APIMessages.UPLOAD_NOT_FOUND);
    }
    const template = await this.templateRepository.findById(uploadInfo._templateId, 'name _projectId');
    const userEmail = await this.uploadRepository.getUserEmailFromProjectId(template?._projectId);
    const dateFormats: Record<string, string[]> = {};
    const uniqueItems: Record<string, Set<any>> = {};
    const columns = JSON.parse(uploadInfo.customSchema);
    const multiSelectColumnHeadings: Record<string, string> = {};
    const numberColumnHeadings = new Set<string>();
    const validationErrorMessages = {};
    const uniqueColumnKeysCombinationMap = new Map<string, Set<string>>();
    (columns as ITemplateSchemaItem[]).forEach((column) => {
      if (column.type === ColumnTypesEnum.SELECT && column.allowMultiSelect)
        multiSelectColumnHeadings[column.key] = column.delimiter || ColumnDelimiterEnum.COMMA;
      if (column.type === ColumnTypesEnum.NUMBER || column.type === ColumnTypesEnum.DOUBLE)
        numberColumnHeadings.add(column.key);
      if (Array.isArray(column.validations) && column.validations.length > 0) {
        validationErrorMessages[column.key] = {};
        column.validations.forEach((validation) => {
          validationErrorMessages[column.key][validation.validate] = validation.errorMessage;
          if (validation.validate === ValidationTypesEnum.UNIQUE_WITH) {
            if (uniqueColumnKeysCombinationMap.has((validation as UniqueWithValidationType).uniqueKey)) {
              uniqueColumnKeysCombinationMap.set(
                (validation as UniqueWithValidationType).uniqueKey,
                new Set([
                  ...uniqueColumnKeysCombinationMap.get((validation as UniqueWithValidationType).uniqueKey),
                  column.key,
                ])
              );
            } else {
              uniqueColumnKeysCombinationMap.set(
                (validation as UniqueWithValidationType).uniqueKey,
                new Set([column.key])
              );
            }
          }
        });
      }
    });
    const schema = this.buildAJVSchema({
      columns,
      dateFormats,
      uniqueItems,
    });

    const uniqueCombinations = {};
    uniqueColumnKeysCombinationMap.forEach((value, key) => {
      if (value.size > 1) {
        uniqueCombinations[this.getUniqueKey(key)] = Array.from(value);
        schema[this.getUniqueKey(key)] = true;
      }
    });
    const ajv = this.getAjvValidator(dateFormats, uniqueItems, uniqueCombinations);
    const validator = ajv.compile(schema);

    const uploadedFileInfo = await this.fileRepository.findById(uploadInfo._uploadedFileId, 'path');
    const validations = await this.validatorRepository.findOne({ _templateId: template?._id }, 'onBatchInitialize');

    const response: ISaveResults = {
      _templateId: template?._id,
      uploadId: _uploadId,
      totalRecords: 0,
      validRecords: 0,
      invalidRecords: 0,
    };

    const csvFileStream = await this.storageService.getFileStream(uploadedFileInfo.path);
    const { dataStream } = this.getStreams({
      recordsModal: this.dalService.getRecordCollection(_uploadId),
    });
    const errorEmailContents: {
      subject: string;
      content: string;
    }[] = [];

    if (validations && validations.onBatchInitialize) {
      const batches = await this.batchRun({
        uploadId: _uploadId,
        csvFileStream,
        headings: uploadInfo.headings,
        validator,
        extra: uploadInfo.extra,
        dataStream, // not-used
        dateFormats,
        uniqueCombinations,
        numberColumnHeadings,
        multiSelectColumnHeadings,
        validationErrorMessages,
        headerRow: uploadInfo.headerRow,
        schemaKeys: (columns as ITemplateSchemaItem[]).map((column) => column?.key),
      });

      await this.processBatches({
        batches,
        onBatchInitialize: validations.onBatchInitialize,
        uploadId: _uploadId,
        dataStream,
        forItem: (item: any) => {
          response.totalRecords++;
          if (item.isValid) {
            response.validRecords++;
          } else {
            response.invalidRecords++;
          }
        },
        onError: async (error) => {
          const emailContent = this.emailService.getEmailContent({
            type: 'ERROR_EXECUTING_CODE',
            data: {
              error: error.output ? JSON.stringify(error.output, null, 2).replace(/\\+"/g, '"') : 'Uncaught error',
              importId: _uploadId,
              importName: template?.name,
              time: new Date().toString(),
            },
          });
          errorEmailContents.push({
            subject: `${EMAIL_SUBJECT.ERROR_EXECUTING_VALIDATION_CODE} ${template?.name}`,
            content: emailContent,
          });
        },
      });
    } else {
      const { invalidRecords, totalRecords, uploadId, validRecords } = await this.normalRun({
        csvFileStream,
        dataStream,
        extra: uploadInfo.extra,
        headings: uploadInfo.headings,
        uploadId: _uploadId,
        validator,
        dateFormats,
        uniqueCombinations,
        numberColumnHeadings,
        validationErrorMessages,
        multiSelectColumnHeadings,
        headerRow: uploadInfo.headerRow,
        schemaKeys: (columns as ITemplateSchemaItem[]).map((column) => column?.key),
      });
      response.invalidRecords = invalidRecords;
      response.totalRecords = totalRecords;
      response.uploadId = uploadId;
      response.validRecords = validRecords;
    }
    for (const errorEmailContent of errorEmailContents) {
      await this.emailService.sendEmail({
        from: process.env.ALERT_EMAIL_FROM,
        html: errorEmailContent.content,
        subject: errorEmailContent.subject,
        to: userEmail,
        senderName: process.env.EMAIL_FROM_NAME,
      });
    }
    if (errorEmailContents.length) {
      throw new InternalServerErrorException(APIMessages.ERROR_DURING_VALIDATION);
    }

    try {
      await this.saveResults({ ...response, userEmail, _projectId: template?._projectId });
    } catch (error) {
      const emailContents = this.emailService.getEmailContent({
        type: 'IMPORT_LIMIT_EXCEEDED_EMAIL',
        data: {
          limitType: 'Import Rows',
          currentUsage: 'All available units including grace percentage',
          planName: 'Current Plan',
          upgradeUrl: `${process.env.WEB_BASE_URL}/pricing`,
        },
      });
      await this.emailService.sendEmail({
        from: process.env.EMAIL_FROM,
        html: emailContents,
        subject: 'Usage limit exceeded',
        to: userEmail,
        senderName: process.env.EMAIL_FROM_NAME,
      });

      throw new UsageLimitExceededException(error.message);
    }

    return response;
  }

  getStreams({ recordsModal }: { recordsModal: Model<any> }) {
    const dataRecords = [];
    const dataStream = new Writable({
      objectMode: true,
      async write(chunk, encoding, callback) {
        dataRecords.push(chunk);
        if (dataRecords.length === BATCH_LIMIT) {
          await recordsModal.insertMany(dataRecords);
          dataRecords.length = 0;
        }
        callback();
      },
      async final(callback) {
        await recordsModal.insertMany(dataRecords);
        dataRecords.length = 0;
        callback();
      },
    });

    return {
      dataStream,
    };
  }

  private async saveResults({
    uploadId,
    userEmail,
    _projectId,
    _templateId,
    totalRecords,
    validRecords,
    invalidRecords,
  }: ISaveResults & { userEmail: string; _projectId: string }) {
    try {
      await this.paymentAPIService.createEvent(
        { units: totalRecords, billableMetricCode: BILLABLEMETRIC_CODE_ENUM.ROWS },
        userEmail
      );

      // Only update database if payment event creation succeeds
      await this.uploadRepository.update(
        { _id: uploadId },
        {
          status: UploadStatusEnum.REVIEWING,
          totalRecords,
          validRecords,
          invalidRecords,
        }
      );

      await this.templateRepository.findOneAndUpdate(
        {
          _id: _templateId,
        },
        {
          $inc: {
            totalUploads: 1,
            totalRecords: totalRecords,
            totalInvalidRecords: invalidRecords,
          },
        }
      );
    } catch (error) {
      const environment = await this.environmentRepository.getProjectTeamMembers(_projectId);
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      const teamMemberEmails = environment.map((teamMember) => teamMember._userId.email);

      const emailContents = this.emailService.getEmailContent({
        type: 'IMPORT_LIMIT_EXCEEDED_EMAIL',
        data: {
          limitType: 'Import Rows',
          currentUsage: 'All available units including grace percentage',
          planName: 'Current Plan',
          upgradeUrl: `${process.env.WEB_BASE_URL}/pricing`,
        },
      });

      await Promise.allSettled(
        teamMemberEmails.map((email) =>
          this.emailService.sendEmail({
            to: email,
            subject: EMAIL_SUBJECT.IMPORT_LIMIT_EXCEEDED,
            html: emailContents,
            from: process.env.ALERT_EMAIL_FROM,
            senderName: process.env.EMAIL_FROM_NAME,
          })
        )
      );

      throw new UsageLimitExceededException(error.message);
    }
  }
}
