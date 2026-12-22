import { Injectable } from '@nestjs/common';

import { APIMessages } from '@shared/constants';
import { PaymentAPIService } from '@impler/services';
import { UpdateImageColumns, SaveSampleFile } from '@shared/usecases';
import { BILLABLEMETRIC_CODE_ENUM, ColumnTypesEnum, DEFAULT_MAX_IMAGE_SIZE_MB } from '@impler/shared';
import {
  ColumnEntity,
  ColumnRepository,
  CustomizationRepository,
  TemplateEntity,
  TemplateRepository,
} from '@impler/dal';
import { AddColumnCommand } from 'app/column/commands/add-column.command';
import { UniqueColumnException } from '@shared/exceptions/unique-column.exception';
import { UpdateCustomization } from '../update-customization/update-customization.usecase';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

@Injectable()
export class UpdateTemplateColumns {
  constructor(
    private saveSampleFile: SaveSampleFile,
    private columnRepository: ColumnRepository,
    private paymentAPIService: PaymentAPIService,
    private templateRepository: TemplateRepository,
    private updateImageTemplates: UpdateImageColumns,
    private updateCustomization: UpdateCustomization,
    private customizationRepository: CustomizationRepository
  ) {}

  async execute({
    userColumns,
    _templateId,
    email,
    template,
  }: {
    userColumns: AddColumnCommand[];
    _templateId: string;
    email?: string;
    template?: Pick<TemplateEntity, 'destination'>;
  }) {
    await this.checkSchema(userColumns, email);

    const userInitialColumns: ColumnEntity[] = await this.columnRepository.find(
      { _templateId },
      'key isRequired isUnique selectValues dateFormats validations maxImageSize'
    );
    await this.columnRepository.deleteMany({ _templateId });
    userColumns.forEach((column, index) => {
      const existingUserColumns = userInitialColumns.find((col: ColumnEntity) => col.key === column.key);

      column.sequence = index;
      column.dateFormats = column.dateFormats?.map((format) => format.toUpperCase()) || [];
      column.isRequired = existingUserColumns?.isRequired || column.isRequired || false;
      column.isUnique = existingUserColumns?.isUnique || column.isUnique || false;
      column.selectValues = column.selectValues || existingUserColumns?.selectValues || [];
      column.dateFormats = existingUserColumns?.dateFormats || column.dateFormats || [];
      column.validations = existingUserColumns?.validations || column.validations || [];
      // keep the saved image limit like the other settings above; non-image columns store null
      column.maxImageSize =
        column.type === ColumnTypesEnum.IMAGE
          ? column.maxImageSize || existingUserColumns?.maxImageSize || DEFAULT_MAX_IMAGE_SIZE_MB
          : null;
    });
    const columns = await this.columnRepository.createMany(userColumns);
    await this.saveSampleFile.execute(columns, _templateId);
    await this.updateImageTemplates.execute(columns, _templateId);

    const customization = await this.customizationRepository.findOne(
      { _templateId },
      'isRecordFormatUpdated isCombinedFormatUpdated'
    );
    if (customization && !customization.isRecordFormatUpdated && !customization.isCombinedFormatUpdated) {
      // the caller that already read the template passes it, so it is not read again
      const destinationTemplate = template || (await this.templateRepository.findById(_templateId, 'destination'));
      await this.updateCustomization.createOrReset(_templateId, {
        recordVariables: this.listRecordVariables(userColumns),
        destination: destinationTemplate.destination,
        customization,
      });
    }

    return columns;
  }

  listRecordVariables(data: AddColumnCommand[]): string[] {
    return data.map((column) => column.key);
  }

  async checkSchema(userColumns: AddColumnCommand[], email: string) {
    const seenKeys = new Set();
    const duplicateKeys = new Set();
    for (const column of userColumns) {
      const normalizedKey = column.key?.toLowerCase();
      if (seenKeys.has(normalizedKey)) duplicateKeys.add(column.key);
      seenKeys.add(normalizedKey);
    }
    if (duplicateKeys.size) {
      const duplicateKeysList = [...duplicateKeys].map((key) => `"${key}"`).join(', ');
      throw new UniqueColumnException(
        `${APIMessages.COLUMN_KEY_TAKEN} Duplicate ${
          duplicateKeys.size > 1 ? 'keys' : 'key'
        } found: ${duplicateKeysList}.`
      );
    }

    const hasImageColumns = userColumns.some((column) => column.type === ColumnTypesEnum.IMAGE);
    const hasValidations = userColumns.some(
      (column) => Array.isArray(column.validations) && column.validations.length > 0
    );

    if (hasImageColumns && email) {
      const imageImportAvailable = await this.paymentAPIService.checkEvent({
        email,
        billableMetricCode: BILLABLEMETRIC_CODE_ENUM.IMAGE_IMPORT,
      });

      if (!imageImportAvailable) {
        throw new DocumentNotFoundException(
          'Schema',
          BILLABLEMETRIC_CODE_ENUM.IMAGE_IMPORT,
          APIMessages.FEATURE_UNAVAILABLE.IMAGE_IMPORT
        );
      }
    }
    if (hasValidations && email) {
      const validationsAvailable = await this.paymentAPIService.checkEvent({
        email,
        billableMetricCode: BILLABLEMETRIC_CODE_ENUM.ADVANCED_VALIDATORS,
      });

      if (!validationsAvailable) {
        throw new DocumentNotFoundException(
          'Schema',
          BILLABLEMETRIC_CODE_ENUM.ADVANCED_VALIDATORS,
          APIMessages.FEATURE_UNAVAILABLE.ADVANCED_VALIDATIONS
        );
      }
    }
  }
}
