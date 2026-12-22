import { validate } from 'class-validator';
import { plainToClass } from 'class-transformer';
import { Injectable, HttpStatus, HttpException, UnauthorizedException, BadRequestException } from '@nestjs/common';

import { APIMessages } from '@shared/constants';
import { SchemaDto } from 'app/common/dtos/Schema.dto';
import { PaymentAPIService } from '@impler/services';
import { ValidRequestCommand } from './valid-request.command';
import { ProjectEntity, ProjectRepository, TemplateRepository, UserRepository } from '@impler/dal';
import { UniqueColumnException } from '@shared/exceptions/unique-column.exception';
import { BILLABLEMETRIC_CODE_ENUM, ColumnTypesEnum } from '@impler/shared';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

@Injectable()
export class ValidRequest {
  constructor(
    private projectRepository: ProjectRepository,
    private templateRepository: TemplateRepository,
    private paymentAPIService: PaymentAPIService,
    private userRepository: UserRepository
  ) {}

  async execute(command: ValidRequestCommand): Promise<{ success: boolean }> {
    try {
      // The project is read once: its existence here, its owner later when a paid feature is checked
      let project: ProjectEntity;
      if (command.projectId) {
        project = await this.projectRepository.findById(command.projectId, '_userId');

        if (!project) {
          throw new DocumentNotFoundException('Project', command.projectId, APIMessages.INCORRECT_KEYS_FOUND);
        }
      }

      if (command.templateId) {
        const templateCount = await this.templateRepository.count({
          _id: command.templateId,
          _projectId: command.projectId,
        });

        if (!templateCount) {
          throw new DocumentNotFoundException('Template', command.templateId, APIMessages.INCORRECT_KEYS_FOUND);
        }
      }

      if (command.schema) {
        let parsedSchema: SchemaDto[] = command.schema as unknown as SchemaDto[];
        if (typeof command.schema === 'string') {
          try {
            parsedSchema = JSON.parse(command.schema);
          } catch (parseError) {
            // Text that is not JSON is a client error (400), not a server crash
            throw new BadRequestException(APIMessages.INVALID_SCHEMA_INPUT);
          }
        }

        const errors: string[] = [];
        const isColumnArray =
          Array.isArray(parsedSchema) && parsedSchema.every((item) => !!item && typeof item === 'object');
        if (!isColumnArray) {
          throw new DocumentNotFoundException('Schema', command.schema, APIMessages.INVALID_SCHEMA_INPUT);
        }

        const seenKeys = new Set();
        const duplicateKeys = new Set();
        for (const item of parsedSchema) {
          const normalizedKey = item?.key?.toLowerCase();
          if (seenKeys.has(normalizedKey)) duplicateKeys.add(item?.key);
          seenKeys.add(normalizedKey);
        }
        if (duplicateKeys.size) {
          const duplicateKeysList = [...duplicateKeys].map((key) => `"${key}"`).join(', ');
          throw new UniqueColumnException(
            `${APIMessages.COLUMN_KEY_DUPLICATED} Duplicate ${
              duplicateKeys.size > 1 ? 'keys' : 'key'
            } found: ${duplicateKeysList}.`
          );
        }

        for (const item of parsedSchema) {
          const columnDto = plainToClass(SchemaDto, item);
          const validationErrors = await validate(columnDto);

          // eslint-disable-next-line no-magic-numbers
          if (validationErrors.length > 0) {
            errors.push(
              `Schema Error : ${validationErrors
                .map((err) => {
                  return Object.values(err?.constraints ?? {});
                })
                .join(', ')}`
            );

            throw new DocumentNotFoundException('Schema', command.schema, errors.toString());
          }
        }

        const hasImageColumns = parsedSchema.some((column) => column?.type === ColumnTypesEnum.IMAGE);
        const hasValidations = parsedSchema.some(
          (column) => Array.isArray(column?.validations) && column.validations.length > 0
        );
        let email: string;
        if (hasImageColumns || hasValidations) {
          const projectOwner = await this.userRepository.findById(project?._userId, 'email');
          email = projectOwner?.email;
        }
        if (hasImageColumns && email) {
          const imageImportAvailable = await this.paymentAPIService.checkEvent({
            email,
            billableMetricCode: BILLABLEMETRIC_CODE_ENUM.IMAGE_IMPORT,
          });

          if (!imageImportAvailable) {
            throw new DocumentNotFoundException('Schema', command.schema, APIMessages.FEATURE_UNAVAILABLE.IMAGE_IMPORT);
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
              command.schema,
              APIMessages.FEATURE_UNAVAILABLE.ADVANCED_VALIDATIONS
            );
          }
        }
      }

      return { success: true };
    } catch (error) {
      if (error instanceof UniqueColumnException) {
        throw new HttpException(
          {
            message: error.message,
            errorCode: error.getStatus(),
          },
          HttpStatus.UNPROCESSABLE_ENTITY
        );
      }

      if (error instanceof DocumentNotFoundException) {
        throw new HttpException(
          {
            message: error.message,
            errorCode: error.getStatus(),
          },
          HttpStatus.NOT_FOUND
        );
      }

      if (error instanceof UnauthorizedException) {
        throw new HttpException(
          {
            message: APIMessages.INVALID_AUTH_TOKEN,
            errorCode: error.getStatus(),
          },
          HttpStatus.NOT_FOUND
        );
      }

      if (error instanceof BadRequestException) {
        throw new HttpException(
          {
            message: error.message,
            errorCode: error.getStatus(),
          },
          HttpStatus.BAD_REQUEST
        );
      }

      throw new HttpException('Internal Server Error', HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }
}
