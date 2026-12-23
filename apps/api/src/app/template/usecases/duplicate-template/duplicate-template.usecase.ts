import { Injectable } from '@nestjs/common';
import {
  TemplateRepository,
  CustomizationRepository,
  ColumnRepository,
  ValidatorRepository,
  WebhookDestinationRepository,
  BubbleDestinationRepository,
} from '@impler/dal';
import { DestinationsEnum } from '@impler/shared';
import { validateNotFound } from '@shared/helpers/common.helper';
import { DuplicateTemplateCommand } from './duplicate-template.command';
import { SaveSampleFile } from '@shared/usecases';

@Injectable()
export class DuplicateTemplate {
  constructor(
    private saveSampleFile: SaveSampleFile,
    private columnRepository: ColumnRepository,
    private templateRepository: TemplateRepository,
    private validatorRepository: ValidatorRepository,
    private customizationRepository: CustomizationRepository,
    private buubleIoDestinationRepository: BubbleDestinationRepository,
    private webhookDestinationRepository: WebhookDestinationRepository
  ) {}

  async execute(_templateId: string, command: DuplicateTemplateCommand) {
    const templateData = await this.templateRepository.findById(_templateId, 'name destination imageColumns');

    validateNotFound(templateData, 'template');

    const copiesColumns = command.duplicateColumns && templateData.destination !== DestinationsEnum.BUBBLEIO;
    // RT-5: the copy keeps the destination it gets a webhook/bubble row for, and the image columns it gets columns for
    const newTemplate = await this.templateRepository.create({
      name: command.name,
      _projectId: command._projectId,
      ...(command.duplicateDestination && templateData?.destination ? { destination: templateData.destination } : {}),
      ...(copiesColumns ? { imageColumns: templateData?.imageColumns || [] } : {}),
    });

    if (command.duplicateDestination) {
      if (templateData.destination === DestinationsEnum.WEBHOOK) {
        const webhookDestination = await this.webhookDestinationRepository.findOne(
          { _templateId },
          '-_id callbackUrl authHeaderName chunkSize retryInterval retryCount'
        );
        await this.webhookDestinationRepository.create({
          _templateId: newTemplate._id,
          ...webhookDestination,
        });
      } else if (templateData.destination === DestinationsEnum.BUBBLEIO) {
        const bubbleDestination = await this.buubleIoDestinationRepository.findOne(
          { _templateId },
          '-_id bubbleAppUrl apiPrivateKey'
        );
        await this.buubleIoDestinationRepository.create({
          _templateId: newTemplate._id,
          ...bubbleDestination,
        });
      }
    }

    if (copiesColumns) {
      const columns = await this.columnRepository.find(
        {
          _templateId,
        },
        // eslint-disable-next-line max-len
        '-_id name key alternateKeys isRequired isUnique isFrozen type regex regexDescription selectValues dateFormats sequence defaultValue allowMultiSelect delimiter description validations maxImageSize'
      );

      await this.columnRepository.createMany(
        columns.map((column) => {
          return {
            ...column,
            _templateId: newTemplate._id,
          };
        })
      );

      await this.saveSampleFile.execute(columns, newTemplate._id);
    }

    if (command.duplicateOutput) {
      const validation = await this.customizationRepository.findOne(
        {
          _templateId,
        },
        // eslint-disable-next-line max-len
        '-_id recordVariables chunkVariables recordFormat chunkFormat combinedFormat isRecordFormatUpdated isChunkFormatUpdated isCombinedFormatUpdated'
      );

      await this.customizationRepository.create({
        _templateId: newTemplate._id,
        ...validation,
      });
    }

    if (command.duplicateValidations) {
      const validator = await this.validatorRepository.findOne({ _templateId }, '-_id onBatchInitialize');
      await this.validatorRepository.create({
        _templateId: newTemplate._id,
        ...validator,
      });
    }

    return newTemplate;
  }
}
