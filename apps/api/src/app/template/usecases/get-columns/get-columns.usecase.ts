import { Injectable } from '@nestjs/common';
import { ColumnRepository } from '@impler/dal';

@Injectable()
export class GetTemplateColumns {
  constructor(private columnRepository: ColumnRepository) {}

  async execute(_templateId: string) {
    const columns = await this.columnRepository.find(
      { _templateId },
      // eslint-disable-next-line max-len
      '_id name key description type alternateKeys isRequired isUnique isFrozen selectValues regex regexDescription dateFormats defaultValue sequence allowMultiSelect delimiter validations maxImageSize',
      { sort: { sequence: 1 } }
    );

    // Frozen first, then sequence; a missing isFrozen counts as false (Mongo put a new false column above missing ones)
    return [...columns.filter((column) => column?.isFrozen), ...columns.filter((column) => !column?.isFrozen)];
  }
}
