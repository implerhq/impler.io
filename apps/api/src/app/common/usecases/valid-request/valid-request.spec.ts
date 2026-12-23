import { expect } from 'chai';
import { HttpStatus } from '@nestjs/common';
import { APIMessages } from '@shared/constants';
import { ValidRequest } from './valid-request.usecase';
import { ValidateMongoId } from '@shared/validations/valid-mongo-id.validation';

function createValidRequest({ project = { _userId: 'u1' } }: { project?: unknown } = {}) {
  const calls = { project: [], user: [] };
  const projectRepository = {
    findById: async (...args) => {
      calls.project.push(args);

      return project;
    },
  };
  const userRepository = {
    findById: async (...args) => {
      calls.user.push(args);

      return { email: 'owner@x.io' };
    },
  };
  const paymentAPIService = { checkEvent: async () => true };

  return {
    calls,
    validRequest: new ValidRequest(
      projectRepository as any,
      {} as any,
      paymentAPIService as any,
      userRepository as any
    ),
  };
}

describe('ValidRequest - one project read, clear errors', () => {
  it('returns 400 with the schema message for a schema that is not JSON (was a 500)', async () => {
    const { validRequest } = createValidRequest();
    const error = await validRequest.execute({ projectId: 'p1', schema: '[{bad json' }).catch((err) => err);

    expect(error.getStatus()).to.equal(HttpStatus.BAD_REQUEST);
    expect(error.getResponse().message).to.equal(APIMessages.INVALID_SCHEMA_INPUT);
  });

  it('keeps the 404 for JSON that is not an array, with the same text', async () => {
    const { validRequest } = createValidRequest();
    const error = await validRequest.execute({ projectId: 'p1', schema: '{"key":"a"}' }).catch((err) => err);

    expect(error.getStatus()).to.equal(HttpStatus.NOT_FOUND);
    expect(error.getResponse().message).to.equal(
      'Invalid schema input. An array of schema object columns is expected.'
    );
  });

  for (const schema of ['[null]', '[1]', '["a"]', '[{"key":"a","name":"A","type":"String"},null]']) {
    it(`gives the schema 404, not a 500, for non-object items: ${schema}`, async () => {
      const { validRequest } = createValidRequest();
      const error = await validRequest.execute({ projectId: 'p1', schema }).catch((err) => err);

      expect(error.getStatus()).to.equal(HttpStatus.NOT_FOUND);
      expect(error.getResponse().message).to.equal(APIMessages.INVALID_SCHEMA_INPUT);
    });
  }

  it('keeps the 404 incorrect-keys error for an unknown project', async () => {
    const { validRequest } = createValidRequest({ project: null });
    const error = await validRequest.execute({ projectId: 'p1' }).catch((err) => err);

    expect(error.getStatus()).to.equal(HttpStatus.NOT_FOUND);
    expect(error.getResponse().message).to.equal(APIMessages.INCORRECT_KEYS_FOUND);
  });

  it('reads the project once with _userId and the owner email only for a paid feature', async () => {
    const { calls, validRequest } = createValidRequest();
    const schema = JSON.stringify([{ key: 'photo', name: 'Photo', type: 'Image' }]);
    const result = await validRequest.execute({ projectId: 'p1', schema });

    expect(result).to.deep.equal({ success: true });
    expect(calls.project).to.deep.equal([['p1', '_userId']]);
    expect(calls.user).to.deep.equal([['u1', 'email']]);
  });

  it('does not read the owner when no paid feature is used', async () => {
    const { calls, validRequest } = createValidRequest();
    await validRequest.execute({ projectId: 'p1', schema: JSON.stringify([{ key: 'a', name: 'A', type: 'String' }]) });

    expect(calls.user).to.have.length(0);
  });
});

describe('ValidateMongoId - invalid ids are a 400, not a 500', () => {
  for (const value of ['abc', 'undefined', '', '64b7f0c2a1b2c3d4e5f6071']) {
    it(`rejects "${value}" with a message naming the parameter`, () => {
      expect(() => new ValidateMongoId().transform(value, { type: 'param', data: 'jobId' })).to.throw(
        `jobId ${APIMessages.INVALID_ID}`
      );
    });
  }

  it('says "id" when the parameter name is not known, never "undefined"', () => {
    expect(() => new ValidateMongoId().transform('abc')).to.throw(`id ${APIMessages.INVALID_ID}`);
  });

  it('accepts a valid id', () => {
    expect(new ValidateMongoId().transform('64b7f0c2a1b2c3d4e5f60718')).to.equal('64b7f0c2a1b2c3d4e5f60718');
  });
});
