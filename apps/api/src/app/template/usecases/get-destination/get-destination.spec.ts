import { expect } from 'chai';
import { DestinationsEnum } from '@impler/shared';
import { GetDestination } from './get-destination.usecase';
import { DocumentNotFoundException } from '@shared/exceptions/document-not-found.exception';

describe('GetDestination', () => {
  const templateId = '64b7f0c2a1b2c3d4e5f60718';

  function makeUsecase(template: unknown) {
    const selects: string[] = [];
    const templateRepository: any = {
      findById: async (_id: string, select: string) => {
        selects.push(select);

        return template;
      },
    };
    const webhook = { callbackUrl: 'https://example.com/hook', _templateId: templateId };
    const webhookDestinationRepo: any = { findOne: async () => webhook };
    const bubbleDestinationRepo: any = { findOne: async () => null };

    return {
      selects,
      webhook,
      usecase: new GetDestination(templateRepository, bubbleDestinationRepo, webhookDestinationRepo),
    };
  }

  it('throws DocumentNotFoundException (404) instead of crashing when the template is missing', async () => {
    const { usecase } = makeUsecase(null);

    try {
      await usecase.execute(templateId);
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).to.be.instanceOf(DocumentNotFoundException);
      expect(error.status).to.equal(404);
      expect(error.message).to.equal(`Template with id ${templateId} does not exist`);
    }
  });

  it('reads only the destination field and returns the same payload', async () => {
    const { usecase, selects, webhook } = makeUsecase({ destination: DestinationsEnum.WEBHOOK });

    const result = await usecase.execute(templateId);

    expect(selects).to.deep.equal(['destination']);
    expect(result).to.deep.equal({ destination: DestinationsEnum.WEBHOOK, webhook });
  });
});
