import { Injectable } from '@nestjs/common';
import { ColumnRepository } from '@impler/dal';
import { CONSTANTS } from '@shared/constants';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';
import { SaveSampleFile } from '@shared/usecases';
import { UpdateCustomization } from 'app/template/usecases';
import { UpdateImageColumns } from '@shared/usecases';

@Injectable()
export class DeleteColumn {
  constructor(
    private saveSampleFile: SaveSampleFile,
    private columnRepository: ColumnRepository,
    private updateImageTemplates: UpdateImageColumns,
    private updateCustomization: UpdateCustomization
  ) {}

  async execute(_id: string) {
    const column = await this.columnRepository.delete({ _id });
    if (!column) {
      throw new DocumentNotFoundException('Column', _id);
    }

    const columns = await this.columnRepository.find(
      { _templateId: column._templateId },
      CONSTANTS.SAMPLE_FILE_COLUMN_FIELDS
    );
    await this.updateImageTemplates.execute(columns, column._templateId);
    await this.updateCustomization.execute({
      _templateId: column._templateId,
      data: { recordVariables: columns.map((columnItem) => columnItem.key), internal: true },
    });
    await this.saveSampleFile.execute(columns, column._templateId);

    return column;
  }
}
