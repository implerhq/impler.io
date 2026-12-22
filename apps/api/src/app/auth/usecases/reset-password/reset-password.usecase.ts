import * as bcrypt from 'bcryptjs';
import { Injectable } from '@nestjs/common';
import { isBefore, subDays } from 'date-fns';
import { EnvironmentRepository, UserRepository } from '@impler/dal';

import { ResetPasswordCommand } from './reset-password.command';
import { ApiException } from '@shared/exceptions/api.exception';
import { AuthService } from '../../services/auth.service';
import { SCREENS, UserRolesEnum } from '@impler/shared';

@Injectable()
export class ResetPassword {
  constructor(
    private userRepository: UserRepository,
    private authService: AuthService,
    private environmentRepository: EnvironmentRepository
  ) {}

  async execute(command: ResetPasswordCommand): Promise<{ token: string; screen: SCREENS }> {
    const user = await this.userRepository.findUserByToken(
      command.token,
      '_id email firstName lastName isEmailVerified resetTokenDate'
    );
    if (!user) {
      throw new ApiException('Bad token provided');
    }

    if (user.resetTokenDate && isBefore(new Date(user.resetTokenDate), subDays(new Date(), 7))) {
      throw new ApiException('Token has expired');
    }

    const passwordHash = await bcrypt.hash(command.password, 10);

    await this.userRepository.update(
      {
        _id: user._id,
      },
      {
        $set: {
          password: passwordHash,
        },
        $unset: {
          resetToken: 1,
          resetTokenDate: 1,
          resetTokenCount: '',
        },
      }
    );

    const apiKey = await this.environmentRepository.getApiKeyForUserId(user._id);

    return {
      screen: apiKey ? SCREENS.HOME : SCREENS.ONBOARD,
      token: this.authService.getSignedToken(
        {
          _id: user._id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: apiKey?.role as UserRolesEnum,
          accessToken: apiKey?.apiKey,
          isEmailVerified: user.isEmailVerified,
        },
        apiKey?.projectId
      ),
    };
  }
}
