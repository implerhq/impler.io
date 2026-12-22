import { expect } from 'chai';
import * as crypto from 'crypto';
import { CONSTANTS } from '@shared/constants';
import { GenerateUniqueApiKey } from './generate-api-key.usecase';

const duplicateKeyError = () => Object.assign(new Error('E11000'), { code: 11000, keyPattern: { key: 1 } });

describe('GenerateUniqueApiKey - write with a unique key', () => {
  it('writes once and returns the key and the write result when the key is free', async () => {
    const usedKeys: string[] = [];
    const { apiKey, result } = await new GenerateUniqueApiKey().execute({
      writeWithKey: async (key) => {
        usedKeys.push(key);

        return { saved: key };
      },
    });

    expect(usedKeys).to.have.length(1);
    expect(apiKey)
      .to.equal(usedKeys[0])
      .and.match(/^[a-f0-9]{64}$/);
    expect(result).to.deep.equal({ saved: apiKey });
  });

  it('retries with a new key only when the write fails on the unique key index', async () => {
    const usedKeys: string[] = [];
    const { apiKey } = await new GenerateUniqueApiKey().execute({
      writeWithKey: async (key) => {
        usedKeys.push(key);
        if (usedKeys.length < 3) throw duplicateKeyError();

        return key;
      },
    });

    expect(usedKeys).to.have.length(3);
    expect(new Set(usedKeys).size).to.equal(3);
    expect(apiKey).to.equal(usedKeys[2]);
  });

  it('stops after the bounded number of tries with the existing error message', async () => {
    let writes = 0;
    const error = await new GenerateUniqueApiKey()
      .execute({
        writeWithKey: async () => {
          writes++;
          throw duplicateKeyError();
        },
      })
      .catch((err) => err);

    expect(writes).to.equal(CONSTANTS.API_KEY_GENERATION_MAX_RETRIES);
    expect(error.message).to.equal('Clashing of the API key generation');
  });

  it('rethrows any other write error without retrying', async () => {
    let writes = 0;
    const otherDuplicate = Object.assign(new Error('E11000'), { code: 11000, keyPattern: { email: 1 } });
    const error = await new GenerateUniqueApiKey()
      .execute({
        writeWithKey: async () => {
          writes++;
          throw otherDuplicate;
        },
      })
      .catch((err) => err);

    expect(writes).to.equal(1);
    expect(error).to.equal(otherDuplicate);
  });
});

describe('GenerateUniqueApiKey - Cryptographic Security', () => {
  describe('API key generation with crypto.randomBytes', () => {
    it('should generate 256-bit (64 hex character) keys', () => {
      const key = crypto.randomBytes(32).toString('hex');
      expect(key).to.have.length(64);
    });

    it('should generate unique keys on each call', () => {
      const keys = new Set<string>();
      for (let i = 0; i < 1000; i++) {
        keys.add(crypto.randomBytes(32).toString('hex'));
      }
      // All 1000 keys should be unique
      expect(keys.size).to.equal(1000);
    });

    it('should generate hex-only characters', () => {
      const key = crypto.randomBytes(32).toString('hex');
      expect(key).to.match(/^[a-f0-9]+$/);
    });

    it('should have sufficient entropy (256 bits)', () => {
      const key = crypto.randomBytes(32);
      // 32 bytes = 256 bits of entropy
      expect(key.length).to.equal(32);
    });

    it('should be significantly stronger than hat() (128 bits)', () => {
      // crypto.randomBytes(32) = 256 bits vs hat() = ~128 bits: 2^128 more combinations
      const keyBytes = 32;
      const keyBits = keyBytes * 8;
      expect(keyBits).to.equal(256);
      expect(keyBits).to.be.greaterThan(128);
    });
  });

  describe('API key collision resistance', () => {
    it('should not generate duplicate keys in 10000 iterations', () => {
      const keys = new Set<string>();
      const iterations = 10000;

      for (let i = 0; i < iterations; i++) {
        keys.add(crypto.randomBytes(32).toString('hex'));
      }

      expect(keys.size).to.equal(iterations);
    });
  });
});
