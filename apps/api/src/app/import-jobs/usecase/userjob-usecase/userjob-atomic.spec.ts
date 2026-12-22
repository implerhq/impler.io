import { expect } from 'chai';
import { BadRequestException } from '@nestjs/common';
import { UserJobImportStatusEnum } from '@impler/shared';
import { APIMessages } from '@shared/constants';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';
import { UserJobPause } from './userjob-pause.usecase';
import { UserJobResume } from './userjob.resume.usecsae';
import { UserJobDelete } from './userjob-delete.usecase';
import { UserJobTerminate } from './userjob-terminate.usecase';
import { GetColumnSchemaMapping } from '../get-columnschema-mapping/get-columnschema-mapping.usecase';

const jobId = '64b7f0c2a1b2c3d4e5f60718';
const commonRepository = { validMongoId: (id: string) => /^[a-f0-9]{24}$/.test(id) };

// Records every repository call; each method answers from `answers`
function createUserJobRepository(answers: Record<string, unknown[]>) {
  const calls: { method: string; args: unknown[] }[] = [];
  const handler =
    (method: string) =>
    async (...args: unknown[]) => {
      calls.push({ method, args });

      return answers[method]?.shift() ?? null;
    };

  return {
    calls,
    repository: {
      findById: handler('findById'),
      findOne: handler('findOne'),
      findOneAndUpdate: handler('findOneAndUpdate'),
      update: handler('update'),
      delete: handler('delete'),
    },
  };
}

describe('Userjob routes - one atomic call per route', () => {
  describe('pause', () => {
    it('pauses with one findOneAndUpdate and returns the updated job', async () => {
      const paused = { _id: jobId, status: UserJobImportStatusEnum.PAUSED };
      const { calls, repository } = createUserJobRepository({ findOneAndUpdate: [paused] });
      const result = await new UserJobPause(repository as any, commonRepository as any).execute(jobId);

      expect(result).to.equal(paused);
      expect(calls.map((call) => call.method)).to.deep.equal(['findOneAndUpdate']);
    });

    it('throws not-found for an unknown job', async () => {
      const { repository } = createUserJobRepository({});
      const error = await new UserJobPause(repository as any, commonRepository as any).execute(jobId).catch((e) => e);

      expect(error).to.be.instanceOf(DocumentNotFoundException);
    });

    it('throws not-found for an invalid id without querying (findById returned null for it before)', async () => {
      const { calls, repository } = createUserJobRepository({});
      const error = await new UserJobPause(repository as any, commonRepository as any).execute('bad').catch((e) => e);

      expect(error).to.be.instanceOf(DocumentNotFoundException);
      expect(calls).to.have.length(0);
    });
  });

  describe('terminate', () => {
    it('terminates with one findOneAndUpdate', async () => {
      const terminated = { _id: jobId, status: UserJobImportStatusEnum.TERMINATED };
      const { calls, repository } = createUserJobRepository({ findOneAndUpdate: [terminated] });
      const result = await new UserJobTerminate(repository as any).execute(jobId);

      expect(result).to.equal(terminated);
      expect(calls).to.have.length(1);
      expect(calls[0].args[1]).to.deep.equal({ $set: { status: UserJobImportStatusEnum.TERMINATED } });
    });

    it('throws not-found for an unknown job', async () => {
      const { repository } = createUserJobRepository({});
      const error = await new UserJobTerminate(repository as any).execute(jobId).catch((e) => e);

      expect(error).to.be.instanceOf(DocumentNotFoundException);
    });
  });

  describe('delete', () => {
    it('deletes by id and external user in one call and returns the deleted job', async () => {
      const deleted = { _id: jobId, externalUserId: 'ext1' };
      const { calls, repository } = createUserJobRepository({ delete: [deleted] });
      const result = await new UserJobDelete(repository as any).execute({ externalUserId: 'ext1', _jobId: jobId });

      expect(result).to.equal(deleted);
      expect(calls).to.deep.equal([{ method: 'delete', args: [{ _id: jobId, externalUserId: 'ext1' }] }]);
    });

    it('throws the same not-found message when the job is not this external user’s', async () => {
      const { repository } = createUserJobRepository({});
      const error = await new UserJobDelete(repository as any)
        .execute({ externalUserId: 'other', _jobId: jobId })
        .catch((e) => e);

      expect(error).to.be.instanceOf(DocumentNotFoundException);
      expect(error.message).to.contain(`Userjob with JobId ${jobId} and externalUserId other not found`);
    });
  });

  describe('resume', () => {
    it('resumes a paused job with one conditional findOneAndUpdate', async () => {
      const running = { _id: jobId, status: UserJobImportStatusEnum.RUNNING };
      const { calls, repository } = createUserJobRepository({ findOneAndUpdate: [running] });
      const result = await new UserJobResume(repository as any, commonRepository as any).execute(jobId);

      expect(result).to.equal(running);
      expect(calls).to.have.length(1);
      expect(calls[0].args[0]).to.deep.equal({ _id: jobId, status: UserJobImportStatusEnum.PAUSED });
    });

    it('returns 400 with the current status when the job is not paused (reads status only then)', async () => {
      const { calls, repository } = createUserJobRepository({
        findById: [{ status: UserJobImportStatusEnum.RUNNING }],
      });
      const error = await new UserJobResume(repository as any, commonRepository as any).execute(jobId).catch((e) => e);

      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal(
        `Userjob with id ${jobId} is not paused. Current status: ${UserJobImportStatusEnum.RUNNING}`
      );
      expect(calls.map((call) => call.method)).to.deep.equal(['findOneAndUpdate', 'findById']);
    });

    it('returns 404 for an unknown job', async () => {
      const { repository } = createUserJobRepository({});
      const error = await new UserJobResume(repository as any, commonRepository as any).execute(jobId).catch((e) => e);

      expect(error).to.be.instanceOf(DocumentNotFoundException);
    });

    it('returns 404 for an invalid id without querying', async () => {
      const { calls, repository } = createUserJobRepository({});
      const error = await new UserJobResume(repository as any, commonRepository as any).execute('x').catch((e) => e);

      expect(error).to.be.instanceOf(DocumentNotFoundException);
      expect(calls).to.have.length(0);
    });
  });

  describe('get column schema mapping', () => {
    it('sets MAPPING and reads the template id in one call, then reads only the used column fields', async () => {
      const { calls, repository } = createUserJobRepository({ findOneAndUpdate: [{ _templateId: 't1' }] });
      const columnCalls = [];
      const columnRepository = {
        find: async (...args) => {
          columnCalls.push(args);

          return [{ key: 'email', name: 'Email', isRequired: true }];
        },
      };
      const result = await new GetColumnSchemaMapping(repository as any, columnRepository as any).execute(jobId);

      expect(result).to.deep.equal([{ key: 'email', name: 'Email', isRequired: true, path: undefined, _jobId: jobId }]);
      expect(calls.map((call) => call.method)).to.deep.equal(['findOneAndUpdate']);
      expect(calls[0].args[1]).to.deep.equal({ $set: { status: UserJobImportStatusEnum.MAPPING } });
      expect(columnCalls).to.deep.equal([[{ _templateId: 't1' }, 'key name isRequired']]);
    });

    it('keeps the USER_JOB_NOT_FOUND error and reads no columns for an unknown job', async () => {
      const { repository } = createUserJobRepository({});
      let columnReads = 0;
      const columnRepository = { find: async () => columnReads++ };
      const error = await new GetColumnSchemaMapping(repository as any, columnRepository as any)
        .execute(jobId)
        .catch((e) => e);

      expect(error.message).to.equal(APIMessages.USER_JOB_NOT_FOUND);
      expect(columnReads).to.equal(0);
    });
  });
});
