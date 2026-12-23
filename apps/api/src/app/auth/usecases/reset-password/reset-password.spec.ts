import { expect } from 'chai';
import { SCREENS } from '@impler/shared';
import { ResetPassword } from './reset-password.usecase';

const user = { _id: 'u1', email: 'a@x.io', firstName: 'a', lastName: 'b', isEmailVerified: true };

function createResetPassword({ apiKey, foundUser = user }: { apiKey: unknown; foundUser?: unknown }) {
  const calls = { findUserByToken: [], update: 0, getApiKeyForUserId: 0, signed: [] };
  const userRepository = {
    findUserByToken: async (...args) => {
      calls.findUserByToken.push(args);

      return foundUser;
    },
    update: async () => {
      calls.update++;
    },
  };
  const environmentRepository = {
    getApiKeyForUserId: async () => {
      calls.getApiKeyForUserId++;

      return apiKey;
    },
  };
  const authService = {
    getSignedToken: (payload, projectId) => {
      calls.signed.push({ payload, projectId });

      return 'Bearer token';
    },
  };

  return {
    calls,
    resetPassword: new ResetPassword(userRepository as any, authService as any, environmentRepository as any),
  };
}

describe('ResetPassword - screen and token from one environment read', () => {
  it('sends a user without a project to ONBOARD (the unawaited promise always gave HOME)', async () => {
    const { calls, resetPassword } = createResetPassword({ apiKey: null });
    const result = await resetPassword.execute({ token: 't', password: 'Password@123' } as any);

    expect(result).to.deep.equal({ screen: SCREENS.ONBOARD, token: 'Bearer token' });
    expect(calls.getApiKeyForUserId).to.equal(1);
    expect(calls.signed[0].projectId).to.equal(undefined);
  });

  it('sends a user with a project to HOME and signs the token with its key, role and project', async () => {
    const { calls, resetPassword } = createResetPassword({ apiKey: { projectId: 'p1', apiKey: 'k1', role: 'ADMIN' } });
    const result = await resetPassword.execute({ token: 't', password: 'Password@123' } as any);

    expect(result.screen).to.equal(SCREENS.HOME);
    expect(calls.getApiKeyForUserId).to.equal(1);
    expect(calls.update).to.equal(1);
    expect(calls.signed[0]).to.deep.equal({
      payload: {
        _id: 'u1',
        email: 'a@x.io',
        firstName: 'a',
        lastName: 'b',
        role: 'ADMIN',
        accessToken: 'k1',
        isEmailVerified: true,
      },
      projectId: 'p1',
    });
    expect(calls.findUserByToken[0][1]).to.equal('_id email firstName lastName isEmailVerified resetTokenDate');
  });

  it('keeps the bad token error and does not write when the token is unknown', async () => {
    const { calls, resetPassword } = createResetPassword({ apiKey: null, foundUser: null });
    const error = await resetPassword.execute({ token: 't', password: 'Password@123' } as any).catch((err) => err);

    expect(error.message).to.equal('Bad token provided');
    expect(calls.update).to.equal(0);
    expect(calls.getApiKeyForUserId).to.equal(0);
  });

  it('keeps the expired token error', async () => {
    const oldUser = { ...user, resetTokenDate: new Date('2000-01-01').toISOString() };
    const { calls, resetPassword } = createResetPassword({ apiKey: null, foundUser: oldUser });
    const error = await resetPassword.execute({ token: 't', password: 'Password@123' } as any).catch((err) => err);

    expect(error.message).to.equal('Token has expired');
    expect(calls.update).to.equal(0);
  });
});
