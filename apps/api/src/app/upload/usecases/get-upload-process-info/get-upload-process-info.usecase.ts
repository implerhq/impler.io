import { UploadRepository } from '@impler/dal';
import { Injectable } from '@nestjs/common';

@Injectable()
export class GetUploadProcessInformation {
  constructor(private uploadRepository: UploadRepository) {}

  async execute(uploadId: string, options: { select?: string; fileSelect?: string | false } = {}) {
    return await this.uploadRepository.getUploadProcessInformation(uploadId, options);
  }
}
