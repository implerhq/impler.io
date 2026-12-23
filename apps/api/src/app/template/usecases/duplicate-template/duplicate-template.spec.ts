import { expect } from 'chai';
import { DestinationsEnum } from '@impler/shared';
import { DuplicateTemplate } from './duplicate-template.usecase';

describe('DuplicateTemplate - destination copy', () => {
  const templateId = '64b7f0c2a1b2c3d4e5f60718';
  const newTemplateId = '64b7f0c2a1b2c3d4e5f60720';

  function makeUsecase(destination: DestinationsEnum) {
    const created: { webhook?: any; bubble?: any } = {};
    const reads: { method: string; select: string }[] = [];
    const templateRepository: any = {
      findById: async () => ({ name: 'Users', destination }),
      create: async () => ({ _id: newTemplateId, name: 'Copy' }),
    };
    const webhookDestinationRepository: any = {
      findOne: async (_query: unknown, select: string) => {
        reads.push({ method: 'findOne', select });

        return { callbackUrl: 'https://example.com/hook', authHeaderName: 'x-key', chunkSize: 50 };
      },
      find: async () => {
        reads.push({ method: 'find', select: '' });

        return [{ callbackUrl: 'https://example.com/hook' }];
      },
      create: async (data: any) => (created.webhook = data),
    };
    const bubbleDestinationRepository: any = {
      findOne: async (_query: unknown, select: string) => {
        reads.push({ method: 'findOne', select });

        return { bubbleAppUrl: 'https://app.bubbleapps.io/api/1.1/obj/user', apiPrivateKey: 'key' };
      },
      find: async () => {
        reads.push({ method: 'find', select: '' });

        return [{ bubbleAppUrl: 'x' }];
      },
      create: async (data: any) => (created.bubble = data),
    };
    const usecase = new DuplicateTemplate(
      {} as any,
      {} as any,
      templateRepository,
      {} as any,
      {} as any,
      bubbleDestinationRepository,
      webhookDestinationRepository
    );

    return { usecase, created, reads };
  }

  const command: any = { name: 'Copy', _projectId: 'p1', duplicateDestination: true };

  it('copies the webhook fields (old code spread an array and stored {0: {...}})', async () => {
    const { usecase, created, reads } = makeUsecase(DestinationsEnum.WEBHOOK);

    await usecase.execute(templateId, command);

    expect(reads).to.deep.equal([
      { method: 'findOne', select: '-_id callbackUrl authHeaderName chunkSize retryInterval retryCount' },
    ]);
    expect(created.webhook).to.deep.equal({
      _templateId: newTemplateId,
      callbackUrl: 'https://example.com/hook',
      authHeaderName: 'x-key',
      chunkSize: 50,
    });
    expect(created.webhook).to.not.have.property('0');
  });

  it('copies the bubble destination fields', async () => {
    const { usecase, created } = makeUsecase(DestinationsEnum.BUBBLEIO);

    await usecase.execute(templateId, command);

    expect(created.bubble).to.deep.equal({
      _templateId: newTemplateId,
      bubbleAppUrl: 'https://app.bubbleapps.io/api/1.1/obj/user',
      apiPrivateKey: 'key',
    });
  });
});
