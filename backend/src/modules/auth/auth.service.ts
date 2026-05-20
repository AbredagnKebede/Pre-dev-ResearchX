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

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly notificationQueue: NotificationQueue,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Register a new user
   */
  async register(registerDto: RegisterDto) {
    // Check if user already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: registerDto.email },
    });

    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Hash password
    const passwordHash = await bcrypt.hash(registerDto.password, BCRYPT_ROUNDS);

    // Create user and subscription in a transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // Create user
      const user = await tx.user.create({
        data: {
          email: registerDto.email,
          passwordHash,
          firstName: registerDto.firstName,
          lastName: registerDto.lastName,
          status: 'active',
          emailVerified: false,
        },
      });

      // Generate email verification token
      const verificationToken = randomBytes(32).toString('hex');
      const verificationTokenHash = createHash('sha256')
        .update(verificationToken)
        .digest('hex');
      const verificationBcryptHash = await bcrypt.hash(
        verificationToken,
        BCRYPT_ROUNDS,
      );

      await tx.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: verificationTokenHash,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
        },
      });

      // Store bcrypt hash in Redis for verification
      await this.redisService.set(
        `email_verification_token:${verificationTokenHash}`,
        verificationBcryptHash,
        24 * 60 * 60, // 24 hours TTL
      );

      // Enqueue email job (after transaction)
      // Note: We'll enqueue after transaction commits
      setImmediate(async () => {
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
          },
        );
      });

      // Create default free tier subscription
      await tx.subscription.create({
        data: {
          userId: user.id,
          tier: 'free',
          status: 'active',
        },
      });

      return user;
    });

    // Generate access token
    const accessToken = await this.generateAccessToken(result, 'free');

    return {
      user: {
        id: result.id,
        email: result.email,
        tier: 'free',
        firstName: result.firstName,
        lastName: result.lastName,
        emailVerified: result.emailVerified,
      },
      access_token: accessToken,
    };
  }

  /**
   * Login user and generate tokens
   */
  async login(loginDto: LoginDto, req: Request) {
    // Find user by email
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

    // Check user status
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is not active');
    }
    //check if the user is verified or not
    if (!user.emailVerified) {
      throw new UnauthorizedException('Email is not verified');
    }
    // Verify password
    if (!user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Update last login
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    // Get user tier (default to 'free' if no subscription)
    const tier = user.subscriptions[0]?.tier || 'free';

    // Generate tokens
    const refreshToken = this.generateRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const familyId = uuidv4();

    // Create refresh token record
    const refreshTokenRecord = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshTokenHash,
        familyId,
        expiresAt: new Date(
          Date.now() +
            this.parseExpiresIn(
              this.configService.get('jwt')?.refreshExpiresIn || '30d',
            ),
        ),
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
      },
    });

    // Generate access token with refresh token ID
    const accessToken = await this.generateAccessToken(
      user,
      tier,
      refreshTokenRecord.id,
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

    // Find refresh token record using the unique constraint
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

    // Check if token is revoked - if so, revoke entire family (token reuse attack)
    if (refreshTokenRecord.revokedAt) {
      // Revoke entire family (sign-out everywhere)
      await this.prisma.refreshToken.updateMany({
        where: {
          familyId: refreshTokenRecord.familyId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
      throw new UnauthorizedException('Refresh token has been revoked. All sessions have been signed out.');
    }

    // Check if token is expired
    if (refreshTokenRecord.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    // Check user status
    if (refreshTokenRecord.user.status !== 'active') {
      throw new UnauthorizedException('User account is not active');
    }

    // Revoke old refresh token
    await this.prisma.refreshToken.update({
      where: { id: refreshTokenRecord.id },
      data: { revokedAt: new Date() },
    });

    // Generate new refresh token (same family)
    const newRefreshToken = this.generateRefreshToken();
    const newRefreshTokenHash = this.hashRefreshToken(newRefreshToken);

    // Get user tier
    const tier =
      refreshTokenRecord.user.subscriptions[0]?.tier || 'free';

    // Create new refresh token record
    const newRefreshTokenRecord = await this.prisma.refreshToken.create({
      data: {
        userId: refreshTokenRecord.userId,
        tokenHash: newRefreshTokenHash,
        familyId: refreshTokenRecord.familyId, // Same family
        expiresAt: new Date(
          Date.now() +
            this.parseExpiresIn(
              this.configService.get('jwt')?.refreshExpiresIn || '30d',
            ),
        ),
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
      },
    });

    // Generate new access token
    const accessToken = await this.generateAccessToken(
      refreshTokenRecord.user,
      tier,
      newRefreshTokenRecord.id,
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
    refreshTokenId?: string,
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
      throw new Error('JWT_SECRET is not configured. Please set it in your .env file.');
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
    profile: {
      provider: string;
      providerAccountId: string;
      email: string;
      firstName?: string | null;
      lastName?: string | null;
      picture?: string | null;
    },
    req: Request,
  ) {
    // Validate email is provided
    if (!profile.email || !profile.email.trim()) {
      throw new BadRequestException('Email is required for OAuth authentication');
    }
    
    // Reject GitHub noreply emails as they're not valid for account creation
    if (profile.email.endsWith('@users.noreply.github.com')) {
      throw new BadRequestException(
        'GitHub email is not public. Please make your email public in GitHub settings or use a different authentication method.',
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

      // Update last login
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
      // Link OAuth account to existing user
      await this.linkOAuthAccount(
        existingUser.id,
        provider,
        profile.providerAccountId,
      );

      if (existingUser.status !== 'active') {
        throw new UnauthorizedException('Account is not active');
      }

      // Update last login
      await this.prisma.user.update({
        where: { id: existingUser.id },
        data: { lastLogin: new Date() },
      });

      const tier = existingUser.subscriptions[0]?.tier || 'free';
      return this.generateTokensForUser(existingUser, tier, req);
    }

    // New user - create user, OAuth account, and subscription
    const result = await this.prisma.$transaction(async (tx) => {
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
    providerAccountId: string,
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
          'OAuth account is already linked to another user',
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
  private async generateTokensForUser(
    user: User,
    tier: string,
    req: Request,
  ) {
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
              this.configService.get('jwt')?.refreshExpiresIn || '30d',
            ),
        ),
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
      },
    });

    const accessToken = await this.generateAccessToken(
      user,
      tier,
      refreshTokenRecord.id,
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
      3600,
    );

    if (isRateLimited) {
      throw new HttpException(
        'Too many password reset requests. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Find user by email
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    // Don't reveal if user exists (security best practice)
    if (!user) {
      return { message: 'If the email exists, a password reset link has been sent.' };
    }

    // Generate secure token (32 bytes)
    const token = randomBytes(32).toString('hex');
    // Store SHA256 hash for lookup (bcrypt is too slow for queries)
    // We'll verify the actual token when user submits it
    const tokenHash = createHash('sha256').update(token).digest('hex');

    // Store token in database (expires in 1 hour)
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
      },
    });

    // Also store bcrypt hash in Redis for verification (keyed by SHA256 hash)
    const bcryptHash = await bcrypt.hash(token, BCRYPT_ROUNDS);
    await this.redisService.set(
      `password_reset_token:${tokenHash}`,
      bcryptHash,
      3600, // 1 hour TTL
    );

    // Enqueue email job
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
      },
    );

    return { message: 'If the email exists, a password reset link has been sent.' };
  }

  /**
   * Reset password using token
   */
  async resetPassword(token: string, newPassword: string) {
    // Hash token with SHA256 for database lookup
    const tokenHash = createHash('sha256').update(token).digest('hex');

    // Find token record in database
    const tokenRecord = await this.prisma.passwordResetToken.findFirst({
      where: { tokenHash },
      include: {
        user: true,
      },
    });

    if (!tokenRecord) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    // Verify token with bcrypt hash from Redis
    const storedBcryptHash = await this.redisService.get(
      `password_reset_token:${tokenHash}`,
    );
    if (!storedBcryptHash) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const isTokenValid = await bcrypt.compare(token, storedBcryptHash);
    if (!isTokenValid) {
      throw new BadRequestException('Invalid password reset token');
    }

    // Check expiration
    if (tokenRecord.expiresAt < new Date()) {
      throw new BadRequestException('Password reset token has expired');
    }

    // Check if already used
    if (tokenRecord.usedAt) {
      throw new BadRequestException('Password reset token has already been used');
    }

    // Validate new password
    if (newPassword.length < 12) {
      throw new BadRequestException('Password must be at least 12 characters long');
    }

    // Check if new password is different from current (if user has password)
    if (tokenRecord.user.passwordHash) {
      const isSamePassword = await bcrypt.compare(
        newPassword,
        tokenRecord.user.passwordHash,
      );
      if (isSamePassword) {
        throw new BadRequestException('New password must be different from current password');
      }
    }

    // Update password and mark token as used
    await this.prisma.$transaction(async (tx) => {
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

    // Delete token from Redis
    await this.redisService.delete(`password_reset_token:${tokenHash}`);

    return { message: 'Password has been reset successfully' };
  }

  /**
   * Verify email using token
   */
  async verifyEmail(token: string) {
    // Hash token with SHA256 for database lookup
    const tokenHash = createHash('sha256').update(token).digest('hex');

    // Find token record in database
    const tokenRecord = await this.prisma.emailVerificationToken.findFirst({
      where: { tokenHash },
      include: {
        user: true,
      },
    });

    if (!tokenRecord) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    // Verify token with bcrypt hash from Redis
    const storedBcryptHash = await this.redisService.get(
      `email_verification_token:${tokenHash}`,
    );
    if (!storedBcryptHash) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    const isTokenValid = await bcrypt.compare(token, storedBcryptHash);
    if (!isTokenValid) {
      throw new BadRequestException('Invalid verification token');
    }

    // Check expiration
    if (tokenRecord.expiresAt < new Date()) {
      throw new BadRequestException('Verification token has expired');
    }

    // Check if already used
    if (tokenRecord.usedAt) {
      throw new BadRequestException('Verification token has already been used');
    }

    // Update user email_verified and mark token as used
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: tokenRecord.userId },
        data: { emailVerified: true },
      });

      await tx.emailVerificationToken.update({
        where: { id: tokenRecord.id },
        data: { usedAt: new Date() },
      });
    });

    // Delete token from Redis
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
      60,
    );

    if (isRateLimited) {
      throw new HttpException(
        'Please wait 60 seconds before requesting another verification email.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Find user by email
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    // Don't reveal if user exists (security best practice)
    if (!user) {
      return {
        message: 'If the email exists and is not verified, a verification email has been sent.',
      };
    }

    // Check if already verified
    if (user.emailVerified) {
      return { message: 'Email is already verified' };
    }

    // Delete old verification tokens for this user
    await this.prisma.emailVerificationToken.deleteMany({
      where: { userId: user.id },
    });

    // Generate new verification token
    const verificationToken = randomBytes(32).toString('hex');
    const verificationTokenHash = createHash('sha256')
      .update(verificationToken)
      .digest('hex');
    const verificationBcryptHash = await bcrypt.hash(
      verificationToken,
      BCRYPT_ROUNDS,
    );

    await this.prisma.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: verificationTokenHash,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      },
    });

    // Store bcrypt hash in Redis
    await this.redisService.set(
      `email_verification_token:${verificationTokenHash}`,
      verificationBcryptHash,
      24 * 60 * 60, // 24 hours TTL
    );

    // Enqueue email job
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
      },
    );

    return {
      message: 'If the email exists and is not verified, a verification email has been sent.',
    };
  }

  /**
   * Change password (requires current password)
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    // Get user with password hash
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.passwordHash) {
      throw new BadRequestException('User does not have a password set. Use password reset instead.');
    }

    // Verify current password
    const isCurrentPasswordValid = await bcrypt.compare(
      currentPassword,
      user.passwordHash,
    );

    if (!isCurrentPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    // Validate new password
    if (newPassword.length < 12) {
      throw new BadRequestException('Password must be at least 12 characters long');
    }

    // Check if new password is different from current
    const isSamePassword = await bcrypt.compare(newPassword, user.passwordHash);
    if (isSamePassword) {
      throw new BadRequestException('New password must be different from current password');
    }

    // Hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    // Update password and revoke all refresh tokens
    await this.prisma.$transaction(async (tx) => {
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

