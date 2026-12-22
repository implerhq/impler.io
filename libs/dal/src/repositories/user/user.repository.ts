import { createHash } from 'crypto';
import { BaseRepository } from '../base-repository';
import { UserEntity, IUserResetTokenCount } from './user.entity';
import { User } from './user.schema';

export class UserRepository extends BaseRepository<UserEntity> {
  constructor() {
    super(User, UserEntity);
  }

  private hashResetToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  async findByEmail(email: string, select?: string): Promise<UserEntity | null> {
    return this.findOne({ email }, select);
  }

  async findUserByToken(token: string, select?: string) {
    return await this.findOne({ resetToken: this.hashResetToken(token) }, select);
  }

  async updatePasswordResetToken(userId: string, token: string, resetTokenCount: IUserResetTokenCount) {
    return await this.update(
      {
        _id: userId,
      },
      {
        $set: {
          resetToken: this.hashResetToken(token),
          resetTokenDate: new Date(),
          resetTokenCount,
        },
      }
    );
  }
}
