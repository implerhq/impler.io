import { expect } from 'chai';
import { RevokeInvitation } from './revoke-invitation.usecase';
import { DeleteProject } from 'app/project/usecases/delete-project/delete-project.usecase';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

describe('RevokeInvitation - one atomic delete', () => {
  it('deletes by id in one call and returns the deleted invitation', async () => {
    const deleted = { _id: 'i1', invitationToEmail: 'a@x.io' };
    const calls = [];
    const repository = {
      findOne: async () => calls.push('findOne'),
      delete: async (query) => {
        calls.push(query);

        return deleted;
      },
    };
    const result = await new RevokeInvitation(repository as any).exec('i1');

    expect(result).to.equal(deleted);
    expect(calls).to.deep.equal([{ _id: 'i1' }]);
  });

  it('throws the same not-found exception for an unknown invitation', async () => {
    const repository = { delete: async () => null };
    const error = await new RevokeInvitation(repository as any).exec('i1').catch((err) => err);

    expect(error).to.be.instanceOf(DocumentNotFoundException);
  });
});

describe('DeleteProject - owner check and delete in one call', () => {
  function createDeleteProject(deletedProject: unknown) {
    const calls = { project: [], environment: [] };
    const projectRepository = {
      findOne: async () => calls.project.push('findOne'),
      delete: async (query) => {
        calls.project.push(query);

        return deletedProject;
      },
    };
    const environmentRepository = {
      delete: async (query) => {
        calls.environment.push(query);
      },
    };

    return { calls, deleteProject: new DeleteProject(projectRepository as any, environmentRepository as any) };
  }

  it('deletes only the owner’s project, then its environment, and returns the deleted project', async () => {
    const project = { _id: 'p1', name: 'Demo' };
    const { calls, deleteProject } = createDeleteProject(project);
    const result = await deleteProject.execute('p1', 'u1');

    expect(result).to.equal(project);
    expect(calls.project).to.deep.equal([{ _id: 'p1', _userId: 'u1' }]);
    expect(calls.environment).to.deep.equal([{ _projectId: 'p1' }]);
  });

  it('throws not-found and deletes no environment when the project is not the user’s', async () => {
    const { calls, deleteProject } = createDeleteProject(null);
    const error = await deleteProject.execute('p1', 'someone-else').catch((err) => err);

    expect(error).to.be.instanceOf(DocumentNotFoundException);
    expect(calls.environment).to.have.length(0);
  });
});
