import {
  BadRequestException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationQueue } from '../../common/queues/notification.queue';
import { RedisService } from '../../common/redis/redis.service';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    refreshToken: {
      create: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    passwordResetToken: {
      create: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
    emailVerificationToken: {
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      deleteMany: jest.Mock;
    };
    oAuthAccount: {
      findUnique: jest.Mock;
      create: jest.Mock;
    };
    subscription: {
      create: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let jwtService: {
    signAsync: jest.Mock;
  };
  let configService: {
    get: jest.Mock;
  };
  let notificationQueue: {
    emailQueue: {
      add: jest.Mock;
    };
  };
  let redisService: {
    checkRateLimit: jest.Mock;
    get: jest.Mock;
    set: jest.Mock;
    delete: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      refreshToken: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      passwordResetToken: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      emailVerificationToken: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
      oAuthAccount: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      subscription: {
        create: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    jwtService = {
      signAsync: jest.fn().mockResolvedValue('access-token'),
    };

    configService = {
      get: jest.fn((key: string) => {
        if (key === 'jwt') {
          return {
            secret: 'test-secret',
            expiresIn: '1h',
            refreshExpiresIn: '30d',
            refreshCookieName: 'refresh_token',
          };
        }
        return undefined;
      }),
    };

    notificationQueue = {
      emailQueue: {
        add: jest.fn().mockResolvedValue(undefined),
      },
    };

    redisService = {
      checkRateLimit: jest.fn().mockResolvedValue(false),
      get: jest.fn(),
      set: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };

    service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService,
      notificationQueue as unknown as NotificationQueue,
      redisService as unknown as RedisService,
    );
  });

  it.each(['google', 'github'] as const)(
    'handles %s OAuth callback for an already linked account',
    async (provider) => {
      const req = {
        headers: { 'user-agent': 'jest-agent' },
        ip: '127.0.0.1',
      } as unknown as Request;

      prisma.oAuthAccount.findUnique.mockResolvedValue({
        user: {
          id: 'user-1',
          email: 'oauth@example.com',
          firstName: 'OAuth',
          lastName: 'User',
          status: 'active',
          subscriptions: [{ tier: 'premium' }],
        },
      });
      prisma.user.update.mockResolvedValue(undefined);
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

      const result = await service.handleOAuthCallback(
        provider,
        {
          provider,
          providerAccountId: 'provider-account-1',
          email: 'oauth@example.com',
          firstName: 'OAuth',
          lastName: 'User',
        },
        req,
      );

      expect(prisma.oAuthAccount.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            provider_providerAccountId: {
              provider,
              providerAccountId: 'provider-account-1',
            },
          },
        }),
      );
      expect(result).toMatchObject({
        user: {
          id: 'user-1',
          email: 'oauth@example.com',
          tier: 'premium',
        },
        access_token: 'access-token',
      });
      expect(result.refresh_token).toEqual(expect.any(String));
    },
  );

  it('completes forgot password flow for existing users without leaking email existence', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
    });
    prisma.passwordResetToken.create.mockResolvedValue(undefined);

    const result = await service.forgotPassword('user@example.com');

    expect(result).toEqual({
      message: 'If the email exists, a password reset link has been sent.',
    });
    expect(prisma.passwordResetToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      }),
    );
    expect(redisService.set).toHaveBeenCalledWith(
      expect.stringMatching(/^password_reset_token:/),
      expect.any(String),
      3600,
    );
    expect(notificationQueue.emailQueue.add).toHaveBeenCalledWith(
      'send-password-reset',
      expect.objectContaining({
        type: 'password_reset',
        userId: 'user-1',
        email: 'user@example.com',
        token: expect.any(String),
      }),
      expect.objectContaining({
        jobId: expect.stringMatching(/^password-reset-user-1-/),
      }),
    );
  });

  it('resets password, marks token used, and revokes all sessions', async () => {
    const resetToken = 'valid-reset-token';
    const tokenHash = createHash('sha256').update(resetToken).digest('hex');
    const oldPasswordHash = await bcrypt.hash('OldSecurePassword123!', 10);
    const bcryptTokenHash = await bcrypt.hash(resetToken, 10);

    prisma.passwordResetToken.findFirst.mockResolvedValue({
      id: 'password-reset-token-1',
      userId: 'user-1',
      tokenHash,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      usedAt: null,
      user: {
        id: 'user-1',
        passwordHash: oldPasswordHash,
      },
    });
    redisService.get.mockResolvedValue(bcryptTokenHash);

    const tx = {
      user: {
        update: jest.fn().mockResolvedValue(undefined),
      },
      passwordResetToken: {
        update: jest.fn().mockResolvedValue(undefined),
      },
      refreshToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (transactionClient: typeof tx) => Promise<void>) =>
        callback(tx),
    );

    const result = await service.resetPassword(
      resetToken,
      'NewSecurePassword123!',
    );

    expect(result).toEqual({ message: 'Password has been reset successfully' });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: { passwordHash: expect.any(String) },
      }),
    );
    expect(tx.passwordResetToken.update).toHaveBeenCalledWith({
      where: { id: 'password-reset-token-1' },
      data: { usedAt: expect.any(Date) },
    });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      }),
    );
    expect(redisService.delete).toHaveBeenCalledWith(
      `password_reset_token:${tokenHash}`,
    );
  });

  it('verifies email token and marks account as verified', async () => {
    const verificationToken = 'verification-token';
    const tokenHash = createHash('sha256')
      .update(verificationToken)
      .digest('hex');
    const bcryptTokenHash = await bcrypt.hash(verificationToken, 10);

    prisma.emailVerificationToken.findFirst.mockResolvedValue({
      id: 'email-token-1',
      userId: 'user-1',
      tokenHash,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      usedAt: null,
      user: {
        id: 'user-1',
        emailVerified: false,
      },
    });
    redisService.get.mockResolvedValue(bcryptTokenHash);

    const tx = {
      user: {
        update: jest.fn().mockResolvedValue(undefined),
      },
      emailVerificationToken: {
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (transactionClient: typeof tx) => Promise<void>) =>
        callback(tx),
    );

    const result = await service.verifyEmail(verificationToken);

    expect(result).toEqual({ message: 'Email verified successfully' });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { emailVerified: true },
    });
    expect(tx.emailVerificationToken.update).toHaveBeenCalledWith({
      where: { id: 'email-token-1' },
      data: { usedAt: expect.any(Date) },
    });
    expect(redisService.delete).toHaveBeenCalledWith(
      `email_verification_token:${tokenHash}`,
    );
  });

  it('rate limits resend-verification requests to one per 60 seconds', async () => {
    redisService.checkRateLimit.mockResolvedValue(true);

    await expect(
      service.resendVerificationEmail('rate-limit@example.com'),
    ).rejects.toEqual(
      expect.objectContaining({
        status: HttpStatus.TOO_MANY_REQUESTS,
      }),
    );
  });

  it('throws when current password is wrong during password change', async () => {
    const currentPasswordHash = await bcrypt.hash('CurrentPassword123!', 10);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      passwordHash: currentPasswordHash,
    });

    await expect(
      service.changePassword(
        'user-1',
        'WrongCurrentPassword!',
        'NewSecurePassword123!',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rotates refresh token and preserves token family on refresh', async () => {
    const req = {
      headers: { 'user-agent': 'refresh-agent' },
      ip: '127.0.0.1',
    } as unknown as Request;

    prisma.refreshToken.findFirst.mockResolvedValue({
      id: 'refresh-old-1',
      userId: 'user-1',
      familyId: '11111111-1111-1111-1111-111111111111',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user: {
        id: 'user-1',
        email: 'user@example.com',
        firstName: 'Test',
        lastName: 'User',
        status: 'active',
        subscriptions: [{ tier: 'premium' }],
      },
    });
    prisma.refreshToken.update.mockResolvedValue(undefined);
    prisma.refreshToken.create.mockResolvedValue({ id: 'refresh-new-1' });

    const result = await service.refresh('plain-refresh-token', req);

    expect(prisma.refreshToken.update).toHaveBeenCalledWith({
      where: { id: 'refresh-old-1' },
      data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          familyId: '11111111-1111-1111-1111-111111111111',
        }),
      }),
    );
    expect(result).toMatchObject({
      access_token: 'access-token',
    });
    expect(result.refresh_token).toEqual(expect.any(String));
  });

  it('revokes entire token family when a revoked refresh token is reused', async () => {
    const req = {
      headers: { 'user-agent': 'replay-agent' },
      ip: '127.0.0.1',
    } as unknown as Request;

    prisma.refreshToken.findFirst.mockResolvedValue({
      id: 'refresh-revoked-1',
      userId: 'user-1',
      familyId: '22222222-2222-2222-2222-222222222222',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user: {
        id: 'user-1',
        email: 'user@example.com',
        firstName: 'Test',
        lastName: 'User',
        status: 'active',
        subscriptions: [{ tier: 'basic' }],
      },
    });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 3 });

    await expect(service.refresh('reused-refresh-token', req)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        familyId: '22222222-2222-2222-2222-222222222222',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });
  });

  it('stores refresh token family IDs as UUIDs during login', async () => {
    const passwordHash = await bcrypt.hash('SecurePassword123!', 10);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-login-1',
      email: 'login@example.com',
      firstName: 'Login',
      lastName: 'User',
      status: 'active',
      emailVerified: true,
      passwordHash,
      subscriptions: [{ tier: 'basic' }],
    });
    prisma.user.update.mockResolvedValue(undefined);
    prisma.refreshToken.create.mockResolvedValue({ id: 'refresh-login-1' });

    const req = {
      headers: { 'user-agent': 'login-agent' },
      ip: '127.0.0.1',
    } as unknown as Request;

    await service.login(
      {
        email: 'login@example.com',
        password: 'SecurePassword123!',
      },
      req,
    );

    const refreshCreateCall = prisma.refreshToken.create.mock.calls[0];
    const familyId = refreshCreateCall?.[0]?.data?.familyId as string | undefined;
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    expect(familyId).toMatch(uuidRegex);
  });

  it('rejects invalid GitHub noreply emails during OAuth callback', async () => {
    const req = {
      headers: { 'user-agent': 'oauth-agent' },
      ip: '127.0.0.1',
    } as unknown as Request;

    await expect(
      service.handleOAuthCallback(
        'github',
        {
          provider: 'github',
          providerAccountId: 'github-user-1',
          email: 'dev@users.noreply.github.com',
          firstName: 'Dev',
          lastName: 'User',
        },
        req,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws 429 error when forgot-password rate limit is exceeded', async () => {
    redisService.checkRateLimit.mockResolvedValue(true);

    await expect(service.forgotPassword('rate-limit@example.com')).rejects.toEqual(
      expect.objectContaining({
        status: HttpStatus.TOO_MANY_REQUESTS,
      }),
    );
  });

  it('throws HttpException on resend verification rate limits', async () => {
    redisService.checkRateLimit.mockResolvedValue(true);

    await expect(
      service.resendVerificationEmail('another-rate-limit@example.com'),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('logout revokes the active refresh token when a cookie value is provided', async () => {
    prisma.refreshToken.findFirst.mockResolvedValue({
      id: 'refresh-logout-1',
      tokenHash: 'hashed',
      revokedAt: null,
    });
    prisma.refreshToken.update.mockResolvedValue(undefined);

    await expect(service.logout('cookie-refresh-token')).resolves.toEqual({
      message: 'Logged out successfully',
    });

    expect(prisma.refreshToken.update).toHaveBeenCalledWith({
      where: { id: 'refresh-logout-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('logout is idempotent when no refresh cookie is present', async () => {
    await expect(service.logout(undefined)).resolves.toEqual({
      message: 'Logged out successfully',
    });
    expect(prisma.refreshToken.findFirst).not.toHaveBeenCalled();
  });
});
