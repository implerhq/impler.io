import { IUpload } from '@impler/client';
import { EventTypesEnum, IUserJob } from '@impler/shared';

// The host's origin, learnt from its SHOW_WIDGET message; until then only WIDGET_READY (no data) goes to '*'.
let parentOrigin = '*';

export function setParentOrigin(origin?: string) {
  if (origin && origin !== 'null') parentOrigin = origin;
}

function postToParent(message: Record<string, unknown>) {
  window.parent.postMessage(message, parentOrigin);
}

export function Ready() {
  postToParent({ type: EventTypesEnum.WIDGET_READY });
}
export function Close() {
  postToParent({ type: EventTypesEnum.CLOSE_WIDGET });
}
export function AuthenticationValid() {
  postToParent({ type: EventTypesEnum.AUTHENTICATION_VALID });
}
export function AuthenticationError(message: string) {
  postToParent({ type: EventTypesEnum.AUTHENTICATION_ERROR, value: { message } });
}
export function UploadStarted(value: { uploadId: string; templateId: string }) {
  postToParent({ type: EventTypesEnum.UPLOAD_STARTED, value });
}
export function UploadTerminated(value: { uploadId: string }) {
  postToParent({ type: EventTypesEnum.UPLOAD_TERMINATED, value });
}
export function UploadCompleted(value: IUpload) {
  postToParent({ type: EventTypesEnum.UPLOAD_COMPLETED, value });
}
export function DataImported(value: Record<string, any>[]) {
  postToParent({ type: EventTypesEnum.DATA_IMPORTED, value });
}
export function ImportJobCreated(value: IUserJob) {
  postToParent({ type: EventTypesEnum.IMPORT_JOB_CREATED, value });
}
export function UploadSuccess(value: { uploadId: string; rowCount: number }) {
  postToParent({ type: EventTypesEnum.UPLOAD_SUCCESS, value });
}
export function UploadError(value: { errorCode: number; errorMessage: string }) {
  postToParent({ type: EventTypesEnum.UPLOAD_ERROR, value });
}

export function UploadStatusSuccess(value: { uploadId: string; rowCount: number }) {
  postToParent({
    source: 'impler-embed',
    type: 'UPLOAD_STATUS',
    payload: {
      status: 'SUCCESS',
      meta: {
        uploadId: value.uploadId,
        rowCount: value.rowCount,
        timestamp: new Date().toISOString(),
      },
    },
  });
}

export function UploadStatusError(value: { message?: string; error?: string; statusCode?: number }) {
  postToParent({
    source: 'impler-embed',
    type: 'UPLOAD_STATUS',
    payload: {
      status: 'ERROR',
      meta: {
        errorCode: value.statusCode || 500,
        errorMessage: value.message || value.error || 'Unknown Network Error',
        timestamp: new Date().toISOString(),
      },
    },
  });
}
