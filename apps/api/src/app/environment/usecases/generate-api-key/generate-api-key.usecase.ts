import * as crypto from 'crypto';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { CONSTANTS, VARIABLES } from '@shared/constants';

@Injectable()
export class GenerateUniqueApiKey {
  // environment.key is unique-indexed, so the write itself rejects a used key; only then is a new key tried
  async execute<T>({ writeWithKey }: { writeWithKey: (apiKey: string) => Promise<T> }) {
    for (let attempt = VARIABLES.ONE; attempt <= CONSTANTS.API_KEY_GENERATION_MAX_RETRIES; attempt++) {
      const apiKey = this.generateApiKey();
      try {
        const result = await writeWithKey(apiKey);

        return { apiKey, result };
      } catch (error) {
        if (!this.isDuplicateApiKeyError(error)) throw error;
      }
    }

    const errorMessage = 'Clashing of the API key generation';
    throw new InternalServerErrorException(new Error(errorMessage), errorMessage);
  }

  private isDuplicateApiKeyError(error: { code?: number; keyPattern?: Record<string, unknown> }) {
    const isDuplicateKey = error?.code === CONSTANTS.MONGO_DUPLICATE_KEY_ERROR_CODE;

    return isDuplicateKey && !!error?.keyPattern?.key;
  }

  /**
   * Generates a cryptographically secure API key with 256-bit entropy.
   * Replaces the deprecated `hat` library with Node.js native crypto.
   */
  private generateApiKey(): string {
    return crypto.randomBytes(32).toString('hex');
  }
}
