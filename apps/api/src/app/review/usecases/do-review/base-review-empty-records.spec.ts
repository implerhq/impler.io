import { expect } from 'chai';
import { Readable, Writable } from 'stream';
import { ColumnTypesEnum, ITemplateSchemaItem } from '@impler/shared';

import { BaseReview } from './base-review.usecase';

// #727: rows whose template columns are all empty must not become review records
describe('BaseReview - empty records (#727)', () => {
  const review = new BaseReview();

  it('treats a row as empty only when every template column is empty', () => {
    expect(review.isEmptyRecord({ name: '', email: undefined, tags: [] }, ['name', 'email', 'tags'])).to.equal(true);
    expect(review.isEmptyRecord({ name: '   ', email: null }, ['name', 'email'])).to.equal(true);
    expect(review.isEmptyRecord({ name: 'Ann', email: '' }, ['name', 'email'])).to.equal(false);
    expect(review.isEmptyRecord({ price: 0 }, ['price'])).to.equal(false);
    expect(review.isEmptyRecord({ tags: ['red'] }, ['tags'])).to.equal(false);
  });

  it('keeps the old behaviour when no template keys are passed', () => {
    expect(review.isEmptyRecord({ name: '' })).to.equal(false);
    expect(review.isEmptyRecord({ name: '' }, [])).to.equal(false);
  });

  const runReview = async (csv: string, schemaKeys?: string[]) => {
    const columns = [{ key: 'name', name: 'Name', type: ColumnTypesEnum.STRING }] as ITemplateSchemaItem[];
    const dateFormats = {};
    const uniqueItems = {};
    const validator = review.getAjvValidator(dateFormats, uniqueItems, {}).compile(
      review.buildAJVSchema({ columns, dateFormats, uniqueItems })
    );
    const written: Record<string, unknown>[] = [];
    const dataStream = new Writable({
      objectMode: true,
      write(chunk, encoding, callback) {
        written.push(chunk);
        callback();
      },
    });
    const result = await review.normalRun({
      csvFileStream: Readable.from([csv]),
      validator,
      uploadId: 'upload',
      headings: ['name', 'Unmapped'],
      dateFormats,
      dataStream,
      headerRow: 0,
      schemaKeys,
      extra: '',
      uniqueCombinations: {},
      numberColumnHeadings: new Set(),
      validationErrorMessages: {},
      multiSelectColumnHeadings: {},
    });

    return { result, written };
  };

  it('skips rows with no value in any template column and keeps the count right', async () => {
    const { result, written } = await runReview('name,Unmapped\nAnn,x\n,only-unmapped-value\nBob,y\n', ['name']);

    expect(written.map((row) => (row.record as Record<string, unknown>).name)).to.deep.equal(['Ann', 'Bob']);
    expect(result.totalRecords).to.equal(2);
    expect(result.validRecords + result.invalidRecords).to.equal(2);
  });

  it('keeps every row when template keys are not passed (unchanged behaviour)', async () => {
    const { result, written } = await runReview('name,Unmapped\nAnn,x\n,only-unmapped-value\nBob,y\n');

    expect(written).to.have.length(3);
    expect(result.totalRecords).to.equal(3);
  });
});
