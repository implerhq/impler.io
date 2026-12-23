import { Body, Controller, Get, Param, ParseArrayPipe, Post } from '@nestjs/common';
import { ApiTags, ApiSecurity, ApiOperation, ApiBody } from '@nestjs/swagger';
import { ACCESS_KEY_NAME, Defaults, ITemplateSchemaItem, UploadStatusEnum } from '@impler/shared';

import { NoFinanceAccess } from '@shared/framework/project-access.decorator';
import { validateNotFound } from '@shared/helpers/common.helper';
import { validateUploadStatus } from '@shared/helpers/upload.helpers';
import { GetUpload } from '@shared/usecases/get-upload/get-upload.usecase';
import { ValidateMongoId } from '@shared/validations/valid-mongo-id.validation';

import { UpdateMappingDto } from './dtos/update-columns.dto';
import { DoMapping, FinalizeUpload, UpdateMappings, ValidateMapping, ReanameFileHeadings } from './usecases';

@Controller('/mapping')
@ApiTags('Mappings')
@ApiSecurity(ACCESS_KEY_NAME)
@NoFinanceAccess()
export class MappingController {
  constructor(
    private getUpload: GetUpload,
    private doMapping: DoMapping,
    private finalizeUpload: FinalizeUpload,
    private updateMappings: UpdateMappings,
    private validateMapping: ValidateMapping,
    private renameFileHeadings: ReanameFileHeadings
  ) {}

  @Get(':uploadId')
  @ApiOperation({
    summary: 'Get mapping information for uploaded file',
  })
  async getMappingInformation(
    @Param('uploadId', ValidateMongoId) uploadId: string
  ): Promise<Partial<ITemplateSchemaItem>[]> {
    const uploadInformation = await this.getUpload.execute({
      uploadId,
      select: 'status headings customSchema',
    });

    // throw error if upload information not found
    validateNotFound(uploadInformation, 'upload');

    // Get mappings can be called only when file is uploaded or it's mapping in progress
    validateUploadStatus(uploadInformation.status as UploadStatusEnum, [
      UploadStatusEnum.UPLOADED,
      UploadStatusEnum.MAPPING,
    ]);

    if (uploadInformation.status === UploadStatusEnum.UPLOADED) {
      return this.doMapping.execute({
        headings: uploadInformation.headings,
        customSchema: uploadInformation.customSchema,
        _uploadId: uploadId,
      });
    }

    return JSON.parse(uploadInformation.customSchema);
  }

  @Post(':uploadId/finalize')
  @ApiOperation({
    summary: 'Finalize mappings for upload',
  })
  @ApiBody({ type: [UpdateMappingDto] })
  async finalizeMappings(
    @Param('uploadId', ValidateMongoId) _uploadId: string,
    @Body(new ParseArrayPipe({ items: UpdateMappingDto, optional: true })) body: UpdateMappingDto[]
  ) {
    const uploadInformation = await this.getUpload.execute({
      uploadId: _uploadId,
      select: 'status customSchema headings',
    });

    // throw error if upload information not found
    validateNotFound(uploadInformation, 'upload');

    // Finalize mapping can only be called after the mapping has been completed
    validateUploadStatus(uploadInformation.status as UploadStatusEnum, [UploadStatusEnum.MAPPING]);

    // the upload read above is reused for validation, the mapping update and the heading rename
    const templateSchema: ITemplateSchemaItem[] = JSON.parse(uploadInformation.customSchema);

    // validate mapping data
    this.validateMapping.execute({ command: body, columns: templateSchema, headings: uploadInformation.headings });

    // save mapping
    if (Array.isArray(body) && body.length > Defaults.ZERO) {
      const mappingByKey = new Map(body.map((item) => [item.key, item]));
      templateSchema.forEach((schemaItem: ITemplateSchemaItem, index: number) => {
        const foundColumn = mappingByKey.get(schemaItem.key);
        if (foundColumn) {
          templateSchema[index].columnHeading = foundColumn.columnHeading;
        }
      });
      await this.updateMappings.execute(templateSchema, _uploadId);
    }

    const { headings } = this.renameFileHeadings.execute({
      headings: uploadInformation.headings,
      templateColumnItems: templateSchema,
    });

    // update mapping status
    return this.finalizeUpload.execute(_uploadId, headings);
  }
}
