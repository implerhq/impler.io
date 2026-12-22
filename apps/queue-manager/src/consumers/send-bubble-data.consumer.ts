import {
  FileEncodingsEnum,
  SendBubbleData,
  UploadStatusEnum,
  QueuesEnum,
  SendBubbleCachedData,
  ITemplateSchemaItem,
  replaceVariablesInObject,
  StatusEnum,
  EMAIL_SUBJECT,
} from '@impler/shared';

import { EmailService, FileNameService, StorageService } from '@impler/services';
import {
  UploadRepository,
  WebhookLogEntity,
  WebhookLogRepository,
  BubbleDestinationRepository,
  TemplateRepository,
} from '@impler/dal';

import { BaseConsumer } from './base.consumer';
import { publishToQueue } from '../bootstrap';
import { getEmailServiceClass, getStorageServiceClass } from '../helpers/services.helper';
import { IBaseSendDataParameters } from '../types/file-processing.types';

const MIN_LIMIT = 0;
const DEFAULT_PAGE = 1;

export class SendBubbleDataConsumer extends BaseConsumer {
  private fileNameService: FileNameService = new FileNameService();
  private uploadRepository: UploadRepository = new UploadRepository();
  private templateRepository: TemplateRepository = new TemplateRepository();
  private webhookLogRepository: WebhookLogRepository = new WebhookLogRepository();
  private bubbleDestinationRepository: BubbleDestinationRepository = new BubbleDestinationRepository();
  private storageService: StorageService = getStorageServiceClass();
  private emailService: EmailService = getEmailServiceClass();

  async message(message: { content: string }) {
    const data = JSON.parse(message.content) as SendBubbleData;
    const uploadId = data.uploadId;
    // A terminated import must stop sending the chunks still queued for it.
    if (data.cache) {
      const upload = await this.uploadRepository.findById(uploadId, 'status');
      if (upload?.status === UploadStatusEnum.TERMINATED) return;
    }
    const cachedData = data.cache || (await this.getInitialCachedData(uploadId));

    if (cachedData && cachedData.bubbleAppUrl) {
      // Get valid data information
      let allDataJson: null | any[] = null;
      if (cachedData.allDataFilePath) {
        const allDataContent = await this.storageService.getFileContent(
          cachedData.allDataFilePath,
          FileEncodingsEnum.JSON
        );
        allDataJson = JSON.parse(allDataContent);
      }
      if (!(Array.isArray(allDataJson) && allDataJson.length > 0)) return;
      const { sendData, page } = this.buildSendData({
        data: allDataJson,
        recordFormat: cachedData.recordFormat,
        page: cachedData.page || DEFAULT_PAGE,
        chunkSize: cachedData.chunkSize,
        defaultValues: cachedData.defaultValues,
      });

      const response = await this.makeApiCall({
        data: sendData,
        uploadId,
        page,
        method: 'POST',
        url: cachedData.bubbleAppUrl + '/bulk',
        headers: {
          Authorization: `Bearer ${cachedData.apiPrivateKey}`,
          'Content-Type': 'text/plain',
        },
      });
      await this.makeResponseEntry(
        response,
        { bubbleAppUrl: cachedData.bubbleAppUrl },
        cachedData.name,
        cachedData.email
      );

      const nextPageNumber = this.getNextPageNumber({
        currentPage: page,
        totalRecords: allDataJson.length,
        chunkSize: cachedData.chunkSize,
      });

      if (nextPageNumber) {
        // Make next call
        publishToQueue(QueuesEnum.SEND_BUBBLE_DATA, {
          uploadId,
          cache: {
            ...cachedData,
            page: nextPageNumber,
          },
        });
      } else {
        // Processing is done
        this.finalizeUpload(uploadId);
      }
    }
  }

  private buildSendData({
    data,
    page = DEFAULT_PAGE,
    chunkSize,
    defaultValues,
    recordFormat,
  }: IBaseSendDataParameters): {
    sendData: string;
    page: number;
  } {
    const defaultValuesObj = JSON.parse(defaultValues);
    let slicedData = data.slice(
      Math.max((page - DEFAULT_PAGE) * chunkSize, MIN_LIMIT),
      Math.min(page * chunkSize, data.length)
    );
    if (recordFormat)
      slicedData = slicedData.map((obj) =>
        replaceVariablesInObject(JSON.parse(recordFormat), obj.record, defaultValuesObj)
      );
    else slicedData = slicedData.map((obj) => obj.record);
    slicedData = slicedData.map((obj) => JSON.stringify(obj));

    return {
      sendData: slicedData.join('\n'),
      page,
    };
  }

  private async getInitialCachedData(_uploadId: string): Promise<SendBubbleCachedData> {
    // Get Upload Information
    const uploadata = await this.uploadRepository.getUploadProcessInformation(_uploadId, {
      select: '_allDataFileId status _templateId customSchema extra customRecordFormat',
      fileSelect: false,
    });
    if (uploadata?._allDataFileId || uploadata?.status === UploadStatusEnum.TERMINATED) return null;

    // Get template information
    const templateData = await this.templateRepository.findById(uploadata._templateId, 'name _projectId');

    const userEmail = await this.uploadRepository.getUserEmailFromProjectId(templateData?._projectId);

    const bubbleDestination = await this.bubbleDestinationRepository.findOne(
      { _templateId: uploadata._templateId },
      'bubbleAppUrl apiPrivateKey'
    );
    if (!bubbleDestination) return null;

    const bubbleAppUrl = bubbleDestination.bubbleAppUrl;

    // If still no URL, return null as we can't proceed without a valid URL
    if (!bubbleAppUrl) {
      return null;
    }

    const defaultValueObj = {};
    const customSchema = JSON.parse(uploadata.customSchema) as ITemplateSchemaItem;
    if (Array.isArray(customSchema)) {
      customSchema.forEach((item) => {
        if (item.defaultValue) defaultValueObj[item.key] = item.defaultValue;
      });
    }
    if (uploadata.extra) {
      try {
        // precaution to only proceed if "extra" is object
        const extra = JSON.parse(uploadata.extra);
        Object.keys(extra).forEach((extraObjKey) => {
          defaultValueObj[`extra.${extraObjKey}`] = extra[extraObjKey];
        });
        /*
         * if (uploadata.customRecordFormat && uploadata.customRecordFormat.includes('{{extra.uploadId}}')) {
         *   defaultValueObj['extra.uploadId'] = _uploadId;
         * }
         */

        /*
         * if (uploadata.customRecordFormat && uploadata.customRecordFormat.includes('{{extra.userId}}')) {
         *   defaultValueObj['extra.userId'] = await this.uploadRepository.getUserIdFromUploadId(_uploadId);
         * }
         */
      } catch (error) {}
    }

    return {
      page: 1,
      bubbleAppUrl,
      chunkSize: 500,
      email: userEmail,
      name: templateData.name,
      _templateId: uploadata._templateId,
      recordFormat: uploadata.customRecordFormat,
      defaultValues: JSON.stringify(defaultValueObj),
      apiPrivateKey: bubbleDestination.apiPrivateKey,
      allDataFilePath: this.fileNameService.getAllJsonDataFilePath(_uploadId),
    };
  }

  private async makeResponseEntry(
    data: Partial<WebhookLogEntity>,
    bubbleData: { bubbleAppUrl: string },
    importName: string,
    userEmail: string
  ) {
    if (data.status === StatusEnum.FAILED) {
      const emailContents = this.emailService.getEmailContent({
        type: 'ERROR_SENDING_BUBBLE_DATA',
        data: {
          error: JSON.stringify(data.error, null, 2)?.replace(/\\+"/g, '"') ?? 'Error while sending data to Bubble',
          importName,
          time: data.callDate.toString(),
          bubbleAppUrl: bubbleData.bubbleAppUrl,
          importId: data._uploadId,
        },
      });

      await this.emailService.sendEmail({
        to: userEmail,
        subject: `${EMAIL_SUBJECT.ERROR_SENDING_BUBBLE_DATA} ${importName}`,
        html: emailContents,
        from: process.env.ALERT_EMAIL_FROM,
        senderName: process.env.EMAIL_FROM_NAME,
      });
    }

    return await this.webhookLogRepository.create(data);
  }

  private async finalizeUpload(uploadId: string) {
    return await this.uploadRepository.update({ _id: uploadId }, { status: UploadStatusEnum.COMPLETED });
  }
}
