import { expect } from 'chai';
import { DeleteColumn } from './delete-column.usecase';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

describe('DeleteColumn - single delete returning the doc', () => {
  const columnId = '64b7f0c2a1b2c3d4e5f60718';
  const templateId = '64b7f0c2a1b2c3d4e5f60719';

  function makeUsecase(deleted: unknown) {
    const calls: string[] = [];
    const recordVariables: string[][] = [];
    const columnRepository: any = {
      findById: async () => {
        calls.push('findById');

        return deleted;
      },
      delete: async () => {
        calls.push('delete');

        return deleted;
      },
      find: async () => {
        calls.push('find');

        return [{ key: 'firstName', type: 'String' }];
      },
    };
    const noop: any = { execute: async () => undefined };
    const updateCustomization: any = {
      execute: async ({ data }: { data: { recordVariables: string[] } }) => recordVariables.push(data.recordVariables),
    };

    return {
      calls,
      recordVariables,
      usecase: new DeleteColumn(noop, columnRepository, noop, updateCustomization),
    };
  }

  it('throws DocumentNotFoundException with the same message when the column does not exist', async () => {
    const { usecase, calls } = makeUsecase(null);

    try {
      await usecase.execute(columnId);
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).to.be.instanceOf(DocumentNotFoundException);
      expect(error.message).to.equal(`Column with id ${columnId} does not exist`);
    }
    expect(calls).to.deep.equal(['delete']);
  });

  it('returns the deleted column and reads the remaining columns once', async () => {
    const deleted = { _id: columnId, _templateId: templateId, key: 'email' };
    const { usecase, calls, recordVariables } = makeUsecase(deleted);

    const result = await usecase.execute(columnId);

    expect(result).to.equal(deleted);
    expect(calls).to.deep.equal(['delete', 'find']);
    expect(recordVariables).to.deep.equal([['firstName']]);
  });
});
