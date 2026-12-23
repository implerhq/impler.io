import { useMutation } from '@tanstack/react-query';
import { IErrorObject, IUserJob } from '@impler/shared';
import { notifier } from '@util';
import { ERROR_MESSAGES } from '@config';
import { useAPIState } from '@store/api.context';
import { useJobsInfo } from '@store/jobinfo.context';

interface IUseAutoImportPhase3Props {
  onImportJobCreate: (importJob: IUserJob) => void;
}

export function useAutoImportPhase3({ onImportJobCreate }: IUseAutoImportPhase3Props) {
  const { api } = useAPIState();
  const { jobsInfo, setJobsInfo } = useJobsInfo();

  const { mutate: updateUserJob, isLoading: isUpdateUserJobLoading } = useMutation<
    IUserJob,
    IErrorObject,
    Partial<IUserJob>
  >((jobInfo) => api.updateUserJob(jobsInfo._id, jobInfo), {
    onSuccess(updatedJobInfo) {
      setJobsInfo(updatedJobInfo);
      onImportJobCreate(updatedJobInfo);
    },
    onError(error: IErrorObject) {
      notifier.showError({
        title: error?.error || ERROR_MESSAGES.TITLE,
        message: error?.message || ERROR_MESSAGES.GENERIC,
      });
    },
  });

  return {
    updateUserJob,
    isUpdateUserJobLoading,
  };
}
