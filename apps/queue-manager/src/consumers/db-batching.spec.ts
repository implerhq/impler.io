/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect } from 'chai';
import { StatusEnum, DestinationsEnum } from '@impler/shared';

import { EndImportConsumer } from './end-import.consumer';
import { SendBubbleDataConsumer } from './send-bubble-data.consumer';
import { SendWebhookDataConsumer } from './send-webhook-data.consumer';
import { SendFailedWebhookDataConsumer } from './send-failed-webhook-data.consumer';

type CallLog = Record<string, any[][]>;

// Records every call as calls[name] = [argsOfCall1, argsOfCall2, ...] and answers with the given handler
function createStub(calls: CallLog, prefix: string, handlers: Record<string, (...args: any[]) => any>) {
  const stub: Record<string, any> = {};
  Object.keys(handlers).forEach((method) => {
    stub[method] = async (...args: any[]) => {
      const key = `${prefix}.${method}`;
      calls[key] = calls[key] || [];
      calls[key].push(args);

      return handlers[method](...args);
    };
  });

  return stub;
}

const UPLOAD_ID = '64b000000000000000000001';
const TEMPLATE_ID = '64b000000000000000000002';
const PROJECT_ID = '64b000000000000000000003';

function buildWebhookConsumer({ calls, failedPages }: { calls: CallLog; failedPages: number[] }) {
  const consumer = new SendWebhookDataConsumer() as any;
  const records = [1, 2, 3].map((index) => ({ index, record: { name: `row-${index}` } }));
  consumer.storageService = createStub(calls, 'storage', { getFileContent: () => JSON.stringify(records) });
  consumer.uploadRepository = createStub(calls, 'uploads', {
    getUploadProcessInformation: () => ({
      _templateId: TEMPLATE_ID,
      customSchema: '[]',
      _uploadedFileId: { originalName: 'file.csv' },
    }),
    getUserEmailFromUploadId: () => 'owner@test.com',
    findById: () => ({ status: 'Processing' }),
    update: () => ({ matched: 1, modified: 1 }),
  });
  consumer.templateRepository = createStub(calls, 'templates', {
    findById: () => ({ name: 'Template', _projectId: PROJECT_ID }),
  });
  consumer.webhookDestinationRepository = createStub(calls, 'webhookdestinations', {
    findOne: () => ({ callbackUrl: 'https://example.com/hook', chunkSize: 1, retryInterval: 5, retryCount: 2 }),
  });
  let logCounter = 0;
  consumer.webhookLogRepository = createStub(calls, 'webhooklogs', {
    create: (log: any) => ({ ...log, _id: `log-${++logCounter}` }),
    createMany: (logs: any[]) => logs.map((log) => ({ ...log, _id: `log-${++logCounter}` })),
  });
  consumer.environmentRepository = createStub(calls, 'environments', {
    getProjectTeamMembers: () => [{ _userId: { email: 'a@test.com' } }, { _userId: { email: 'b@test.com' } }],
  });
  consumer.failedWebhookRetryRequestsRepository = createStub(calls, 'failedwebhookretryrequests', {
    create: (row: any) => row,
    createMany: (rows: any[]) => rows,
  });
  consumer.emailService = {
    getEmailContent: ({ data }: any) => `html:${data.importId}:${data.time}`,
    sendEmail: async (mail: any) => {
      calls['email.sendEmail'] = calls['email.sendEmail'] || [];
      calls['email.sendEmail'].push([mail]);
    },
  };
  consumer.makeApiCall = async ({ page, uploadId, data }: any) => {
    const isFailed = failedPages.includes(page);

    return {
      _uploadId: uploadId,
      pageNumber: page,
      callDate: new Date(0),
      dataContent: data,
      status: isFailed ? StatusEnum.FAILED : StatusEnum.SUCCEED,
      error: isFailed ? { error: `page ${page} failed` } : undefined,
    };
  };

  return consumer;
}

describe('DB batching - SendWebhookDataConsumer (C1-C3)', () => {
  it('writes all page logs in one createMany and reads team members once', async () => {
    const calls: CallLog = {};
    const consumer = buildWebhookConsumer({ calls, failedPages: [1, 3] });

    await consumer.message({ content: JSON.stringify({ uploadId: UPLOAD_ID }) });

    expect(calls['webhooklogs.create']).to.equal(undefined);
    expect(calls['webhooklogs.createMany']).to.have.length(1);
    expect(calls['webhooklogs.createMany'][0][0].map((log) => log.pageNumber)).to.deep.equal([1, 2, 3]);
    expect(calls['environments.getProjectTeamMembers']).to.deep.equal([[PROJECT_ID]]);
    expect(calls['failedwebhookretryrequests.create']).to.equal(undefined);
    expect(calls['failedwebhookretryrequests.createMany']).to.have.length(1);
    expect(calls['uploads.getUserEmailFromUploadId']).to.equal(undefined);
    expect(calls['uploads.update']).to.deep.equal([[{ _id: UPLOAD_ID }, { status: 'Completed' }]]);
  });

  it('maps each retry row to the log id of its failed page', async () => {
    const calls: CallLog = {};
    const consumer = buildWebhookConsumer({ calls, failedPages: [1, 3] });

    await consumer.message({ content: JSON.stringify({ uploadId: UPLOAD_ID }) });

    const retryRows = calls['failedwebhookretryrequests.createMany'][0][0];
    expect(retryRows.map((row) => row._webhookLogId)).to.deep.equal(['log-1', 'log-3']);
    expect(retryRows.map((row) => row.dataContent.page)).to.deep.equal([1, 3]);
    expect(retryRows.map((row) => row.error)).to.deep.equal([{ error: 'page 1 failed' }, { error: 'page 3 failed' }]);
    expect(retryRows.every((row) => row._uploadId === UPLOAD_ID && row.importName === 'Template')).to.equal(true);
    expect(retryRows.every((row) => row.retryCount === 2 && row.retryInterval === 5)).to.equal(true);
  });

  it('sends one email per failed page per team member with the old subject', async () => {
    const calls: CallLog = {};
    const consumer = buildWebhookConsumer({ calls, failedPages: [1, 3] });

    await consumer.message({ content: JSON.stringify({ uploadId: UPLOAD_ID }) });

    const mails = calls['email.sendEmail'].map(([mail]) => mail);
    expect(mails.map((mail) => mail.to)).to.deep.equal(['a@test.com', 'b@test.com', 'a@test.com', 'b@test.com']);
    expect(mails.every((mail) => mail.subject.endsWith(' Template'))).to.equal(true);
  });

  it('skips team members and retry rows when every page succeeds', async () => {
    const calls: CallLog = {};
    const consumer = buildWebhookConsumer({ calls, failedPages: [] });

    await consumer.message({ content: JSON.stringify({ uploadId: UPLOAD_ID }) });

    expect(calls['webhooklogs.createMany']).to.have.length(1);
    expect(calls['environments.getProjectTeamMembers']).to.equal(undefined);
    expect(calls['failedwebhookretryrequests.createMany']).to.equal(undefined);
    expect(calls['email.sendEmail']).to.equal(undefined);
  });

  it('reads the upload with only the used fields and no email lookup', async () => {
    const calls: CallLog = {};
    const consumer = buildWebhookConsumer({ calls, failedPages: [] });

    await consumer.message({ content: JSON.stringify({ uploadId: UPLOAD_ID }) });

    const [, options] = calls['uploads.getUploadProcessInformation'][0];
    expect(options.fileSelect).to.equal('originalName');
    expect(options.select.split(' ')).to.include.members(['_templateId', 'customSchema', 'status']);
    expect(calls['templates.findById']).to.deep.equal([[TEMPLATE_ID, 'name _projectId']]);
  });
});

function buildFailedWebhookConsumer({ calls, row }: { calls: CallLog; row: any }) {
  const consumer = new SendFailedWebhookDataConsumer() as any;
  consumer.failedWebhookRetryRequestsRepository = createStub(calls, 'failedwebhookretryrequests', {
    findOne: () => row,
    create: (created: any) => created,
    delete: () => row,
  });
  consumer.webhookLogRepository = createStub(calls, 'webhooklogs', { create: (log: any) => log });
  consumer.uploadRepository = createStub(calls, 'uploads', { getUserEmailFromUploadId: () => 'owner@test.com' });
  consumer.emailService = {
    getEmailContent: ({ data }: any) => `html:${data.importId}`,
    sendEmail: async (mail: any) => {
      calls['email.sendEmail'] = calls['email.sendEmail'] || [];
      calls['email.sendEmail'].push([mail]);
    },
  };
  consumer.makeApiCall = async ({ uploadId, page }: any) => {
    calls['http.call'] = calls['http.call'] || [];
    calls['http.call'].push([page]);

    return { _uploadId: uploadId, pageNumber: page, status: StatusEnum.FAILED, error: { error: 'down' } };
  };

  return consumer;
}

describe('DB batching - SendFailedWebhookDataConsumer (C6)', () => {
  it('copies _uploadId, importName and error into the re-created retry row', async () => {
    const calls: CallLog = {};
    const row = {
      _id: 'retry-1',
      _webhookLogId: 'log-1',
      _uploadId: UPLOAD_ID,
      importName: 'Template',
      error: { error: 'first failure' },
      retryCount: 3,
      retryInterval: 5,
      dataContent: { uploadId: UPLOAD_ID, page: 2, url: 'https://example.com/hook', data: {} },
    };
    const consumer = buildFailedWebhookConsumer({ calls, row });

    await consumer.message({ content: JSON.stringify('retry-1') });

    const created = calls['failedwebhookretryrequests.create'][0][0];
    expect(created._uploadId).to.equal(UPLOAD_ID);
    expect(created.importName).to.equal('Template');
    expect(created.error).to.deep.equal({ error: 'first failure' });
    expect(created.retryCount).to.equal(2);
    expect(calls['email.sendEmail'][0][0].html).to.equal(`html:${UPLOAD_ID}`);
    expect(calls['failedwebhookretryrequests.findOne'][0][1]).to.be.a('string');
    expect(calls['failedwebhookretryrequests.delete']).to.deep.equal([[{ _id: 'retry-1' }]]);
  });

  it('acks a duplicate message whose row was already deleted without calling the webhook', async () => {
    const calls: CallLog = {};
    const consumer = buildFailedWebhookConsumer({ calls, row: null });

    await consumer.message({ content: JSON.stringify('retry-gone') });

    expect(calls['http.call']).to.equal(undefined);
    expect(calls['webhooklogs.create']).to.equal(undefined);
    expect(calls['failedwebhookretryrequests.delete']).to.equal(undefined);
  });
});

describe('DB batching - SendBubbleDataConsumer (C4)', () => {
  it('reads upload and template once each and gets the email by project id', async () => {
    const calls: CallLog = {};
    const consumer = new SendBubbleDataConsumer() as any;
    consumer.uploadRepository = createStub(calls, 'uploads', {
      getUploadProcessInformation: () => ({ _templateId: TEMPLATE_ID, customSchema: '[]' }),
      getUserEmailFromUploadId: () => 'wrong@test.com',
      getUserEmailFromProjectId: () => 'owner@test.com',
    });
    consumer.templateRepository = createStub(calls, 'templates', {
      findById: () => ({ name: 'Template', _projectId: PROJECT_ID }),
    });
    consumer.bubbleDestinationRepository = createStub(calls, 'bubbledestinations', {
      findOne: () => ({ bubbleAppUrl: 'https://app.bubbleapps.io/api', apiPrivateKey: 'key' }),
    });

    const cachedData = await consumer.getInitialCachedData(UPLOAD_ID);

    expect(cachedData.email).to.equal('owner@test.com');
    expect(calls['uploads.getUploadProcessInformation']).to.have.length(1);
    expect(calls['uploads.getUploadProcessInformation'][0][1].fileSelect).to.equal(false);
    expect(calls['uploads.getUserEmailFromUploadId']).to.equal(undefined);
    expect(calls['uploads.getUserEmailFromProjectId']).to.deep.equal([[PROJECT_ID]]);
    expect(calls['templates.findById']).to.deep.equal([[TEMPLATE_ID, 'name _projectId']]);
    expect(calls['bubbledestinations.findOne'][0][1]).to.equal('bubbleAppUrl apiPrivateKey');
  });
});

describe('DB batching - EndImportConsumer (C5)', () => {
  function buildEndImportConsumer(calls: CallLog) {
    const consumer = new EndImportConsumer() as any;
    consumer.convertRecordsToJsonFile = async () => undefined;
    consumer.paymentAPIService = createStub(calls, 'payment', { checkEvent: () => false });
    consumer.uploadRepository = createStub(calls, 'uploads', {
      getUserEmailFromProjectId: () => 'owner@test.com',
      getUserEmailFromUploadId: () => 'owner@test.com',
    });

    return consumer;
  }

  it('uses the project id from the message when it is sent', async () => {
    const calls: CallLog = {};
    const consumer = buildEndImportConsumer(calls);

    await consumer.message({
      content: JSON.stringify({ uploadId: UPLOAD_ID, destination: DestinationsEnum.WEBHOOK, projectId: PROJECT_ID }),
    });

    expect(calls['uploads.getUserEmailFromProjectId']).to.deep.equal([[PROJECT_ID]]);
    expect(calls['uploads.getUserEmailFromUploadId']).to.equal(undefined);
    expect(calls['payment.checkEvent']).to.deep.equal([[{ email: 'owner@test.com' }]]);
  });

  it('falls back to the upload id for old messages without a project id', async () => {
    const calls: CallLog = {};
    const consumer = buildEndImportConsumer(calls);

    await consumer.message({ content: JSON.stringify({ uploadId: UPLOAD_ID, destination: DestinationsEnum.WEBHOOK }) });

    expect(calls['uploads.getUserEmailFromUploadId']).to.deep.equal([[UPLOAD_ID]]);
    expect(calls['uploads.getUserEmailFromProjectId']).to.equal(undefined);
  });
});
