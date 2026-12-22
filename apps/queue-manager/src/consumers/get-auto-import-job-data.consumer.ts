import axios from 'axios';
import { PaymentAPIService, RSSXMLService } from '@impler/services';
import {
  SendImportJobCachedData,
  ColumnTypesEnum,
  ITemplateSchemaItem,
  ColumnDelimiterEnum,
  UserJobImportStatusEnum,
  IFilter,
  FilterOperationEnum,
  BILLABLEMETRIC_CODE_ENUM,
  IMAGE_URL_CHECK_TIMEOUT_MS,
  IMAGE_URL_CHECK_CONCURRENCY,
  Defaults,
  isUrlSafeForServerRequest,
} from '@impler/shared';

import { SendImportJobDataConsumer } from './send-import-job-data.consumer';
import {
  JobMappingRepository,
  JobMappingEntity,
  ColumnEntity,
  UserJobEntity,
  ImportJobHistoryEntity,
  WebhookLogEntity,
} from '@impler/dal';

const BYTES_PER_MB = 1024 * 1024;

interface IValidationResult {
  hasInvalidRecords: boolean;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  validData: Record<string, unknown>[];
  invalidData: Record<string, unknown>[];
}

export class SendAutoImportJobDataConsumer extends SendImportJobDataConsumer {
  private jobMappingRepository: JobMappingRepository = new JobMappingRepository();
  private paymentAPIService: PaymentAPIService = new PaymentAPIService();

  async message(message: { content: string }) {
    const data = JSON.parse(message.content) as { _jobId: string };
    const jobId = data?._jobId;
    const userJob = await this.userJobRepository.findById(
      jobId,
      'url _templateId filters extra authHeaderValue customRecordFormat customChunkFormat externalUserId'
    );
    if (!userJob) {
      console.error(`Job not found for _jobId: ${jobId}`);

      return;
    }

    const [jobMappings, columns, templateData, webhookDestination] = await Promise.all([
      this.jobMappingRepository.find({ _jobId: jobId }, 'key path'),
      this.columnRepository.find(
        { _templateId: userJob?._templateId },
        'key type isRequired regex selectValues validations allowMultiSelect delimiter defaultValue maxImageSize'
      ),
      this.templateRepository.findById(userJob?._templateId, 'name'),
      this.webhookDestinationRepository.findOne(
        { _templateId: userJob?._templateId },
        'callbackUrl chunkSize authHeaderName'
      ),
    ]);

    const validationResult = await this.getJobImportedData({ jobId, userJob, jobMappings, columns });
    if (!validationResult) return;
    if (!webhookDestination?.callbackUrl) return;

    const hasRecords = validationResult?.validRecords > 0 || validationResult?.invalidRecords > 0;
    if (!hasRecords) return;

    const cachedData = this.buildCachedData({ userJob, columns, templateData, webhookDestination });
    const pageResponses: Partial<WebhookLogEntity>[] = [];

    if (validationResult?.validRecords > 0) {
      const validPageResponses = await this.sendDataImportData({
        jobId,
        records: validationResult?.validData,
        cachedData,
        isInvalidRecords: false,
      });
      pageResponses.push(...validPageResponses);
    }

    if (validationResult?.invalidRecords > 0) {
      const invalidPageResponses = await this.sendDataImportData({
        jobId,
        records: validationResult?.invalidData,
        cachedData,
        isInvalidRecords: true,
      });
      pageResponses.push(...invalidPageResponses);
    }

    // Data is already delivered here, so a failed history write must not stop the job from being finalized.
    try {
      // Same webhook-log objects makeResponseEntry stored one by one; the schema keeps only its own fields.
      await this.importJobHistoryRepository.createMany(pageResponses as unknown as ImportJobHistoryEntity[]);
    } catch (error) {
      console.error(`[AutoImport] Failed to save import history for job ${jobId}:`, error?.message || error);
    }
    await this.finalizeAutoImportJob({ jobId, validationResult, userJob });
  }

  async getJobImportedData({
    jobId,
    userJob,
    jobMappings,
    columns,
  }: {
    jobId: string;
    userJob: UserJobEntity;
    jobMappings: JobMappingEntity[];
    columns: ColumnEntity[];
  }): Promise<IValidationResult | null> {
    try {
      const mappings: { key: string; path: string }[] = jobMappings.map((jobMapping) => ({
        key: jobMapping?.key,
        path: jobMapping?.path,
      }));

      // New instance per message: the service keeps the stream and abort state on `this`.
      const rssXmlService = new RSSXMLService();
      const parsedXMLData = await rssXmlService.parseXMLAndExtractData({
        xmlUrl: userJob?.url,
      });
      if (!parsedXMLData) {
        throw new Error('Failed to parse XML data');
      }

      const batchResult = await rssXmlService.getBatchXMLKeyValuesByPaths(parsedXMLData?.xmlData, mappings);
      const mappedData = await rssXmlService.mappingFunction(mappings, batchResult);

      const validationResult = await this.validateData({ userJob, columns, mappedData });

      if (validationResult.hasInvalidRecords) {
        await this.userJobRepository.update({ _id: jobId }, { $set: { isInvalidRecords: true } });
      }

      return validationResult;
    } catch (error) {
      console.error(`[AutoImport] Failed to import data for job ${jobId}:`, error?.message || error);

      return null;
    }
  }

  // async because image columns with a size limit fetch the image sizes before validating
  private async validateData({
    userJob,
    columns,
    mappedData,
  }: {
    userJob: UserJobEntity;
    columns: ColumnEntity[];
    mappedData: Record<string, unknown>[];
  }): Promise<IValidationResult> {
    try {
      if (!columns || columns.length === 0) {
        return {
          hasInvalidRecords: false,
          totalRecords: 0,
          validRecords: 0,
          invalidRecords: 0,
          validData: [],
          invalidData: [],
        };
      }

      const multiSelectColumnHeadings: Record<string, string> = {};

      (columns as unknown as ITemplateSchemaItem[]).forEach((column) => {
        if (column.type === ColumnTypesEnum.SELECT && column.allowMultiSelect)
          multiSelectColumnHeadings[column.key] = column.delimiter || ColumnDelimiterEnum.COMMA;
      });

      let totalRecords = 0;
      let validRecords = 0;
      let invalidRecords = 0;
      const validData: Record<string, unknown>[] = [];
      const invalidData: Record<string, unknown>[] = [];

      const filters = userJob?.filters || [];

      const filteredData: Record<string, unknown>[] = [];

      for (const recordData of mappedData) {
        const passesFilters = this.applyDynamicFilters(recordData, filters);

        if (passesFilters) {
          filteredData.push(recordData);
        }
      }

      const formattedRecords: Record<string, unknown>[] = filteredData.map((recordData) =>
        this.formatRecord({
          record: { record: recordData },
          multiSelectColumnHeadings,
        })
      );

      const imageSizeCache = await this.fetchImageSizesForColumns(
        formattedRecords,
        columns as unknown as ITemplateSchemaItem[]
      );

      for (let recordIndex = 0; recordIndex < filteredData.length; recordIndex++) {
        const recordData = filteredData[recordIndex];
        const checkRecord = formattedRecords[recordIndex];

        const validationResult = this.validateRecordUsingColumnSchema(
          checkRecord,
          columns as unknown as ITemplateSchemaItem[],
          imageSizeCache
        );

        totalRecords++;

        if (validationResult.isValid) {
          validRecords++;
          validData.push(recordData);
        } else {
          invalidRecords++;
          invalidData.push(recordData);
        }
      }

      const hasInvalidRecords = invalidRecords > 0;

      return {
        hasInvalidRecords,
        totalRecords,
        validRecords,
        invalidRecords,
        validData,
        invalidData,
      };
    } catch (error) {
      console.error('[AutoImport] Failed to validate data:', error?.message || error);

      return {
        hasInvalidRecords: false,
        totalRecords: 0,
        validRecords: 0,
        invalidRecords: 0,
        validData: [],
        invalidData: [],
      };
    }
  }

  private formatRecord({
    record,
    multiSelectColumnHeadings,
  }: {
    record: { record: Record<string, unknown> };
    multiSelectColumnHeadings?: Record<string, string>;
  }) {
    return Object.keys(multiSelectColumnHeadings || {}).reduce(
      (acc, heading) => {
        if (typeof record.record[heading] === 'string') {
          acc[heading] = (record.record[heading] as string)?.split(multiSelectColumnHeadings[heading]);
        }

        return acc;
      },
      { ...record.record }
    );
  }

  private async sendDataImportData({
    jobId,
    records,
    cachedData,
    isInvalidRecords,
  }: {
    jobId: string;
    records: Record<string, any>[];
    cachedData: SendImportJobCachedData;
    isInvalidRecords: boolean;
  }): Promise<Partial<WebhookLogEntity>[]> {
    const pageResponses: Partial<WebhookLogEntity>[] = [];
    const totalPages = this.getTotalPages(records?.length, cachedData?.chunkSize) || Defaults.ONE;
    let headers = null;
    if (cachedData?.authHeaderName && cachedData?.authHeaderValue) {
      headers = { [cachedData?.authHeaderName]: cachedData?.authHeaderValue };
    }

    for (let page = Defaults.ONE; page <= totalPages; page++) {
      const { sendData } = this.buildSendData({
        ...cachedData,
        data: records,
        uploadId: jobId,
        page,
        isInvalidRecords,
      });

      const response = await this.makeApiCall({
        data: sendData,
        uploadId: jobId,
        page,
        method: 'POST',
        url: cachedData?.callbackUrl,
        headers,
      });
      pageResponses.push(response);
    }

    return pageResponses;
  }

  private applyDynamicFilters(record: Record<string, unknown>, filters: IFilter[]): boolean {
    try {
      if (!filters || filters.length === 0) {
        return true;
      }

      for (const filter of filters) {
        const fieldValue = record[filter.field];

        if (fieldValue == null) {
          return false;
        }

        const stringValue = String(fieldValue);
        const filterValue = String(filter.value);

        const operationType = filter.operation;

        let operationPassed = false;

        switch (operationType) {
          case FilterOperationEnum.CONTAINS:
            operationPassed = stringValue.includes(filterValue);
            break;

          case FilterOperationEnum.EQUALS:
            operationPassed = stringValue === filterValue;
            break;

          case FilterOperationEnum.STARTSWITH:
            operationPassed = stringValue.startsWith(filterValue);
            break;

          case FilterOperationEnum.ENDSWITH:
            operationPassed = stringValue.endsWith(filterValue);
            break;

          case FilterOperationEnum.MATCHES:
            try {
              const regex = new RegExp(filter.value, 'i');
              operationPassed = regex.test(stringValue);
            } catch (regexError) {
              operationPassed = false;
            }
            break;

          default:
            operationPassed = false;
            break;
        }

        if (!operationPassed) {
          return false;
        }
      }

      return true;
    } catch (error) {
      return true;
    }
  }

  private async finalizeAutoImportJob({
    jobId,
    validationResult,
    userJob,
  }: {
    jobId: string;
    validationResult: IValidationResult;
    userJob: UserJobEntity;
  }): Promise<void> {
    try {
      await this.templateRepository.update(
        { _id: userJob?._templateId },
        {
          $set: {
            isInvalidRecords: validationResult.hasInvalidRecords,
            invalidRecords: validationResult.invalidRecords,
            validRecords: validationResult.validRecords,
            totalRecords: validationResult.totalRecords,
          },
        }
      );

      await this.paymentAPIService.createEvent(
        {
          units: validationResult.totalRecords,
          billableMetricCode: BILLABLEMETRIC_CODE_ENUM.ROWS,
        },
        userJob?.externalUserId
      );

      await this.userJobRepository.update(
        { _id: jobId },
        {
          $set: {
            status: UserJobImportStatusEnum.RUNNING,
            totalRecords: validationResult.totalRecords,
            validRecords: validationResult.validRecords,
            invalidRecords: validationResult.invalidRecords,
          },
        }
      );
    } catch (error) {
      console.error(`[AutoImport] Failed to finalize job ${jobId}:`, error?.message || error);
    }
  }

  private async getImageSizeInBytes(url: string): Promise<number | null> {
    // image URLs come from the customer's feed: never call internal or private addresses (SSRF), even via redirects
    if (!isUrlSafeForServerRequest(url)) return null;
    try {
      const response = await axios.head(url, {
        timeout: IMAGE_URL_CHECK_TIMEOUT_MS,
        beforeRedirect: (redirectOptions: { href?: string }) => {
          if (!isUrlSafeForServerRequest(redirectOptions?.href)) throw new Error('URL points to a restricted address');
        },
      });
      const contentLength = response.headers['content-length'];

      return contentLength ? Number(contentLength) : null;
    } catch (error) {
      console.error(`[AutoImport] Could not read image size for ${url}:`, error?.message || error);

      return null;
    }
  }

  private async fetchImageSizesForColumns(
    records: Record<string, unknown>[],
    columns: ITemplateSchemaItem[]
  ): Promise<Map<string, number | null>> {
    const imageColumnKeys = columns
      .filter((column) => column.type === ColumnTypesEnum.IMAGE && column.maxImageSize)
      .map((column) => column.key);
    const sizeCache = new Map<string, number | null>();

    if (!imageColumnKeys.length) return sizeCache;

    const urls = new Set<string>();
    for (const record of records) {
      for (const key of imageColumnKeys) {
        const value = record[key];
        if (typeof value === 'string' && value) urls.add(value);
      }
    }

    const urlList = Array.from(urls);
    const concurrency = Math.min(IMAGE_URL_CHECK_CONCURRENCY, urlList.length);
    // each worker takes every concurrency-th URL, so at most `concurrency` HEAD requests run at once
    await Promise.all(
      Array.from({ length: concurrency }, async (_, worker) => {
        for (let index = worker; index < urlList.length; index += concurrency) {
          sizeCache.set(urlList[index], await this.getImageSizeInBytes(urlList[index]));
        }
      })
    );

    return sizeCache;
  }

  private validateRecordUsingColumnSchema(
    record: Record<string, unknown>,
    columns: ITemplateSchemaItem[],
    imageSizeCache: Map<string, number | null> = new Map()
  ): { isValid: boolean; errors: Record<string, string> } {
    enum ValidationTypesEnum {
      RANGE = 'range',
      LENGTH = 'length',
      UNIQUE_WITH = 'unique_with',
      DIGITS = 'digits',
    }
    const errors: Record<string, string> = {};
    let isValid = true;

    for (const column of columns) {
      const value = record[column.key];

      if (value === undefined && column.isRequired) {
        errors[column.key] = `${column.key} is required but has undefined value`;
        isValid = false;
        continue;
      }

      if (value === undefined && !column.isRequired) {
        continue;
      }

      if (column.isRequired && (value === null || value === '' || !value)) {
        errors[column.key] = `${column.key} is required`;
        isValid = false;
        continue;
      }

      if (value !== null && value !== '') {
        switch (column.type) {
          case ColumnTypesEnum.NUMBER:
            if (isNaN(Number(value))) {
              errors[column.key] = `${column.key} must be a valid number`;
              isValid = false;
            }
            break;
          case ColumnTypesEnum.DOUBLE:
            if (isNaN(Number(value)) || !Number.isFinite(Number(value))) {
              errors[column.key] = `${column.key} must be a valid decimal number`;
              isValid = false;
            }
            break;
          case ColumnTypesEnum.EMAIL:
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(String(value))) {
              errors[column.key] = `${column.key} must be a valid email address`;
              isValid = false;
            }
            break;
          case ColumnTypesEnum.DATE:
            if (isNaN(Date.parse(String(value)))) {
              errors[column.key] = `${column.key} must be a valid date`;
              isValid = false;
            }
            break;
          case ColumnTypesEnum.REGEX:
            if (column.regex && !new RegExp(column.regex).test(String(value))) {
              errors[column.key] = `${column.key} does not match required format`;
              isValid = false;
            }
            break;
          case ColumnTypesEnum.SELECT: {
            const selectedValues = Array.isArray(value) ? value : [value];
            const hasUnknownValue = selectedValues.some(
              (selectedValue) => !column?.selectValues?.includes(String(selectedValue))
            );
            if (column?.selectValues && hasUnknownValue) {
              errors[column?.key] = `${column?.key} must be one of: ${column?.selectValues?.join(', ')}`;
              isValid = false;
            }
            break;
          }
          case ColumnTypesEnum.IMAGE:
            const imageUrlRegex = /^https?:\/\/.+\.(jpg|jpeg|png|gif|bmp|webp|svg)$/i;
            if (!imageUrlRegex.test(String(value))) {
              errors[column.key] = `${column.key} must be a valid image URL`;
              isValid = false;
            } else if (column.maxImageSize) {
              const imageSizeBytes = imageSizeCache.get(String(value));
              const maxSizeBytes = column.maxImageSize * BYTES_PER_MB;
              if (imageSizeBytes === null || imageSizeBytes === undefined) {
                errors[column.key] = `${column.key} image size could not be verified`;
                isValid = false;
              } else if (imageSizeBytes > maxSizeBytes) {
                errors[column.key] = `${column.key} image exceeds maximum allowed size of ${column.maxImageSize} MB`;
                isValid = false;
              }
            }
            break;
        }
      }

      if (
        value !== undefined &&
        value !== null &&
        value !== '' &&
        column.validations &&
        column.validations.length > 0
      ) {
        for (const validation of column.validations) {
          switch (validation.validate) {
            case ValidationTypesEnum.RANGE:
              const numValue = Number(value);
              if (!isNaN(numValue)) {
                if (validation.min !== undefined && numValue < validation.min) {
                  errors[column.key] = `${column.key} must be at least ${validation.min}`;
                  isValid = false;
                }
                if (validation.max !== undefined && numValue > validation.max) {
                  errors[column.key] = `${column.key} must be at most ${validation.max}`;
                  isValid = false;
                }
              }
              break;
            case ValidationTypesEnum.LENGTH:
              const strValue = String(value);
              if (validation.min !== undefined && strValue.length < validation.min) {
                errors[column.key] = `${column.key} must be at least ${validation.min} characters long`;
                isValid = false;
              }
              if (validation.max !== undefined && strValue.length > validation.max) {
                errors[column.key] = `${column.key} must be at most ${validation.max} characters long`;
                isValid = false;
              }
              break;
            case ValidationTypesEnum.DIGITS:
              const digitStr = String(value).replace(/[^0-9]/g, '');
              if (validation.min !== undefined && digitStr.length < validation.min) {
                errors[column.key] = `${column.key} must have at least ${validation.min} digits`;
                isValid = false;
              }
              if (validation.max !== undefined && digitStr.length > validation.max) {
                errors[column.key] = `${column.key} must have at most ${validation.max} digits`;
                isValid = false;
              }
              break;
            case ValidationTypesEnum.UNIQUE_WITH:
              break;
          }
          if (!isValid) break;
        }
      }
    }

    return { isValid, errors };
  }
}
