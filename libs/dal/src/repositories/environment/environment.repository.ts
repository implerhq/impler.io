import { Model, Types } from 'mongoose';
import { UserRolesEnum } from '@impler/shared';
import { BaseRepository } from '../base-repository';
import { EnvironmentEntity } from './environment.entity';
import { Environment } from './environment.schema';
import { ProjectEntity } from '../project';
import { IUserDocument, User } from '../user/user.schema';
import { UserEntity } from '../user/user.entity';

export class EnvironmentRepository extends BaseRepository<EnvironmentEntity> {
  constructor() {
    super(Environment, EnvironmentEntity);
  }

  async addApiKey(environmentId: string, userId: string, role: string) {
    return await this.update(
      {
        _id: environmentId,
      },
      {
        $push: {
          apiKeys: {
            _userId: userId,
            role,
          },
        },
      }
    );
  }

  async findByApiKey(key: string, select?: string) {
    return await this.findOne({ key }, select);
  }

  async getUserEnvironmentProjects(userId: string): Promise<{ name: string; _id: string; isOwner: boolean }[]> {
    const environments = await Environment.find(
      {
        'apiKeys._userId': userId,
      },
      '_id apiKeys'
    ).populate('_projectId', 'name');

    return environments
      .filter((env) => env._projectId)
      .map((env) => {
        const userApiKey = env.apiKeys.find((apiKey) => apiKey._userId.toString() === String(userId));

        if (!userApiKey) {
          return null;
        }

        const project = env._projectId as unknown as ProjectEntity;

        if (!project || !project.name) {
          return null;
        }

        const result = {
          name: project.name,
          _id: project._id.toString(),
          isOwner: userApiKey.isOwner || false,
          role: userApiKey.role as UserRolesEnum,
        };

        return result;
      })
      .filter((item): item is { name: string; _id: string; isOwner: boolean; role: UserRolesEnum } => item !== null);
  }

  async getApiKeyForUserId(userId: string): Promise<{ projectId: string; apiKey: string; role: string } | null> {
    // apiKeys.$ keeps only the matched member, the one the role is read from
    const userEnvironment = await this.findOne({ 'apiKeys._userId': userId }, '_projectId key apiKeys.$');

    if (userEnvironment) {
      const userApiKey = userEnvironment.apiKeys.find((apiKey) => apiKey._userId.toString() === String(userId));

      return {
        projectId: userEnvironment._projectId,
        apiKey: userEnvironment.key,
        role: userApiKey ? userApiKey.role : null,
      };
    }

    return null;
  }

  async getProjectTeamMembers(projectId: string, userSelect = 'firstName lastName email profilePicture') {
    const environment = await Environment.findOne({ _projectId: projectId }, 'apiKeys').populate(
      'apiKeys._userId',
      userSelect
    );

    return environment.apiKeys;
  }

  async removeTeamMember(memberId: string) {
    const result = await Environment.updateOne(
      {
        'apiKeys._id': memberId,
      },
      {
        $pull: {
          apiKeys: {
            _id: memberId,
          },
        },
      }
    );

    return result;
  }
  async updateTeamMember(memberId: string, { role }: { role: UserRolesEnum }) {
    return await Environment.updateOne(
      {
        'apiKeys._id': memberId,
      },
      {
        $set: {
          'apiKeys.$.role': role,
        },
      }
    );
  }
  // The member with the project it belongs to, so callers check project access without reading members again
  async getTeamMemberDetails(memberId: string) {
    const envApiKeys = await Environment.findOne(
      {
        'apiKeys._id': new Types.ObjectId(memberId),
      },
      '_projectId apiKeys.$'
    ).populate('apiKeys._userId', 'firstName lastName email profilePicture');

    // An unknown member id must reach the caller's not-found check instead of crashing here.
    return {
      teamMember: envApiKeys?.apiKeys?.find((apiKey) => apiKey?._id?.toString() === memberId),
      _projectId: envApiKeys?._projectId?.toString(),
    };
  }

  // The owner's member entry with _userId populated to { _id, email }; only the owner's user row is read
  async getTeamOwnerDetails(projectId: string) {
    const environment = await Environment.findOne({ _projectId: projectId }, 'apiKeys').lean();
    const teamOwner = environment?.apiKeys?.find((member) => member?.isOwner);
    if (!teamOwner) return null;

    const ownerUser = await (User as Model<IUserDocument>).findById(teamOwner._userId, 'email').lean();

    return { ...teamOwner, _userId: ownerUser as UserEntity };
  }
}
