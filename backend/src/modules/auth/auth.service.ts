import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationQueue } from '../../common/queues/notification.queue';
import { RedisService } from '../../common/redis/redis.service';
import * as bcrypt from 'bcrypt';
import { randomBytes, createHash } from 'crypto';
import { Request } from 'express';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { User } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';

const BCRYPT_ROUNDS = 12;

export interface JwtPayload {
  sub: string; // user ID
  email: string;
  tier: string;
  iat?: number;
  exp?: number;
  refresh_token_id?: string;
}

export interface OAuthProfile {
  provider: string;
  providerAccountId: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  picture?: string | null;
}

export interface AuthTokens {
  user: {
    id: string;
    email: string;
    tier: string;
    firstName: string | null;
    lastName: string | null;
    emailVerified: boolean;
  };
  access_token: string;
  refresh_token: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly notificationQueue: NotificationQueue,
    private readonly redisService: RedisService
  ) {}

  /**
   * Register a new user
   */
  async register(registerDto: RegisterDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: registerDto.email },
      select: { id: true },
    });

    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    const passwordHash = await bcrypt.hash(registerDto.password, BCRYPT_ROUNDS);

    // A raw verification token is generated inside the transaction but every
    // side effect that depends on it (Redis hash, email enqueue) is deferred
    // until AFTER commit: Redis is non-transactional and the email must never
    // be sent for a user whose row was rolled back.
    const verificationToken = randomBytes(32).toString('hex');
    const verificationTokenHash = createHash('sha256')
      .update(verificationToken)
      .digest('hex');

    let user: User;
    try {
      user = await this.prisma.$transaction(async tx => {
        const created = await tx.user.create({
          data: {
            email: registerDto.email,
            passwordHash,
            firstName: registerDto.firstName,
            lastName: registerDto.lastName,
            status: 'active',
            emailVerified: false,
          },
        });

        await tx.emailVerificationToken.create({
          data: {
            userId: created.id,
            tokenHash: verificationTokenHash,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });

        await tx.subscription.create({
          data: {
            userId: created.id,
            tier: 'free',
            status: 'active',
          },
        });

        return created;
      });
    } catch (error) {
      // Lost race against a concurrent registration: the unique email index
      // throws P2002. Translate to the same friendly conflict the pre-check
      // would have produced rather than leaking a Prisma error.
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('User with this email already exists');
      }
      throw error;
    }

    await this.persistAndSendEmailVerification(
      user,
      verificationToken,
      verificationTokenHash
    );

    const accessToken = await this.generateAccessToken(user, 'free');

    return {
      user: {
        id: user.id,
        email: user.email,
        tier: 'free',
        firstName: user.firstName,
        lastName: user.lastName,
        emailVerified: user.emailVerified,
      },
      access_token: accessToken,
    };
  }

  /**
   * Post-commit side effects for an email-verification token: store the bcrypt
   * hash in Redis (the value compared at verify time) and enqueue the email.
   * Kept out of any DB transaction because neither Redis nor the queue is
   * transactional.
   */
  private async persistAndSendEmailVerification(
    user: Pick<User, 'id' | 'email'>,
    verificationToken: string,
    verificationTokenHash: string
  ): Promise<void> {
    const verificationBcryptHash = await bcrypt.hash(
      verificationToken,
      BCRYPT_ROUNDS
    );

    await this.redisService.set(
      `email_verification_token:${verificationTokenHash}`,
      verificationBcryptHash,
      24 * 60 * 60
    );

    await this.notificationQueue.emailQueue.add(
      'send-email-verification',
      {
        job_id: uuidv4(),
        type: 'email_verification',
        userId: user.id,
        email: user.email,
        token: verificationToken,
      },
      {
        jobId: `email-verification-${user.id}-${Date.now()}`,
      }
    );
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  /**
   * Login user and generate tokens
   */
  async login(loginDto: LoginDto, req: Request) {
    const user = await this.prisma.user.findUnique({
      where: { email: loginDto.email },
      include: {
        subscriptions: {
          where: { status: { in: ['active', 'trialing', 'trial'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is not active');
    }
    if (!user.emailVerified) {
      throw new UnauthorizedException('Email is not verified');
    }
    if (!user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.passwordHash
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    const tier = user.subscriptions[0]?.tier || 'free';

    const refreshToken = this.generateRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const familyId = uuidv4();

    const refreshTokenRecord = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshTokenHash,
        familyId,
        expiresAt: new Date(
          Date.now() +
            this.parseExpiresIn(
              this.configService.get('jwt')?.refreshExpiresIn || '30d'
            )
        ),
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
      },
    });

    const accessToken = await this.generateAccessToken(
      user,
      tier,
      refreshTokenRecord.id
    );

    return {
      user: {
        id: user.id,
        email: user.email,
        tier,
        firstName: user.firstName,
        lastName: user.lastName,
        emailVerified: user.emailVerified,
      },
      access_token: accessToken,
      refresh_token: refreshToken, // Return for cookie setting
    };
  }

  /**
   * Refresh access token using refresh token
   */
  async refresh(refreshToken: string, req: Request) {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const refreshTokenHash = this.hashRefreshToken(refreshToken);

    const refreshTokenRecord = await this.prisma.refreshToken.findFirst({
      where: { tokenHash: refreshTokenHash },
      include: {
        user: {
          include: {
            subscriptions: {
              where: { status: { in: ['active', 'trialing', 'trial'] } },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!refreshTokenRecord) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (refreshTokenRecord.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: {
          familyId: refreshTokenRecord.familyId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
      throw new UnauthorizedException(
        'Refresh token has been revoked. All sessions have been signed out.'
      );
    }

    if (refreshTokenRecord.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    if (refreshTokenRecord.user.status !== 'active') {
      throw new UnauthorizedException('User account is not active');
    }

    await this.prisma.refreshToken.update({
      where: { id: refreshTokenRecord.id },
      data: { revokedAt: new Date() },
    });

    const newRefreshToken = this.generateRefreshToken();
    const newRefreshTokenHash = this.hashRefreshToken(newRefreshToken);

    const tier = refreshTokenRecord.user.subscriptions[0]?.tier || 'free';

    const newRefreshTokenRecord = await this.prisma.refreshToken.create({
      data: {
        userId: refreshTokenRecord.userId,
        tokenHash: newRefreshTokenHash,
        familyId: refreshTokenRecord.familyId, // Same family
        expiresAt: new Date(
          Date.now() +
            this.parseExpiresIn(
              this.configService.get('jwt')?.refreshExpiresIn || '30d'
            )
        ),
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
      },
    });

    const accessToken = await this.generateAccessToken(
      refreshTokenRecord.user,
      tier,
      newRefreshTokenRecord.id
    );

    return {
      access_token: accessToken,
      refresh_token: newRefreshToken, // Return for cookie setting
    };
  }

  /**
   * Validate user from JWT payload (for Passport strategy)
   */
  async validateUser(payload: JwtPayload): Promise<User | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        subscriptions: {
          where: { status: { in: ['active', 'trialing', 'trial'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!user || user.status !== 'active') {
      return null;
    }

    return user;
  }

  /**
   * Get current user information
   */
  async getCurrentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        subscriptions: {
          where: { status: { in: ['active', 'trialing', 'trial'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const tier = user.subscriptions[0]?.tier || 'free';

    return {
      id: user.id,
      email: user.email,
      tier,
      firstName: user.firstName,
      lastName: user.lastName,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
      lastLogin: user.lastLogin,
    };
  }

  /**
   * Generate JWT access token
   */
  private async generateAccessToken(
    user: User,
    tier: string,
    refreshTokenId?: string
  ): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      tier,
    };

    if (refreshTokenId) {
      payload.refresh_token_id = refreshTokenId;
    }

    const jwtConfig = this.configService.get('jwt');
    const secret = jwtConfig?.secret;
    const expiresIn = jwtConfig?.expiresIn || '7d';

    if (!secret) {
      throw new Error(
        'JWT_SECRET is not configured. Please set it in your .env file.'
      );
    }

    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn,
    });
  }

  /**
   * Generate random refresh token
   */
  private generateRefreshToken(): string {
    return randomBytes(32).toString('hex');
  }

  /**
   * Hash refresh token for storage
   */
  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Handle OAuth callback and create/link user account
   */
  async handleOAuthCallback(
    provider: 'google' | 'github',
    profile: OAuthProfile,
    req: Request
  ) {
    // Validate email is provided
    if (!profile.email || !profile.email.trim()) {
      throw new BadRequestException(
        'Email is required for OAuth authentication'
      );
    }

    // Reject GitHub noreply emails as they're not valid for account creation
    if (profile.email.endsWith('@users.noreply.github.com')) {
      throw new BadRequestException(
        'GitHub email is not public. Please make your email public in GitHub settings or use a different authentication method.'
      );
    }
    // Check if OAuth account already exists
    const existingOAuthAccount = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: profile.providerAccountId,
        },
      },
      include: {
        user: {
          include: {
            subscriptions: {
              where: { status: { in: ['active', 'trialing', 'trial'] } },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (existingOAuthAccount) {
      // Existing OAuth account - get user and generate tokens
      const user = existingOAuthAccount.user;
      if (user.status !== 'active') {
        throw new UnauthorizedException('Account is not active');
      }

      await this.prisma.user.update({
        where: { id: user.id },
        data: { lastLogin: new Date() },
      });

      const tier = user.subscriptions[0]?.tier || 'free';
      return this.generateTokensForUser(user, tier, req);
    }

    // Check if user with same email exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: profile.email },
      include: {
        subscriptions: {
          where: { status: { in: ['active', 'trialing', 'trial'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (existingUser) {
      // Reject inactive accounts before mutating any linkage so a deactivated
      // user cannot have a new OAuth identity attached on a rejected login.
      if (existingUser.status !== 'active') {
        throw new UnauthorizedException('Account is not active');
      }

      // Link OAuth account to existing user
      await this.linkOAuthAccount(
        existingUser.id,
        provider,
        profile.providerAccountId
      );

      await this.prisma.user.update({
        where: { id: existingUser.id },
        data: { lastLogin: new Date() },
      });

      const tier = existingUser.subscriptions[0]?.tier || 'free';
      return this.generateTokensForUser(existingUser, tier, req);
    }

    // New user - create user, OAuth account, and subscription
    const result = await this.prisma.$transaction(async tx => {
      const user = await tx.user.create({
        data: {
          email: profile.email,
          firstName: profile.firstName || null,
          lastName: profile.lastName || null,
          status: 'active',
          emailVerified: true,
          lastLogin: new Date(),
        },
      });

      await tx.oAuthAccount.create({
        data: {
          userId: user.id,
          provider,
          providerAccountId: profile.providerAccountId,
        },
      });

      await tx.subscription.create({
        data: {
          userId: user.id,
          tier: 'free',
          status: 'active',
        },
      });

      return user;
    });

    return this.generateTokensForUser(result, 'free', req);
  }

  /**
   * Link OAuth account to existing user
   */
  async linkOAuthAccount(
    userId: string,
    provider: 'google' | 'github',
    providerAccountId: string
  ) {
    // Check if OAuth account already exists
    const existing = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId,
        },
      },
    });

    if (existing) {
      if (existing.userId !== userId) {
        throw new ConflictException(
          'OAuth account is already linked to another user'
        );
      }
      return existing;
    }

    return this.prisma.oAuthAccount.create({
      data: {
        userId,
        provider,
        providerAccountId,
      },
    });
  }

  /**
   * Generate tokens for user (used by OAuth and login)
   */
  private async generateTokensForUser(user: User, tier: string, req: Request) {
    const refreshToken = this.generateRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const familyId = uuidv4();

    const refreshTokenRecord = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshTokenHash,
        familyId,
        expiresAt: new Date(
          Date.now() +
            this.parseExpiresIn(
              this.configService.get('jwt')?.refreshExpiresIn || '30d'
            )
        ),
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
      },
    });

    const accessToken = await this.generateAccessToken(
      user,
      tier,
      refreshTokenRecord.id
    );

    return {
      user: {
        id: user.id,
        email: user.email,
        tier,
        firstName: user.firstName,
        lastName: user.lastName,
        emailVerified: user.emailVerified,
      },
      access_token: accessToken,
      refresh_token: refreshToken,
    };
  }

  /**
   * Request password reset
   */
  async forgotPassword(email: string) {
    // Rate limiting: 3 requests per hour per email
    const hourTimestamp = Math.floor(Date.now() / (60 * 60 * 1000));
    const rateLimitKey = `rate_limit:forgot_password:${email}:${hourTimestamp}`;
    const isRateLimited = await this.redisService.checkRateLimit(
      rateLimitKey,
      3,
      3600
    );

    if (isRateLimited) {
      throw new HttpException(
        'Too many password reset requests. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return {
        message: 'If the email exists, a password reset link has been sent.',
      };
    }

    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
      },
    });

    const bcryptHash = await bcrypt.hash(token, BCRYPT_ROUNDS);
    await this.redisService.set(
      `password_reset_token:${tokenHash}`,
      bcryptHash,
      3600 // 1 hour TTL
    );

    await this.notificationQueue.emailQueue.add(
      'send-password-reset',
      {
        job_id: uuidv4(),
        type: 'password_reset',
        userId: user.id,
        email: user.email,
        token,
      },
      {
        jobId: `password-reset-${user.id}-${Date.now()}`,
      }
    );

    return {
      message: 'If the email exists, a password reset link has been sent.',
    };
  }

  /**
   * Reset password using token
   */
  async resetPassword(token: string, newPassword: string) {
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const tokenRecord = await this.prisma.passwordResetToken.findFirst({
      where: { tokenHash },
      include: {
        user: true,
      },
    });

    if (!tokenRecord) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const storedBcryptHash = await this.redisService.get(
      `password_reset_token:${tokenHash}`
    );
    if (!storedBcryptHash) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const isTokenValid = await bcrypt.compare(token, storedBcryptHash);
    if (!isTokenValid) {
      throw new BadRequestException('Invalid password reset token');
    }

    if (tokenRecord.expiresAt < new Date()) {
      throw new BadRequestException('Password reset token has expired');
    }

    if (tokenRecord.usedAt) {
      throw new BadRequestException(
        'Password reset token has already been used'
      );
    }

    if (newPassword.length < 12) {
      throw new BadRequestException(
        'Password must be at least 12 characters long'
      );
    }

    if (tokenRecord.user.passwordHash) {
      const isSamePassword = await bcrypt.compare(
        newPassword,
        tokenRecord.user.passwordHash
      );
      if (isSamePassword) {
        throw new BadRequestException(
          'New password must be different from current password'
        );
      }
    }

    await this.prisma.$transaction(async tx => {
      const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

      await tx.user.update({
        where: { id: tokenRecord.userId },
        data: { passwordHash: newPasswordHash },
      });

      await tx.passwordResetToken.update({
        where: { id: tokenRecord.id },
        data: { usedAt: new Date() },
      });

      // Revoke all refresh tokens for user
      await tx.refreshToken.updateMany({
        where: {
          userId: tokenRecord.userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    });

    await this.redisService.delete(`password_reset_token:${tokenHash}`);

    return { message: 'Password has been reset successfully' };
  }

  /**
   * Verify email using token
   */
  async verifyEmail(token: string) {
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const tokenRecord = await this.prisma.emailVerificationToken.findFirst({
      where: { tokenHash },
      include: {
        user: true,
      },
    });

    if (!tokenRecord) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    const storedBcryptHash = await this.redisService.get(
      `email_verification_token:${tokenHash}`
    );
    if (!storedBcryptHash) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    const isTokenValid = await bcrypt.compare(token, storedBcryptHash);
    if (!isTokenValid) {
      throw new BadRequestException('Invalid verification token');
    }

    if (tokenRecord.expiresAt < new Date()) {
      throw new BadRequestException('Verification token has expired');
    }

    if (tokenRecord.usedAt) {
      throw new BadRequestException('Verification token has already been used');
    }

    // Update user email_verified and mark token as used
    await this.prisma.$transaction(async tx => {
      await tx.user.update({
        where: { id: tokenRecord.userId },
        data: { emailVerified: true },
      });

      await tx.emailVerificationToken.update({
        where: { id: tokenRecord.id },
        data: { usedAt: new Date() },
      });
    });

    await this.redisService.delete(`email_verification_token:${tokenHash}`);

    return { message: 'Email verified successfully' };
  }

  /**
   * Resend email verification
   */
  async resendVerificationEmail(email: string) {
    // Rate limiting: 1 request per 60 seconds per email
    const minuteTimestamp = Math.floor(Date.now() / (60 * 1000));
    const rateLimitKey = `rate_limit:resend_verification:${email}:${minuteTimestamp}`;
    const isRateLimited = await this.redisService.checkRateLimit(
      rateLimitKey,
      1,
      60
    );

    if (isRateLimited) {
      throw new HttpException(
        'Please wait 60 seconds before requesting another verification email.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return {
        message:
          'If the email exists and is not verified, a verification email has been sent.',
      };
    }

    if (user.emailVerified) {
      return { message: 'Email is already verified' };
    }

    await this.prisma.emailVerificationToken.deleteMany({
      where: { userId: user.id },
    });

    const verificationToken = randomBytes(32).toString('hex');
    const verificationTokenHash = createHash('sha256')
      .update(verificationToken)
      .digest('hex');

    await this.prisma.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: verificationTokenHash,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      },
    });

    await this.persistAndSendEmailVerification(
      user,
      verificationToken,
      verificationTokenHash
    );

    return {
      message:
        'If the email exists and is not verified, a verification email has been sent.',
    };
  }

  /**
   * Change password (requires current password)
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.passwordHash) {
      throw new BadRequestException(
        'User does not have a password set. Use password reset instead.'
      );
    }

    const isCurrentPasswordValid = await bcrypt.compare(
      currentPassword,
      user.passwordHash
    );

    if (!isCurrentPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (newPassword.length < 12) {
      throw new BadRequestException(
        'Password must be at least 12 characters long'
      );
    }

    const isSamePassword = await bcrypt.compare(newPassword, user.passwordHash);
    if (isSamePassword) {
      throw new BadRequestException(
        'New password must be different from current password'
      );
    }

    const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    await this.prisma.$transaction(async tx => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash: newPasswordHash },
      });

      // Revoke all refresh tokens (force re-login on all devices)
      await tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    });

    return { message: 'Password changed successfully' };
  }

  /**
   * End the current browser session by revoking the refresh token carried in
   * the httpOnly cookie. Idempotent when the cookie is missing or already
   * revoked so logout never fails the client UX.
   */
  async logout(refreshToken?: string): Promise<{ message: string }> {
    if (!refreshToken) {
      return { message: 'Logged out successfully' };
    }

    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const refreshTokenRecord = await this.prisma.refreshToken.findFirst({
      where: {
        tokenHash: refreshTokenHash,
        revokedAt: null,
      },
    });

    if (refreshTokenRecord) {
      await this.prisma.refreshToken.update({
        where: { id: refreshTokenRecord.id },
        data: { revokedAt: new Date() },
      });
    }

    return { message: 'Logged out successfully' };
  }

  /**
   * Revoke all refresh tokens for a user
   */
  async revokeAllRefreshTokens(userId: string) {
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  /**
   * Parse expires in string to milliseconds
   */
  private parseExpiresIn(expiresIn: string): number {
    const match = expiresIn.match(/^(\d+)([dhms])$/);
    if (!match || !match[1] || !match[2]) {
      return 30 * 24 * 60 * 60 * 1000; // Default 30 days
    }

    const value = parseInt(match[1], 10);
    const unit = match[2] as 's' | 'm' | 'h' | 'd';

    const multipliers: Record<'s' | 'm' | 'h' | 'd', number> = {
      s: 1000,
      m: 60 * 1000,
      h: 60 * 60 * 1000,
      d: 24 * 60 * 60 * 1000,
    };

    return value * (multipliers[unit] ?? multipliers.d);
  }
}
