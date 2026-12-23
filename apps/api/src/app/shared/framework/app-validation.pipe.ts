import { HttpException, ValidationError, ValidationPipe } from '@nestjs/common';

import { CONSTANTS } from '../constants';

// Nest's ValidationPipe with the same 400 body; only "<field> should not be null or undefined" reads "<field> is required"
export class AppValidationPipe extends ValidationPipe {
  createExceptionFactory() {
    const defaultFactory = super.createExceptionFactory();

    return (validationErrors: ValidationError[] = []) => {
      const exception = defaultFactory(validationErrors);
      const body = exception instanceof HttpException ? exception.getResponse() : null;
      if (body && typeof body === 'object' && Array.isArray((body as { message?: unknown }).message)) {
        const response = body as { message: unknown[] };
        response.message = response.message.map((message) =>
          typeof message === 'string'
            ? message.replace(CONSTANTS.VALIDATION_MISSING_TEXT, CONSTANTS.VALIDATION_REQUIRED_TEXT)
            : message
        );
      }

      return exception;
    };
  }
}
