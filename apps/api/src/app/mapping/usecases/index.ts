import { DoMapping } from './do-mapping/do-mapping.usecase';
import { UpdateMappings } from './update-mappings/update-mappings.usecase';
import { FinalizeUpload } from './finalize-upload/finalize-upload.usecase';
import { GetUpload } from '@shared/usecases/get-upload/get-upload.usecase';
import { ValidateMapping } from './validate-mapping/validate-mapping.usecase';
import { ReanameFileHeadings } from './rename-file-headings/rename-file-headings.usecase';

import { DoMappingCommand } from './do-mapping/do-mapping.command';
import { ValidateMappingCommand } from './validate-mapping/validate-mapping.command';
import { PaymentAPIService } from '@impler/services';

export const USE_CASES = [
  DoMapping,
  UpdateMappings,
  FinalizeUpload,
  ValidateMapping,
  ReanameFileHeadings,
  GetUpload,
  PaymentAPIService,
  //
];

export {
  DoMapping,
  ValidateMapping,
  UpdateMappings,
  FinalizeUpload,
  ReanameFileHeadings,
  GetUpload,
  PaymentAPIService,
};

export { DoMappingCommand, ValidateMappingCommand };
