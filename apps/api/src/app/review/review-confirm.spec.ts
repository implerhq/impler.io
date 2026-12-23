import { expect } from 'chai';
import { BadRequestException } from '@nestjs/common';
import { UploadStatusEnum } from '@impler/shared';

import { APIMessages } from '@shared/constants';
import { ReviewController } from './review.controller';

// Confirm pressed twice at the same moment must start the import once, not send the data twice
describe('ReviewController - confirm claims the upload once', () => {
  function makeController({ failStart = false } = {}) {
    const upload = { _id: 'upload-1', status: UploadStatusEnum.REVIEWING as string, _templateId: 'template-1' };
    const started: string[] = [];
    // findOneAndUpdate is atomic in Mongo; the fake applies the filter and the update in one step as well
    const uploadRepository: any = {
      findOneAndUpdate: async (query: { _id: string; status: string }, update: { status: string }) => {
        await new Promise((resolve) => setImmediate(resolve));
        if (query._id !== upload._id || upload.status !== query.status) return null;
        const before = { ...upload };
        upload.status = update.status;

        return before;
      },
      update: async (query: { _id: string; status: string }, update: { status: string }) => {
        if (query._id === upload._id && upload.status === query.status) upload.status = update.status;
      },
    };
    const getUpload: any = {
      execute: async ({ uploadId }: { uploadId: string }) =>
        uploadId === upload._id ? { status: upload.status } : null,
    };
    const startProcess: any = {
      execute: async ({ _uploadId }: { _uploadId: string }) => {
        if (failStart) throw new BadRequestException('max records');
        started.push(_uploadId);
        upload.status = UploadStatusEnum.PROCESSING;

        return { uploadInfo: upload };
      },
    };
    const controller = new ReviewController(
      null,
      null,
      getUpload,
      null,
      null,
      startProcess,
      null,
      null,
      null,
      uploadRepository
    );

    return { controller, upload, started };
  }

  it('starts the import once when Confirm is sent twice together', async () => {
    const { controller, started } = makeController();

    const results = await Promise.allSettled([
      controller.doConfirmReview('upload-1', {}),
      controller.doConfirmReview('upload-1', {}),
    ]);

    expect(started).to.deep.equal(['upload-1']);
    expect(results.filter((result) => result.status === 'fulfilled')).to.have.length(1);
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).to.be.instanceOf(BadRequestException);
    expect([APIMessages.ALREADY_CONFIRMED, APIMessages.IN_PROGRESS]).to.include(rejected.reason.message);
  });

  it('gives the upload back to review when the import cannot start', async () => {
    const { controller, upload, started } = makeController({ failStart: true });

    try {
      await controller.doConfirmReview('upload-1', {});
      expect.fail('should have thrown');
    } catch (error) {
      expect(error.message).to.equal('max records');
    }
    expect(started).to.deep.equal([]);
    expect(upload.status).to.equal(UploadStatusEnum.REVIEWING);
  });

  it('keeps the old messages for an unknown or already completed upload', async () => {
    const { controller, upload } = makeController();

    try {
      await controller.doConfirmReview('missing', {});
      expect.fail('should have thrown');
    } catch (error) {
      expect(error.message).to.equal(APIMessages.UPLOAD_NOT_FOUND);
    }

    upload.status = UploadStatusEnum.COMPLETED;
    try {
      await controller.doConfirmReview('upload-1', {});
      expect.fail('should have thrown');
    } catch (error) {
      expect(error.message).to.equal(APIMessages.COMPLETED);
    }
  });
});
