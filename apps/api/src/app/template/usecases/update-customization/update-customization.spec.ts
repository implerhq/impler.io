import { expect } from 'chai';
import { DestinationsEnum } from '@impler/shared';
import { UpdateCustomization } from './update-customization.usecase';

describe('UpdateCustomization - reads', () => {
  const templateId = '64b7f0c2a1b2c3d4e5f60718';

  function makeUsecase(existing: Record<string, any> | null) {
    const calls: { method: string; select?: string; options?: any }[] = [];
    const customizationRepository: any = {
      findOne: async (_query: unknown, select?: string) => {
        calls.push({ method: 'customization.findOne', select });

        return existing;
      },
      findOneAndUpdate: async (_query: unknown, update: Record<string, any>, options: any) => {
        calls.push({ method: 'customization.findOneAndUpdate', options });
        if (options.new) return { ...(existing || {}), ...update };

        return existing ? { ...existing } : null;
      },
    };
    const columnRepository: any = {
      find: async (_query: unknown, select?: string) => {
        calls.push({ method: 'column.find', select });

        return [{ key: 'firstName' }, { key: 'email' }];
      },
    };
    const templateRepository: any = {
      findById: async (_id: string, select?: string) => {
        calls.push({ method: 'template.findById', select });

        return { destination: DestinationsEnum.WEBHOOK };
      },
    };

    return { calls, usecase: new UpdateCustomization(customizationRepository, columnRepository, templateRepository) };
  }

  it('createOrReset with a passed customization makes no customization or template read', async () => {
    const existing = { recordFormat: 'r', combinedFormat: 'c', isRecordFormatUpdated: false };
    const { usecase, calls } = makeUsecase(existing);

    const result: any = await usecase.createOrReset(templateId, {
      destination: DestinationsEnum.WEBHOOK,
      recordVariables: ['firstName'],
      customization: existing as any,
    });

    expect(calls.map((call) => call.method)).to.deep.equal(['customization.findOneAndUpdate']);
    expect(calls[0].options).to.deep.equal({ upsert: true, new: false });
    expect(result._templateId).to.equal(templateId);
  });

  it('no existing customization: upsert returns the new doc, no re-read', async () => {
    const { usecase, calls } = makeUsecase(null);

    const result: any = await usecase.execute({ _templateId: templateId, data: { recordFormat: 'x', internal: true } });

    expect(calls.map((call) => call.method)).to.deep.equal([
      'customization.findOne',
      'customization.findOneAndUpdate',
    ]);
    expect(calls[1].options).to.deep.equal({ upsert: true, new: true });
    expect(result.recordFormat).to.equal('x');
  });

  it('sync/destination path reads columns with key only and never reads the template', async () => {
    const { usecase, calls } = makeUsecase({ recordFormat: 'r' });

    await usecase.createOrReset(templateId, { destination: DestinationsEnum.BUBBLEIO });

    expect(calls.map((call) => call.method)).to.deep.equal([
      'column.find',
      'customization.findOne',
      'customization.findOneAndUpdate',
    ]);
    expect(calls[0].select).to.equal('key');
  });

  it('record variables path reads the template once, only for the record format', async () => {
    const { usecase, calls } = makeUsecase({ isRecordFormatUpdated: false, isCombinedFormatUpdated: true });

    await usecase.execute({ _templateId: templateId, data: { recordVariables: ['a'], internal: true } });

    expect(calls.filter((call) => call.method === 'template.findById').length).to.equal(1);
    expect(calls.filter((call) => call.method === 'customization.findOne').length).to.equal(1);
  });
});
