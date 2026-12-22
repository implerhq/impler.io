import { expect } from 'chai';
import { SCREENS } from '@impler/shared';
import { Verify } from './verify.usecase';
import { InvalidVerificationCodeException } from '@shared/exceptions/otp-verification.exception';

function createVerify({ updatedUser, apiKey }: { updatedUser: unknown; apiKey: unknown }) {
  const calls = { findOneAndUpdate: [], findOne: 0, getApiKeyForUserId: 0, signed: [] };
  const userRepository = {
    findOne: async () => {
      calls.findOne++;
    },
    findOneAndUpdate: async (...args) => {
      calls.findOneAndUpdate.push(args);

      return updatedUser;
    },
  };
  const environmentRepository = {
    getApiKeyForUserId: async () => {
      calls.getApiKeyForUserId++;

      return apiKey;
    },
  };
  const authService = {
    getSignedToken: (payload) => {
      calls.signed.push(payload);

      return 'Bearer token';
    },
  };

  return { calls, verify: new Verify(authService as any, userRepository as any, environmentRepository as any) };
}

describe('Verify - code check and verify in one write', () => {
  const user = { _id: 'u1', email: 'a@x.io', firstName: 'a', lastName: 'b' };

  it('verifies with one findOneAndUpdate filtered by id and code, no separate read', async () => {
    const { calls, verify } = createVerify({ updatedUser: user, apiKey: { apiKey: 'k1', role: 'ADMIN' } });
    const result = await verify.execute('u1', { code: '123456' });

    expect(result).to.deep.equal({ token: 'Bearer token', screen: SCREENS.HOME });
    expect(calls.findOne).to.equal(0);
    expect(calls.findOneAndUpdate).to.have.length(1);
    const [filter, update, options] = calls.findOneAndUpdate[0];
    expect(filter).to.deep.equal({ _id: 'u1', verificationCode: '123456' });
    expect(update).to.deep.equal({ $set: { isEmailVerified: true } });
    expect(options).to.deep.equal({ new: true, projection: '_id email firstName lastName' });
    expect(calls.signed[0]).to.deep.include({ _id: 'u1', email: 'a@x.io', isEmailVerified: true, accessToken: 'k1' });
  });

  it('sends a verified user without a project to ONBOARD', async () => {
    const { verify } = createVerify({ updatedUser: user, apiKey: null });
    const result = await verify.execute('u1', { code: '123456' });

    expect(result.screen).to.equal(SCREENS.ONBOARD);
  });

  it('throws the same InvalidVerificationCode exception on a wrong code and reads no environment', async () => {
    const { calls, verify } = createVerify({ updatedUser: null, apiKey: null });
    const error = await verify.execute('u1', { code: 'wrong' }).catch((err) => err);

    expect(error).to.be.instanceOf(InvalidVerificationCodeException);
    expect(calls.getApiKeyForUserId).to.equal(0);
  });
});
