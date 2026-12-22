import { CommonRepository } from '@impler/dal';
import { ArgumentMetadata, BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

import { APIMessages } from '../constants';

@Injectable()
export class ValidateMongoId implements PipeTransform<string> {
  private commonRepository: CommonRepository;
  constructor() {
    this.commonRepository = new CommonRepository();
  }

  transform(value: string, metadata?: ArgumentMetadata): string {
    if (value && this.commonRepository.validMongoId(value)) {
      return value;
    }
    // Same 400 as before, now saying which parameter was wrong, e.g. "uploadId is not a valid id"
    throw new BadRequestException(`${metadata?.data || 'id'} ${APIMessages.INVALID_ID}`);
  }
}
