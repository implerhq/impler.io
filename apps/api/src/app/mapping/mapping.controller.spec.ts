import { expect } from 'chai';
import { UploadStatusEnum } from '@impler/shared';
import { MappingController } from './mapping.controller';
import { DoMapping, FinalizeUpload, UpdateMappings, ValidateMapping, ReanameFileHeadings } from './usecases';

const uploadId = '64b7f0c2a1b2c3d4e5f60718';
const schema = [
  { key: 'firstName', name: 'First Name', isRequired: true, alternateKeys: [] },
  { key: 'email', name: 'Email', isRequired: false, alternateKeys: ['mail'] },
  { key: 'age', name: 'Age', isRequired: false },
];

// in-memory upload store with call counters, so the test sees every read and write the route makes
function makeStore(upload: Record<string, any>) {
  const calls = { findOne: 0, findById: 0, update: 0, findOneAndUpdate: 0 };
  const uploadRepository: any = {
    findOne: async () => {
      calls.findOne++;

      return { ...upload };
    },
    findById: async () => {
      calls.findById++;

      return { ...upload };
    },
    update: async (_query: unknown, body: Record<string, any>) => {
      calls.update++;
      Object.assign(upload, body);
    },
    findOneAndUpdate: async (_query: unknown, body: Record<string, any>) => {
      calls.findOneAndUpdate++;
      Object.assign(upload, body);

      return { ...upload };
    },
  };
  const getUpload: any = { execute: ({ select }: { select: string }) => uploadRepository.findOne({}, select) };
  const controller = new MappingController(
    getUpload,
    new DoMapping(uploadRepository),
    new FinalizeUpload(uploadRepository),
    new UpdateMappings(uploadRepository),
    new ValidateMapping(),
    new ReanameFileHeadings()
  );

  return { controller, calls, upload };
}

// what the old route returned: the schema read back from the DB after the mapping write
function oldGetMappingOutput(storedCustomSchema: string) {
  return JSON.parse(storedCustomSchema);
}

// what the old rename usecase computed from the DB copy of headings and customSchema
function oldRenameHeadings(headings: string[], storedCustomSchema: string) {
  const newHeadings = [...headings];
  JSON.parse(storedCustomSchema).forEach((mapping: any) => {
    if (mapping.columnHeading) {
      const columnHeadingIndex = newHeadings.findIndex((heading) => heading === mapping.columnHeading);
      const keyHeadingIndex = newHeadings.findIndex((keyHeading) => keyHeading === mapping.key);
      if (keyHeadingIndex > -1 && columnHeadingIndex > -1) {
        [newHeadings[keyHeadingIndex], newHeadings[columnHeadingIndex]] = [
          newHeadings[columnHeadingIndex],
          newHeadings[keyHeadingIndex],
        ];
      } else if (columnHeadingIndex > -1) {
        newHeadings[columnHeadingIndex] = mapping.key;
      }
    }
  });

  return newHeadings;
}

describe('MappingController - one upload read per route', () => {
  it('GET mapping (UPLOADED) returns the same schema the old re-read returned, with 1 read + 1 write', async () => {
    const { controller, calls, upload } = makeStore({
      status: UploadStatusEnum.UPLOADED,
      headings: ['First Name', 'E-mail', 'Mail'],
      customSchema: JSON.stringify(schema),
    });

    const newOutput = await controller.getMappingInformation(uploadId);
    const oldOutput = oldGetMappingOutput(upload.customSchema);

    expect(JSON.stringify(newOutput)).to.equal(JSON.stringify(oldOutput));
    expect(upload.status).to.equal(UploadStatusEnum.MAPPING);
    expect(calls).to.deep.equal({ findOne: 1, findById: 0, update: 1, findOneAndUpdate: 0 });
  });

  it('GET mapping (MAPPING) returns the stored schema with 1 read and no write', async () => {
    const mapped = schema.map((item) => ({ ...item, columnHeading: item.key === 'firstName' ? 'First Name' : '' }));
    const { controller, calls } = makeStore({
      status: UploadStatusEnum.MAPPING,
      headings: ['First Name'],
      customSchema: JSON.stringify(mapped),
    });

    const newOutput = await controller.getMappingInformation(uploadId);

    expect(JSON.stringify(newOutput)).to.equal(JSON.stringify(mapped));
    expect(calls).to.deep.equal({ findOne: 1, findById: 0, update: 0, findOneAndUpdate: 0 });
  });

  it('POST finalize writes the same schema and headings as the old 3-read flow, with 1 read', async () => {
    const headings = ['Age', 'First Name', 'Mail'];
    const { controller, calls, upload } = makeStore({
      status: UploadStatusEnum.MAPPING,
      headings,
      customSchema: JSON.stringify(schema),
    });
    const body: any = [
      { key: 'firstName', name: 'First Name', columnHeading: 'First Name' },
      { key: 'email', name: 'Email', columnHeading: 'Mail' },
    ];

    const result: any = await controller.finalizeMappings(uploadId, body);

    const expectedSchema = schema.map((item) => {
      const found = body.find((mapping: any) => mapping.key === item.key);

      return found ? { ...item, columnHeading: found.columnHeading } : item;
    });
    expect(upload.customSchema).to.equal(JSON.stringify(expectedSchema));
    expect(result.headings).to.deep.equal(oldRenameHeadings(headings, upload.customSchema));
    expect(result.headings).to.deep.equal(['Age', 'firstName', 'email']);
    expect(result.status).to.equal(UploadStatusEnum.MAPPED);
    expect(calls).to.deep.equal({ findOne: 1, findById: 0, update: 1, findOneAndUpdate: 1 });
  });

  it('POST finalize with no body reports the required column instead of crashing', async () => {
    const { controller } = makeStore({
      status: UploadStatusEnum.MAPPING,
      headings: ['First Name'],
      customSchema: JSON.stringify(schema),
    });

    try {
      await controller.finalizeMappings(uploadId, undefined);
      expect.fail('should have thrown');
    } catch (error) {
      expect(error.status).to.equal(400);
      expect(error.message).to.equal('First Name is required');
    }
  });
});
