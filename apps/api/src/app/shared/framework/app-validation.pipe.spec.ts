import { expect } from 'chai';
import { BadRequestException } from '@nestjs/common';

import { AppValidationPipe } from './app-validation.pipe';
import { LoginUserDto } from '../../auth/dtos/login-user.dto';

const validateBody = async (body: unknown) => {
  const pipe = new AppValidationPipe({ transform: true, whitelist: true });
  try {
    await pipe.transform(body, { type: 'body', metatype: LoginUserDto });

    return null;
  } catch (error) {
    return error;
  }
};

describe('AppValidationPipe', () => {
  it('says "<field> is required" instead of "should not be null or undefined"', async () => {
    const error = await validateBody({});
    const response = error.getResponse();

    expect(error).to.be.instanceOf(BadRequestException);
    expect(response.message).to.include('email is required');
    expect(response.message).to.include('password is required');
    expect(JSON.stringify(response)).to.not.include('undefined');
  });

  it('keeps the default 400 body shape and the other messages', async () => {
    const error = await validateBody({ email: 'not-an-email', password: 'Str0ng!Passw0rd' });
    const response = error.getResponse();

    expect(Object.keys(response).sort()).to.deep.equal(['error', 'message', 'statusCode']);
    expect(response.statusCode).to.equal(400);
    expect(response.error).to.equal('Bad Request');
    expect(response.message).to.include('email must be an email');
  });

  it('passes a valid body through', async () => {
    const error = await validateBody({ email: 'owner@shop.com', password: 'Str0ng!Passw0rd' });

    expect(error).to.equal(null);
  });
});
