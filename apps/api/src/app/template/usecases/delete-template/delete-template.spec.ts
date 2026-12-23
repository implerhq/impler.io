import { expect } from 'chai';
import { NotFoundException } from '@nestjs/common';
import { DeleteTemplate } from './delete-template.usecase';

describe('DeleteTemplate - single scoped delete', () => {
  const templateId = '64b7f0c2a1b2c3d4e5f60718';
  const projectId = '64b7f0c2a1b2c3d4e5f60719';

  function makeRepository(deleted: unknown) {
    const calls: { method: string; query: unknown }[] = [];
    const templateRepository: any = {
      findOne: async (query: unknown) => {
        calls.push({ method: 'findOne', query });

        return deleted;
      },
      delete: async (query: unknown) => {
        calls.push({ method: 'delete', query });

        return deleted;
      },
    };

    return { templateRepository, calls };
  }

  it('returns the deleted template from one delete scoped by project', async () => {
    const deleted = { _id: templateId, _projectId: projectId, name: 'Users' };
    const { templateRepository, calls } = makeRepository(deleted);

    const result = await new DeleteTemplate(templateRepository).execute(templateId, projectId);

    expect(result).to.equal(deleted);
    expect(calls).to.deep.equal([{ method: 'delete', query: { _id: templateId, _projectId: projectId } }]);
  });

  it('throws the same NotFoundException when nothing matched (missing or other project)', async () => {
    const { templateRepository, calls } = makeRepository(null);

    try {
      await new DeleteTemplate(templateRepository).execute(templateId, projectId);
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).to.be.instanceOf(NotFoundException);
      expect(error.message).to.equal('Template not found or does not belong to this project');
    }
    expect(calls.length).to.equal(1);
  });
});
