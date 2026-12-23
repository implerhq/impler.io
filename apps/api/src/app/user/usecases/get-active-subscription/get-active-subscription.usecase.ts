import * as dayjs from 'dayjs';
import { Injectable } from '@nestjs/common';
import { DATE_FORMATS } from '@shared/constants';
import { ISubscriptionData } from '@impler/shared';
import { PaymentAPIService } from '@impler/services';
import { EnvironmentRepository } from '@impler/dal';

@Injectable()
export class GetActiveSubscription {
  constructor(
    private paymentApiService: PaymentAPIService,
    private environmentRepository: EnvironmentRepository
  ) {}

  async execute(projectId: string): Promise<ISubscriptionData> {
    const teamOwner = await this.environmentRepository.getTeamOwnerDetails(projectId);
    // A project without an owner has no subscription to look up
    if (!teamOwner?._userId?.email) return null;

    const activeSubscription = await this.paymentApiService.fetchActiveSubscription(teamOwner._userId.email);
    if (!activeSubscription) {
      return null;
    }

    activeSubscription.expiryDate = dayjs(activeSubscription.expiryDate).format(DATE_FORMATS.COMMON);

    return activeSubscription;
  }
}
