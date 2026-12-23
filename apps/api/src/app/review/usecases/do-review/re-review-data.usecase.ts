import { Model } from 'mongoose';
import { Writable } from 'stream';
import { ValidateFunction } from 'ajv';
import { Injectable, BadRequestException, InternalServerErrorException } from '@nestjs/common';

import { ValidationTypesEnum } from '@impler/client';
import { UploadRepository, ValidatorRepository, DalService, UploadEntity, TemplateRepository } from '@impler/dal';
import {
  EMAIL_SUBJECT,
  ColumnTypesEnum,
  UploadStatusEnum,
  ColumnDelimiterEnum,
  ITemplateSchemaItem,
} from '@impler/shared';

import { APIMessages } from '@shared/constants';
import { EmailService } from '@impler/services';
import { BATCH_LIMIT } from '@shared/services/sandbox';
import { BaseReview } from './base-review.usecase';
import { ValidationErrorMessages } from '@shared/types/review.types';

interface ISaveResults {
  uploadId: string;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
}
interface IDataItem {
  index: number;
  errors?: Record<string, string>;
  wanings?: Record<string, string>;
  isValid: boolean;
  record: Record<string, any>;
  updated: Record<string, boolean>;
}
interface IBatchItem {
  uploadId: string;
  data: IDataItem[];
  batchCount: number;
  extra: any;
  // totalRecords: number;
}

@Injectable()
export class DoReReview extends BaseReview {
  // the records model is resolved per call from uploadId: this usecase is a singleton shared by parallel requests
  constructor(
    private dalService: DalService,
    private emailService: EmailService,
    private uploadRepository: UploadRepository,
    private templateRepository: TemplateRepository,
    private validatorRepository: ValidatorRepository
  ) {
    super();
  }

  // uploadInfo is the upload the controller already read, so uploads is not read again here
  async execute({ _uploadId, uploadInfo }: { _uploadId: string; uploadInfo: UploadEntity }) {
    if (!uploadInfo) {
      throw new BadRequestException(APIMessages.UPLOAD_NOT_FOUND);
    }
    const template = await this.templateRepository.findById(uploadInfo._templateId, 'name _projectId');
    const dateFormats: Record<string, string[]> = {};
    const uniqueItems: Record<string, Set<any>> = {};
    const uniqueColumnKeysCombinationMap = new Map<string, Set<string>>();
    const validations = await this.validatorRepository.findOne({ _templateId: template?._id }, 'onBatchInitialize');

    const columns = JSON.parse(uploadInfo.customSchema) as ITemplateSchemaItem[];
    const uniqueFieldsSet = new Set(columns.filter((column) => column.isUnique).map((column) => column.key));
    const multiSelectColumnHeadings: Record<string, string> = {};
    const validationErrorMessages = {};
    (columns as ITemplateSchemaItem[]).forEach((column) => {
      if (column.type === ColumnTypesEnum.SELECT && column.allowMultiSelect)
        multiSelectColumnHeadings[column.key] = column.delimiter || ColumnDelimiterEnum.COMMA;
      if (Array.isArray(column.validations) && column.validations.length > 0) {
        validationErrorMessages[column.key] = {};
        column.validations.forEach((validatorItem) => {
          validationErrorMessages[column.key][validatorItem.validate] = validatorItem.errorMessage;
          if (validatorItem.validate === ValidationTypesEnum.UNIQUE_WITH) {
            if (uniqueColumnKeysCombinationMap.has(validatorItem.uniqueKey)) {
              uniqueColumnKeysCombinationMap.set(
                validatorItem.uniqueKey,
                new Set([...uniqueColumnKeysCombinationMap.get(validatorItem.uniqueKey), column.key])
              );
            } else {
              uniqueColumnKeysCombinationMap.set(validatorItem.uniqueKey, new Set([column.key]));
            }
            uniqueFieldsSet.add(column.key);
          }
        });
      }
    });
    const uniqueFields = [...uniqueFieldsSet];

    const uniqueCombinations = {};
    const schema = this.buildAJVSchema({
      columns: JSON.parse(uploadInfo.customSchema),
      dateFormats,
      uniqueItems,
    });
    uniqueColumnKeysCombinationMap.forEach((value, key) => {
      if (value.size > 1) {
        uniqueCombinations[this.getUniqueKey(key)] = Array.from(value);
        schema[this.getUniqueKey(key)] = true;
      }
    });
    const ajv = this.getAjvValidator(dateFormats, uniqueItems, uniqueCombinations);
    const validator = ajv.compile(schema);

    uniqueFields.forEach((field) => {
      if (!uniqueItems[field]) uniqueItems[field] = new Set();
    });
    // Unique fields are marked while records are read once below, instead of a read plus two updateOne per value
    const uniqueKeys = Object.keys(uniqueItems);
    let result: ISaveResults = {
      uploadId: _uploadId,
      totalRecords: uploadInfo.totalRecords || 0,
      validRecords: uploadInfo.validRecords || 0,
      invalidRecords: uploadInfo.invalidRecords || 0,
    };

    if (validations && validations.onBatchInitialize) {
      result = await this.batchValidate({
        result,
        validator,
        uniqueKeys,
        dateFormats,
        uniqueCombinations,
        uploadId: _uploadId,
        validationErrorMessages,
        extra: uploadInfo.extra,
        multiSelectColumnHeadings,
        _projectId: template?._projectId,
        onBatchInitialize: validations.onBatchInitialize,
        name: template?.name,
      });
    } else {
      result = await this.normalValidate({
        uploadId: _uploadId,
        validator,
        uniqueKeys,
        dateFormats,
        result,
        uniqueCombinations,
        multiSelectColumnHeadings,
        validationErrorMessages,
      });
    }

    await this.saveResults(result);

    return result;
  }
  formatRecord({
    record,
    multiSelectColumnHeadings,
  }: {
    headings?: string[];
    record: Record<string, any>;
    numberColumnHeadings?: Set<string>;
    multiSelectColumnHeadings?: Record<string, string>;
  }) {
    return Object.keys(multiSelectColumnHeadings).reduce(
      (acc, heading) => {
        if (typeof record.record[heading] === 'string') {
          acc[heading] = record.record[heading]?.split(multiSelectColumnHeadings[heading]);
        }

        return acc;
      },
      { ...record.record }
    );
  }
  // Records are read once. Without unique fields only the updated ones are streamed, as before.
  private async getRecordsToReview(uploadId: string, uniqueKeys: string[]): Promise<AsyncIterable<any> | any[]> {
    const recordsModal = this.dalService.getRecordCollection(uploadId);
    if (!uniqueKeys.length)
      return recordsModal.find({ updated: { $ne: {}, $exists: true } }, 'index isValid record updated').cursor();

    const records = await recordsModal.find({}, 'index isValid record updated').lean();
    this.markUniqueRows({ records, uniqueKeys });

    return records.filter((record) => Object.keys(record?.updated || {}).length);
  }

  // For each value in a not yet updated row: mark its first row, then the next one not marked (missing value = null)
  private markUniqueRows({ records, uniqueKeys }: { records: any[]; uniqueKeys: string[] }) {
    const getValue = (record: any, key: string) => record?.record?.[key] ?? null;
    const notUpdatedRecords = records.filter((record) => !record?.updated || !Object.keys(record.updated).length);

    uniqueKeys.forEach((key) => {
      const valuesToMark = new Set(notUpdatedRecords.map((record) => getValue(record, key)));
      const secondMarkedByValue = new Map<unknown, boolean>();
      records.forEach((record) => {
        const value = getValue(record, key);
        if (!valuesToMark.has(value)) return;
        const secondMarked = secondMarkedByValue.get(value);
        if (secondMarked === undefined) secondMarkedByValue.set(value, false);
        else if (secondMarked || record?.updated?.[key] === true) return;
        else secondMarkedByValue.set(value, true);
        record.updated = { ...(record?.updated || {}), [key]: true };
      });
    });
  }

  private async normalValidate({
    result,
    uploadId,
    validator,
    uniqueKeys,
    dateFormats,
    uniqueCombinations,
    validationErrorMessages,
    multiSelectColumnHeadings,
  }: {
    uploadId: string;
    uniqueKeys: string[];
    result: ISaveResults;
    validator: ValidateFunction;
    dateFormats: Record<string, string[]>;
    uniqueCombinations: Record<string, string[]>;
    validationErrorMessages: ValidationErrorMessages;
    multiSelectColumnHeadings: Record<string, string>;
  }) {
    const bulkOp = [];
    const response: ISaveResults = {
      uploadId,
      totalRecords: 0,
      validRecords: result.validRecords || 0,
      invalidRecords: result.invalidRecords || 0,
    };

    for await (const record of await this.getRecordsToReview(uploadId, uniqueKeys)) {
      const checkRecord: Record<string, unknown> = this.formatRecord({ record, multiSelectColumnHeadings });
      const validationResult = this.validateRecord({
        validator,
        checkRecord,
        dateFormats,
        uniqueCombinations,
        index: record.index,
        validationErrorMessages,
        passRecord: record.record,
        updated: record.updated,
      });
      response.totalRecords++;
      if (record.isValid && !validationResult.isValid) {
        response.validRecords--;
        response.invalidRecords++;
      } else if (!record.isValid && validationResult.isValid) {
        response.invalidRecords--;
        response.validRecords++;
      }
      bulkOp.push({ updateOne: { filter: { index: record.index }, update: { $set: validationResult } } });
    }
    if (response.totalRecords > 0) {
      await this.dalService.getRecordCollection(uploadId).bulkWrite(bulkOp, {
        ordered: false,
      });
    }

    return response;
  }

  getStreams({ recordsModal }: { recordsModal: Model<any> }) {
    const bulkOp = [];
    const dataStream = new Writable({
      objectMode: true,
      async write(record, encoding, callback) {
        bulkOp.push({
          updateOne: {
            filter: { index: record.index },
            update: {
              $set: {
                record: record.record,
                errors: record.errors,
                warnings: record.warnings,
                isValid: record.isValid,
                updated: record.updated,
              },
            },
          },
        });
        callback();
      },
      final: async (callback) => {
        try {
          await recordsModal.bulkWrite(bulkOp, {
            ordered: false,
          });
        } catch (error) {
          console.error('[ReReviewData] bulkWrite failed during final flush:', error?.message || error);
        }
        callback();
      },
    });

    return {
      dataStream,
    };
  }

  private async batchValidate({
    name,
    extra,
    result,
    uploadId,
    validator,
    uniqueKeys,
    _projectId,
    dateFormats,
    onBatchInitialize,
    uniqueCombinations,
    validationErrorMessages,
    multiSelectColumnHeadings,
  }: {
    extra: any;
    name: string;
    uploadId: string;
    uniqueKeys: string[];
    _projectId: string;
    result: ISaveResults;
    onBatchInitialize: string;
    validator: ValidateFunction;
    dateFormats: Record<string, string[]>;
    uniqueCombinations: Record<string, string[]>;
    validationErrorMessages: ValidationErrorMessages;
    multiSelectColumnHeadings: Record<string, string>;
  }) {
    const { dataStream } = this.getStreams({ recordsModal: this.dalService.getRecordCollection(uploadId) });
    const { batches } = await this.prepareBatches({
      extra,
      result,
      uploadId,
      validator,
      uniqueKeys,
      dateFormats,
      uniqueCombinations,
      validationErrorMessages,
      multiSelectColumnHeadings,
    });
    const errorEmailContents: {
      subject: string;
      content: string;
    }[] = [];

    await this.processBatches({
      batches,
      uploadId,
      dataStream,
      onBatchInitialize,
      forItem(item) {
        if (!item.isValid) {
          result.invalidRecords++;
        } else if (item.isValid) {
          result.validRecords++;
        }
      },
      onError: async (error) => {
        const emailContent = this.emailService.getEmailContent({
          type: 'ERROR_EXECUTING_CODE',
          data: {
            error: error.output ? JSON.stringify(error.output, null, 2).replace(/\\+"/g, '"') : 'Uncaught error',
            importId: uploadId,
            importName: name,
            time: new Date().toString(),
          },
        });
        errorEmailContents.push({
          subject: `${EMAIL_SUBJECT.ERROR_EXECUTING_VALIDATION_CODE} ${name}`,
          content: emailContent,
        });
      },
    });

    // The owner's email is needed only to report validation code errors
    const userEmail = errorEmailContents.length
      ? await this.uploadRepository.getUserEmailFromProjectId(_projectId)
      : '';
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

    return result;
  }

  private async prepareBatches({
    extra,
    result,
    uploadId,
    validator,
    uniqueKeys,
    dateFormats,
    uniqueCombinations,
    validationErrorMessages,
    multiSelectColumnHeadings,
  }: {
    extra: any;
    uploadId: string;
    uniqueKeys: string[];
    result: ISaveResults;
    validator: ValidateFunction;
    dateFormats: Record<string, string[]>;
    uniqueCombinations: Record<string, string[]>;
    validationErrorMessages: ValidationErrorMessages;
    multiSelectColumnHeadings: Record<string, string>;
  }) {
    let batchCount = 1;
    const batches: IBatchItem[] = [];
    const batchRecords: IDataItem[] = [];

    for await (const record of await this.getRecordsToReview(uploadId, uniqueKeys)) {
      if (record.isValid) result.validRecords--;
      else result.invalidRecords--;
      const checkRecord: Record<string, unknown> = this.formatRecord({ record, multiSelectColumnHeadings });
      const validationResultItem = this.validateRecord({
        validator,
        checkRecord,
        dateFormats,
        uniqueCombinations,
        index: record.index,
        validationErrorMessages,
        passRecord: record.record,
        updated: record.updated,
      });
      batchRecords.push(validationResultItem);
      if (batchRecords.length === BATCH_LIMIT) {
        batches.push(
          JSON.parse(
            JSON.stringify({
              uploadId,
              data: batchRecords,
              batchCount,
              extra,
            })
          )
        );
        batchRecords.length = 0;
        batchCount++;
      }
    }
    if (batchRecords.length > 0) {
      batches.push(
        JSON.parse(
          JSON.stringify({
            uploadId,
            data: batchRecords,
            batchCount,
            extra,
          })
        )
      );
    }

    return {
      batches,
    };
  }

  private async saveResults({ uploadId, validRecords, invalidRecords }: ISaveResults) {
    await this.uploadRepository.update(
      { _id: uploadId },
      {
        status: UploadStatusEnum.REVIEWING,
        validRecords,
        invalidRecords,
      }
    );
  }
}
