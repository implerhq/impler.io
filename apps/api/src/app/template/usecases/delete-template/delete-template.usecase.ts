import { Injectable, NotFoundException } from '@nestjs/common';
import { TemplateRepository } from '@impler/dal';

@Injectable()
export class DeleteTemplate {
  constructor(private templateRepository: TemplateRepository) {}

  async execute(id: string, _projectId: string) {
    // Delete is scoped by the user's project (IDOR protection); nothing deleted means not found or not theirs
    const template = await this.templateRepository.delete({ _id: id, _projectId });
    if (!template) {
      throw new NotFoundException('Template not found or does not belong to this project');
    }

    return template;
  }
}
