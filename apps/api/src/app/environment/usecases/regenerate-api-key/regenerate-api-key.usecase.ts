import { Injectable } from '@nestjs/common';
import { IJwtPayload, UserRolesEnum } from '@impler/shared';
import { EnvironmentRepository } from '@impler/dal';
import { AuthService } from 'app/auth/services/auth.service';
import { GenerateUniqueApiKey } from '../generate-api-key/generate-api-key.usecase';

@Injectable()
export class RegenerateAPIKey {
  constructor(
    private authService: AuthService,
    private generateUniqueApiKey: GenerateUniqueApiKey,
    private environmentRepository: EnvironmentRepository
  ) {}

  async execute(userInfo: IJwtPayload) {
    const { apiKey: accessToken } = await this.generateUniqueApiKey.execute({
      writeWithKey: (key) =>
        this.environmentRepository.update(
          {
            _projectId: userInfo._projectId,
            'apiKeys._userId': userInfo._id,
          },
          {
            // The project-level key is what API-key auth checks; the old key stops working at once.
            $set: {
              key,
            },
          }
        ),
    });
    const token = this.authService.getSignedToken(
      {
        _id: userInfo._id,
        email: userInfo.email,
        firstName: userInfo.firstName,
        lastName: userInfo.lastName,
        role: userInfo.role as UserRolesEnum,
        profilePicture: userInfo.profilePicture,
        isEmailVerified: userInfo.isEmailVerified,
        accessToken,
      },
      userInfo._projectId
    );

    return {
      token,
      accessToken,
    };
  }
}
