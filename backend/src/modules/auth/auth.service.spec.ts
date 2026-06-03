import {
  BadRequestException,
  ConflictException,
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
      redisService as unknown as RedisService
    );
  });

  it.each(['google', 'github'] as const)(
    'handles %s OAuth callback for an already linked account',
    async provider => {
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
        req
      );

      expect(prisma.oAuthAccount.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            provider_providerAccountId: {
              provider,
              providerAccountId: 'provider-account-1',
            },
          },
        })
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
    }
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
      })
    );
    expect(redisService.set).toHaveBeenCalledWith(
      expect.stringMatching(/^password_reset_token:/),
      expect.any(String),
      3600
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
      })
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
        callback(tx)
    );

    const result = await service.resetPassword(
      resetToken,
      'NewSecurePassword123!'
    );

    expect(result).toEqual({ message: 'Password has been reset successfully' });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: { passwordHash: expect.any(String) },
      })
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
      })
    );
    expect(redisService.delete).toHaveBeenCalledWith(
      `password_reset_token:${tokenHash}`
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
        callback(tx)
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
      `email_verification_token:${tokenHash}`
    );
  });

  it('rate limits resend-verification requests to one per 60 seconds', async () => {
    redisService.checkRateLimit.mockResolvedValue(true);

    await expect(
      service.resendVerificationEmail('rate-limit@example.com')
    ).rejects.toEqual(
      expect.objectContaining({
        status: HttpStatus.TOO_MANY_REQUESTS,
      })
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
        'NewSecurePassword123!'
      )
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
      })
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

    await expect(
      service.refresh('reused-refresh-token', req)
    ).rejects.toBeInstanceOf(UnauthorizedException);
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
      req
    );

    const refreshCreateCall = prisma.refreshToken.create.mock.calls[0];
    const familyId = refreshCreateCall?.[0]?.data?.familyId as
      | string
      | undefined;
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
        req
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws 429 error when forgot-password rate limit is exceeded', async () => {
    redisService.checkRateLimit.mockResolvedValue(true);

    await expect(
      service.forgotPassword('rate-limit@example.com')
    ).rejects.toEqual(
      expect.objectContaining({
        status: HttpStatus.TOO_MANY_REQUESTS,
      })
    );
  });

  it('throws HttpException on resend verification rate limits', async () => {
    redisService.checkRateLimit.mockResolvedValue(true);

    await expect(
      service.resendVerificationEmail('another-rate-limit@example.com')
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

  describe('register', () => {
    const registerDto = {
      email: 'new@example.com',
      password: 'SuperSecurePassword123!',
      firstName: 'New',
      lastName: 'User',
    };

    function mockRegisterTransaction(createdUser: Record<string, unknown>) {
      const tx = {
        user: { create: jest.fn().mockResolvedValue(createdUser) },
        emailVerificationToken: {
          create: jest.fn().mockResolvedValue(undefined),
        },
        subscription: { create: jest.fn().mockResolvedValue(undefined) },
      };
      prisma.$transaction.mockImplementation(
        async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)
      );
      return tx;
    }

    it('should_reject_when_email_already_exists_on_precheck', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(service.register(registerDto)).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('should_create_user_and_send_verification_after_commit', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      mockRegisterTransaction({
        id: 'user-new',
        email: registerDto.email,
        firstName: 'New',
        lastName: 'User',
        emailVerified: false,
      });

      const result = await service.register(registerDto);

      expect(result.user).toMatchObject({
        id: 'user-new',
        tier: 'free',
        emailVerified: false,
      });
      expect(result.access_token).toBe('access-token');
      // Verification side effects happen post-commit, not inside the tx.
      expect(redisService.set).toHaveBeenCalledWith(
        expect.stringContaining('email_verification_token:'),
        expect.any(String),
        24 * 60 * 60
      );
      expect(notificationQueue.emailQueue.add).toHaveBeenCalledWith(
        'send-email-verification',
        expect.objectContaining({ userId: 'user-new' }),
        expect.any(Object)
      );
    });

    it('should_translate_unique_constraint_race_into_conflict', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockRejectedValue({ code: 'P2002' });

      await expect(service.register(registerDto)).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(notificationQueue.emailQueue.add).not.toHaveBeenCalled();
    });

    it('should_rethrow_non_unique_transaction_errors', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockRejectedValue(new Error('db exploded'));

      await expect(service.register(registerDto)).rejects.toThrow(
        'db exploded'
      );
    });
  });

  describe('login validation gates', () => {
    const loginDto = { email: 'u@example.com', password: 'pw' };
    const req = { headers: {}, ip: '127.0.0.1' } as unknown as Request;

    it('should_reject_unknown_email', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login(loginDto, req)).rejects.toThrow(
        'Invalid email or password'
      );
    });

    it('should_reject_inactive_account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        status: 'suspended',
        emailVerified: true,
        passwordHash: 'h',
        subscriptions: [],
      });
      await expect(service.login(loginDto, req)).rejects.toThrow(
        'Account is not active'
      );
    });

    it('should_reject_unverified_email', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        status: 'active',
        emailVerified: false,
        passwordHash: 'h',
        subscriptions: [],
      });
      await expect(service.login(loginDto, req)).rejects.toThrow(
        'Email is not verified'
      );
    });

    it('should_reject_account_without_password_hash', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        status: 'active',
        emailVerified: true,
        passwordHash: null,
        subscriptions: [],
      });
      await expect(service.login(loginDto, req)).rejects.toThrow(
        'Invalid email or password'
      );
    });

    it('should_reject_wrong_password', async () => {
      const hash = await bcrypt.hash('correct-password', 10);
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        status: 'active',
        emailVerified: true,
        passwordHash: hash,
        subscriptions: [],
      });
      await expect(
        service.login({ email: 'u@example.com', password: 'wrong' }, req)
      ).rejects.toThrow('Invalid email or password');
    });
  });

  describe('changePassword', () => {
    it('should_reject_when_current_password_user_has_no_password', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        passwordHash: null,
      });
      await expect(
        service.changePassword('u1', 'cur', 'NewSecurePassword123!')
      ).rejects.toThrow('does not have a password set');
    });

    it('should_reject_when_new_password_too_short', async () => {
      const hash = await bcrypt.hash('current-password', 10);
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        passwordHash: hash,
      });
      await expect(
        service.changePassword('u1', 'current-password', 'short')
      ).rejects.toThrow('at least 12 characters');
    });

    it('should_reject_when_new_password_same_as_current', async () => {
      const hash = await bcrypt.hash('SameSecurePassword123!', 10);
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        passwordHash: hash,
      });
      await expect(
        service.changePassword(
          'u1',
          'SameSecurePassword123!',
          'SameSecurePassword123!'
        )
      ).rejects.toThrow('must be different');
    });

    it('should_update_password_and_revoke_sessions_on_success', async () => {
      const hash = await bcrypt.hash('CurrentSecurePass123!', 10);
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        passwordHash: hash,
      });
      const tx = {
        user: { update: jest.fn().mockResolvedValue(undefined) },
        refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
      };
      prisma.$transaction.mockImplementation(
        async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)
      );

      const result = await service.changePassword(
        'u1',
        'CurrentSecurePass123!',
        'BrandNewSecurePass123!'
      );

      expect(result).toEqual({ message: 'Password changed successfully' });
      expect(tx.refreshToken.updateMany).toHaveBeenCalled();
    });

    it('should_reject_for_unknown_user', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(
        service.changePassword('ghost', 'cur', 'NewSecurePassword123!')
      ).rejects.toThrow('User not found');
    });
  });

  describe('getCurrentUser and validateUser', () => {
    it('should_return_profile_with_resolved_tier', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'u@example.com',
        firstName: 'A',
        lastName: 'B',
        emailVerified: true,
        createdAt: new Date(),
        lastLogin: null,
        subscriptions: [{ tier: 'premium' }],
      });

      await expect(service.getCurrentUser('u1')).resolves.toMatchObject({
        id: 'u1',
        tier: 'premium',
      });
    });

    it('should_reject_unknown_current_user', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.getCurrentUser('ghost')).rejects.toThrow(
        'User not found'
      );
    });

    it('should_return_null_from_validateUser_for_inactive_or_missing', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.validateUser({ sub: 'x', email: 'e', tier: 'free' })
      ).resolves.toBeNull();

      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u1',
        status: 'suspended',
        subscriptions: [],
      });
      await expect(
        service.validateUser({ sub: 'u1', email: 'e', tier: 'free' })
      ).resolves.toBeNull();
    });

    it('should_return_user_from_validateUser_for_active', async () => {
      const activeUser = { id: 'u1', status: 'active', subscriptions: [] };
      prisma.user.findUnique.mockResolvedValue(activeUser);
      await expect(
        service.validateUser({ sub: 'u1', email: 'e', tier: 'free' })
      ).resolves.toBe(activeUser);
    });
  });

  describe('handleOAuthCallback flows', () => {
    const req = { headers: {}, ip: '10.0.0.1' } as unknown as Request;
    const profile = {
      provider: 'google',
      providerAccountId: 'g-123',
      email: 'oauth@example.com',
      firstName: 'O',
      lastName: 'Auth',
    };

    it('should_reject_when_email_is_missing', async () => {
      await expect(
        service.handleOAuthCallback('google', { ...profile, email: '   ' }, req)
      ).rejects.toThrow('Email is required');
    });

    it('should_reject_github_noreply_emails', async () => {
      await expect(
        service.handleOAuthCallback(
          'github',
          { ...profile, email: 'x@users.noreply.github.com' },
          req
        )
      ).rejects.toThrow('GitHub email is not public');
    });

    it('should_reject_inactive_already_linked_account', async () => {
      prisma.oAuthAccount.findUnique.mockResolvedValue({
        user: { id: 'u1', status: 'suspended', subscriptions: [] },
      });
      await expect(
        service.handleOAuthCallback('google', profile, req)
      ).rejects.toThrow('Account is not active');
    });

    it('should_reject_inactive_local_account_before_linking', async () => {
      prisma.oAuthAccount.findUnique.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue({
        id: 'u-inactive',
        status: 'suspended',
        subscriptions: [],
      });

      await expect(
        service.handleOAuthCallback('google', profile, req)
      ).rejects.toThrow('Account is not active');
      // Critical: no linkage write happens for a rejected inactive account.
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled();
    });

    it('should_link_oauth_to_an_active_existing_local_account', async () => {
      prisma.oAuthAccount.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValue({
        id: 'u-existing',
        email: profile.email,
        firstName: 'O',
        lastName: 'Auth',
        status: 'active',
        emailVerified: true,
        subscriptions: [{ tier: 'basic' }],
      });
      prisma.oAuthAccount.create.mockResolvedValue({ id: 'oa-1' });
      prisma.user.update.mockResolvedValue(undefined);
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

      const result = await service.handleOAuthCallback('google', profile, req);

      expect(prisma.oAuthAccount.create).toHaveBeenCalled();
      expect(result).toMatchObject({
        user: { id: 'u-existing', tier: 'basic' },
      });
      expect(result.refresh_token).toEqual(expect.any(String));
    });

    it('should_create_user_oauth_and_subscription_for_a_brand_new_account', async () => {
      prisma.oAuthAccount.findUnique.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue(null);
      const tx = {
        user: {
          create: jest.fn().mockResolvedValue({
            id: 'u-new',
            email: profile.email,
            firstName: 'O',
            lastName: 'Auth',
            emailVerified: true,
          }),
        },
        oAuthAccount: { create: jest.fn().mockResolvedValue(undefined) },
        subscription: { create: jest.fn().mockResolvedValue(undefined) },
      };
      prisma.$transaction.mockImplementation(
        async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)
      );
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

      const result = await service.handleOAuthCallback('google', profile, req);

      expect(tx.user.create).toHaveBeenCalled();
      expect(tx.oAuthAccount.create).toHaveBeenCalled();
      expect(tx.subscription.create).toHaveBeenCalled();
      expect(result).toMatchObject({ user: { id: 'u-new', tier: 'free' } });
    });
  });

  describe('verifyEmail edge cases', () => {
    const token = 'verify-token';
    const tokenHash = createHash('sha256').update(token).digest('hex');

    it('should_reject_when_no_db_token_record', async () => {
      prisma.emailVerificationToken.findFirst.mockResolvedValue(null);
      await expect(service.verifyEmail(token)).rejects.toThrow(
        'Invalid or expired verification token'
      );
    });

    it('should_reject_when_redis_hash_is_absent', async () => {
      prisma.emailVerificationToken.findFirst.mockResolvedValue({
        id: 'evt-1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() + 1000),
        usedAt: null,
        user: { id: 'u1' },
      });
      redisService.get.mockResolvedValue(null);
      await expect(service.verifyEmail(token)).rejects.toThrow(
        'Invalid or expired verification token'
      );
    });

    it('should_reject_an_expired_token', async () => {
      const bcryptHash = await bcrypt.hash(token, 10);
      prisma.emailVerificationToken.findFirst.mockResolvedValue({
        id: 'evt-1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() - 1000),
        usedAt: null,
        user: { id: 'u1' },
      });
      redisService.get.mockResolvedValue(bcryptHash);
      await expect(service.verifyEmail(token)).rejects.toThrow('has expired');
    });

    it('should_reject_an_already_used_token', async () => {
      const bcryptHash = await bcrypt.hash(token, 10);
      prisma.emailVerificationToken.findFirst.mockResolvedValue({
        id: 'evt-1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() + 1000),
        usedAt: new Date(),
        user: { id: 'u1' },
      });
      redisService.get.mockResolvedValue(bcryptHash);
      await expect(service.verifyEmail(token)).rejects.toThrow(
        'already been used'
      );
    });
  });

  describe('resendVerificationEmail', () => {
    it('should_not_reveal_existence_for_unknown_email', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(
        service.resendVerificationEmail('ghost@example.com')
      ).resolves.toMatchObject({
        message: expect.stringContaining('If the email'),
      });
      expect(notificationQueue.emailQueue.add).not.toHaveBeenCalled();
    });

    it('should_short_circuit_for_already_verified_users', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'v@example.com',
        emailVerified: true,
      });
      await expect(
        service.resendVerificationEmail('v@example.com')
      ).resolves.toEqual({ message: 'Email is already verified' });
      expect(notificationQueue.emailQueue.add).not.toHaveBeenCalled();
    });

    it('should_rotate_token_and_enqueue_for_unverified_users', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'v@example.com',
        emailVerified: false,
      });
      prisma.emailVerificationToken.deleteMany.mockResolvedValue({ count: 1 });
      prisma.emailVerificationToken.create.mockResolvedValue(undefined);

      await service.resendVerificationEmail('v@example.com');

      expect(prisma.emailVerificationToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
      });
      expect(notificationQueue.emailQueue.add).toHaveBeenCalledWith(
        'send-email-verification',
        expect.objectContaining({ userId: 'u1' }),
        expect.any(Object)
      );
    });
  });

  describe('revokeAllRefreshTokens', () => {
    it('should_revoke_all_active_tokens_for_a_user', async () => {
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 4 });
      await service.revokeAllRefreshTokens('u1');
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });
  });
});
