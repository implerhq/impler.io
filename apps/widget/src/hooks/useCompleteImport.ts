import { useRef } from 'react';
import { useMutation } from '@tanstack/react-query';

import { notifier } from '@util';
import { IUpload } from '@impler/client';
import { logAmplitudeEvent } from '@amplitude';
import { IErrorObject } from '@impler/shared';
import { useAppState } from '@store/app.context';
import { useAPIState } from '@store/api.context';

interface IUseCompleteImportProps {
  onNext?: (uploadInfo: IUpload, importedData: Record<string, any>[]) => void;
}

export const useCompleteImport = ({ onNext }: IUseCompleteImportProps) => {
  const { api } = useAPIState();
  const { uploadInfo, setUploadInfo, host, maxRecords } = useAppState();
  // the upload whose confirm was sent; it is cleared only when the confirm fails, so it can be tried again
  const confirmedUploadRef = useRef<string | null>(null);
  const { isLoading: isCompleteImportLoading, mutate: confirmReview } = useMutation<
    {
      email: string;
      uploadInfo: IUpload;
      importedData: Record<string, any>[];
      maxRecords?: number;
    },
    IErrorObject,
    void,
    [string]
    // eslint-disable-next-line prettier/prettier
  >([`confirm:${uploadInfo._id}`], () => api.confirmReview(uploadInfo._id, maxRecords), {
    onSuccess(uploadData) {
      logAmplitudeEvent('RECORDS', {
        type: 'invalid',
        host,
        email: uploadData.email,
        records: uploadData.uploadInfo.invalidRecords,
      });
      logAmplitudeEvent('RECORDS', {
        type: 'valid',
        host,
        email: uploadData.email,
        records: uploadData.uploadInfo.totalRecords - uploadData.uploadInfo.invalidRecords,
      });
      setUploadInfo(uploadData.uploadInfo);
      onNext?.(uploadData.uploadInfo, uploadData.importedData);
    },
    onError(error: IErrorObject) {
      confirmedUploadRef.current = null;
      notifier.showError({ message: error.message, title: error.error });
    },
  });

  // one confirm per upload even on a double-click; a second one is rejected and its error shows over the success screen
  const completeImport = () => {
    if (confirmedUploadRef.current === uploadInfo._id) return;
    confirmedUploadRef.current = uploadInfo._id;
    confirmReview();
  };

  return { isCompleteImportLoading, completeImport };
};
