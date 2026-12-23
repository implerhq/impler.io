import { JwtService } from '@nestjs/jwt';
import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';

import { IJwtPayload, UserRolesEnum } from '@impler/shared';
import { APIMessages, CONSTANTS, LEAD_SIGNUP_USING } from '@shared/constants';
import { isUserRegistrationDisabled } from '@shared/helpers/common.helper';
import { UserEntity, UserRepository, EnvironmentRepository, ProjectRepository } from '@impler/dal';
import { UserNotFoundException } from '@shared/exceptions/user-not-found.exception';
import { IAuthenticationData, IStrategyResponse } from '@shared/types/auth.types';

@Injectable()
export class AuthService {
  constructor(
    private jwtService: JwtService,
    private userRepository: UserRepository,
    private environmentRepository: EnvironmentRepository,
    private projectRepository: ProjectRepository
  ) {}

  async authenticate({ profile, provider }: IAuthenticationData): Promise<IStrategyResponse> {
    let showAddProject = false;
    let userCreated = false;
    // get or create the user
    let user = await this.userRepository.findOne(
      { email: profile.email },
      '_id email firstName lastName profilePicture isEmailVerified'
    );

    if (!user) {
      if (isUserRegistrationDisabled()) throw new ForbiddenException(APIMessages.USER_REGISTRATION_DISABLED);
      const userObj: Partial<UserEntity> = {
        email: profile.email,
        isEmailVerified: true,
        firstName: profile.firstName,
        lastName: profile.lastName,
        signupMethod: LEAD_SIGNUP_USING.GITHUB,
        profilePicture: profile.avatar_url,
        role: UserRolesEnum.ADMIN,
        ...(provider ? { tokens: [provider] } : {}),
      };
      user = await this.userRepository.create(userObj);
      userCreated = true;
    }
    if (!user) {
      throw new UserNotFoundException();
    }
    const apiKey = await this.environmentRepository.getApiKeyForUserId(user._id);
    if (!apiKey) {
      showAddProject = true;
    }

    return {
      user,
      userCreated,
      showAddProject,
      token: this.getSignedToken(
        {
          _id: user._id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: apiKey?.role as UserRolesEnum,
          profilePicture: user.profilePicture,
          accessToken: apiKey?.apiKey,
          isEmailVerified: user.isEmailVerified,
        },
        apiKey?.projectId
      ),
    };
  }

  getSignedToken(
    user: {
      _id: string;
      firstName: string;
      lastName: string;
      email: string;
      role?: UserRolesEnum;
      isEmailVerified: boolean;
      profilePicture?: string;
      accessToken?: string;
    },
    _projectId?: string
  ): string {
    return (
      `Bearer ` +
      this.jwtService.sign(
        {
          _id: user._id,
          _projectId,
          role: user.role,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          isEmailVerified: user.isEmailVerified,
          profilePicture: user.profilePicture,
          accessToken: user.accessToken,
        },
        {
          secret: process.env.JWT_SECRET,
          expiresIn: CONSTANTS.jwtExpiresIn,
          issuer: 'impler',
        }
      )
    );
  }

  async validateUser(payload: IJwtPayload): Promise<UserEntity> {
    // Only the user's existence is checked here
    const user = await this.userRepository.findById(payload._id, '_id');
    if (!user) throw new UnauthorizedException('User not found');

    return user;
  }

  async apiKeyAuthenticate(apiKey: string, origin?: string) {
    const environment = await this.environmentRepository.findByApiKey(apiKey, '_projectId key');
    if (!environment) throw new UnauthorizedException('API Key not found!');

    if (apiKey !== environment.key) throw new UnauthorizedException('API Key not found!');

    if (origin) {
      const project = await this.projectRepository.findById(environment._projectId, 'allowedDomains');
      if (project && project.allowedDomains && project.allowedDomains.length > 0) {
        try {
          const originUrl = new URL(origin);
          const sanitizedOrigin = `${originUrl.protocol}//${originUrl.host}`;

          const isAllowed = project.allowedDomains.some((domain) => {
            try {
              const domainUrl = new URL(domain);
              const sanitizedDomain = `${domainUrl.protocol}//${domainUrl.host}`;

              return sanitizedOrigin === sanitizedDomain;
            } catch (e) {
              // If domain in DB is not a valid URL, fallback to strict string comparison
              return sanitizedOrigin === domain.replace(/\/$/, '');
            }
          });

          if (!isAllowed) {
            throw new UnauthorizedException('Domain not allowed');
          }
        } catch (e) {
          if (e instanceof UnauthorizedException) throw e;
          throw new UnauthorizedException('Invalid Origin');
        }
      }
    }

    return environment;
  }
}
