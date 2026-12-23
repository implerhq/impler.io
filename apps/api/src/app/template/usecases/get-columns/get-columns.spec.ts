import { expect } from 'chai';
import { GetTemplateColumns } from './get-columns.usecase';

describe('GetTemplateColumns', () => {
  const templateId = '64b7f0c2a1b2c3d4e5f60718';

  function makeUsecase(columns: Record<string, unknown>[]) {
    const calls: { query: unknown; select: string; options: unknown }[] = [];
    const columnRepository: any = {
      find: async (query: unknown, select: string, options: unknown) => {
        calls.push({ query, select, options });

        return columns;
      },
    };

    return { calls, usecase: new GetTemplateColumns(columnRepository) };
  }

  it('returns regexDescription and maxImageSize, so the column form shows what was saved', async () => {
    const { usecase, calls } = makeUsecase([]);

    await usecase.execute(templateId);

    expect(calls).to.have.length(1);
    expect(calls[0].query).to.deep.equal({ _templateId: templateId });
    const fields = calls[0].select.split(' ');
    expect(fields).to.include.members(['regex', 'regexDescription', 'maxImageSize']);
    expect(calls[0].options).to.deep.equal({ sort: { sequence: 1 } });
  });

  it('puts frozen columns first and keeps sequence order inside each group', async () => {
    const { usecase } = makeUsecase([
      { key: 'a', sequence: 0 },
      { key: 'b', sequence: 1, isFrozen: true },
      { key: 'c', sequence: 2, isFrozen: false },
      { key: 'd', sequence: 3, isFrozen: true },
    ]);

    const result = await usecase.execute(templateId);

    expect(result.map((column) => column.key)).to.deep.equal(['b', 'd', 'a', 'c']);
  });
});
