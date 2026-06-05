import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';
import { AuthService } from '../auth.service';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';

function makeConfig(secret: string | undefined): ConfigService {
  return {
    get: jest.fn((key: string) => (key === 'jwt' ? { secret } : undefined)),
  } as unknown as ConfigService;
}

describe('JwtStrategy', () => {
  it('should_throw_when_jwt_secret_is_not_configured', () => {
    expect(
      () => new JwtStrategy({} as unknown as AuthService, makeConfig(undefined))
    ).toThrow('JWT_SECRET is not configured');
  });

  it('should_return_the_user_when_payload_resolves_to_an_active_user', async () => {
    const activeUser = { id: 'u1' } as User;
    const authService = {
      validateUser: jest.fn().mockResolvedValue(activeUser),
    } as unknown as AuthService;
    const strategy = new JwtStrategy(authService, makeConfig('secret'));

    await expect(
      strategy.validate({ sub: 'u1', email: 'e', tier: 'free' })
    ).resolves.toBe(activeUser);
  });

  it('should_throw_unauthorized_when_payload_does_not_resolve_to_a_user', async () => {
    const authService = {
      validateUser: jest.fn().mockResolvedValue(null),
    } as unknown as AuthService;
    const strategy = new JwtStrategy(authService, makeConfig('secret'));

    await expect(
      strategy.validate({ sub: 'ghost', email: 'e', tier: 'free' })
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
