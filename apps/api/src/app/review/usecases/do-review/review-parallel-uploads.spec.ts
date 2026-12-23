import { expect } from 'chai';
import { ColumnTypesEnum } from '@impler/shared';

import { DoReReview } from './re-review-data.usecase';

// DoReReview is a Nest singleton. Two uploads reviewed at the same time must each write to their own records
// collection; keeping the collection on `this` let the second request redirect the first one's writes.
describe('DoReReview - parallel uploads keep their own records', () => {
  const customSchema = JSON.stringify([{ key: 'name', name: 'Name', type: ColumnTypesEnum.STRING, isRequired: true }]);

  function makeModel(uploadId: string, writes: Record<string, string[]>) {
    const records = [{ index: 1, isValid: false, record: { name: `row of ${uploadId}` }, updated: { name: true } }];

    return {
      find: () => ({
        cursor: () =>
          (async function* stream() {
            yield* records;
          })(),
        lean: async () => records,
      }),
      bulkWrite: async (operations: unknown[]) => {
        writes[uploadId] = (writes[uploadId] || []).concat(operations.map(() => uploadId));
      },
    };
  }

  it('writes each upload to its own collection when two reviews overlap', async () => {
    const writes: Record<string, string[]> = {};
    const models: Record<string, ReturnType<typeof makeModel>> = {};
    const dalService: any = {
      getRecordCollection: (uploadId: string) => {
        if (!models[uploadId]) models[uploadId] = makeModel(uploadId, writes);

        return models[uploadId];
      },
    };
    // the first review waits on its template read while the second one starts and finishes
    const templateRepository: any = {
      findById: async (templateId: string) => {
        if (templateId === 'template-a') await new Promise((resolve) => setTimeout(resolve, 30));

        return { _id: templateId, name: templateId, _projectId: 'project' };
      },
    };
    const validatorRepository: any = { findOne: async () => null };
    const uploadRepository: any = { update: async () => undefined };
    const usecase = new DoReReview(dalService, {} as any, uploadRepository, templateRepository, validatorRepository);

    const uploadInfo = (templateId: string) =>
      ({ _templateId: templateId, customSchema, totalRecords: 1, validRecords: 0, invalidRecords: 1 }) as any;

    await Promise.all([
      usecase.execute({ _uploadId: 'upload-a', uploadInfo: uploadInfo('template-a') }),
      usecase.execute({ _uploadId: 'upload-b', uploadInfo: uploadInfo('template-b') }),
    ]);

    expect(writes['upload-a']).to.deep.equal(['upload-a']);
    expect(writes['upload-b']).to.deep.equal(['upload-b']);
  });
});
