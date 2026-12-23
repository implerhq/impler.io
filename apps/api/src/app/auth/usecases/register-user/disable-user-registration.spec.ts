import { expect } from 'chai';
import { ForbiddenException } from '@nestjs/common';

import { RegisterUser } from './register-user.usecase';
import { APIMessages } from '../../../shared/constants';
import { AuthService } from '../../services/auth.service';

// #724: DISABLE_USER_REGISTRATION=true blocks new accounts (email and GitHub) but not existing users
describe('DISABLE_USER_REGISTRATION (#724)', () => {
  const original = process.env.DISABLE_USER_REGISTRATION;
  afterEach(() => {
    if (original === undefined) delete process.env.DISABLE_USER_REGISTRATION;
    else process.env.DISABLE_USER_REGISTRATION = original;
  });

  const repositoryCalls: string[] = [];
  const userRepository = {
    findOne: async (query: { email: string }) => {
      repositoryCalls.push('findOne');

      return query.email === 'existing@shop.com' ? { _id: 'u1', email: 'existing@shop.com', firstName: 'E' } : null;
    },
    create: async (data: Record<string, unknown>) => {
      repositoryCalls.push('create');

      return { _id: 'u2', ...data };
    },
  };
  const environmentRepository = { getApiKeyForUserId: async () => null };
  const jwtService = { sign: () => 'token' };
  const authService = new AuthService(jwtService as any, userRepository as any, environmentRepository as any, {} as any);

  const catchError = async (run: () => Promise<unknown>) => {
    try {
      await run();

      return null;
    } catch (error) {
      return error;
    }
  };

  it('blocks email sign-up with a 403 and the clear message, before any DB call', async () => {
    process.env.DISABLE_USER_REGISTRATION = 'true';
    repositoryCalls.length = 0;
    const registerUser = new RegisterUser(authService, {} as any, userRepository as any);
    const error = await catchError(() =>
      registerUser.execute({ firstName: 'A', lastName: 'B', email: 'new@shop.com', password: 'Str0ng!Passw0rd' } as any)
    );

    expect(error).to.be.instanceOf(ForbiddenException);
    expect(error.message).to.equal(APIMessages.USER_REGISTRATION_DISABLED);
    expect(repositoryCalls).to.deep.equal([]);
  });

  it('blocks a new GitHub user and creates nothing', async () => {
    process.env.DISABLE_USER_REGISTRATION = 'TRUE';
    repositoryCalls.length = 0;
    const error = await catchError(() =>
      authService.authenticate({ profile: { email: 'new@shop.com', firstName: 'N', lastName: 'U' } } as any)
    );

    expect(error).to.be.instanceOf(ForbiddenException);
    expect(repositoryCalls).to.not.include('create');
  });

  it('still lets an existing GitHub user log in', async () => {
    process.env.DISABLE_USER_REGISTRATION = 'true';
    const result = await authService.authenticate({ profile: { email: 'existing@shop.com' } } as any);

    expect(result.userCreated).to.equal(false);
    expect(result.user.email).to.equal('existing@shop.com');
  });

  it('does not block anything when the flag is missing or false', async () => {
    delete process.env.DISABLE_USER_REGISTRATION;
    repositoryCalls.length = 0;
    const created = await authService.authenticate({ profile: { email: 'new@shop.com' } } as any);
    process.env.DISABLE_USER_REGISTRATION = 'false';
    const createdAgain = await authService.authenticate({ profile: { email: 'other@shop.com' } } as any);

    expect(created.userCreated).to.equal(true);
    expect(createdAgain.userCreated).to.equal(true);
  });
});
