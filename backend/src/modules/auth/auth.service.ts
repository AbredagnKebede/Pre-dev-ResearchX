import {
  Injectable,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { randomBytes, createHash } from 'crypto';
import { Request } from 'express';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { User } from '@prisma/client';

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
          emailVerified: false, // Skip verification for MVP
        },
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
          where: { status: 'active' },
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
    const familyId = randomBytes(16).toString('hex');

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

    // Find refresh token record
    const refreshTokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: refreshTokenHash },
      include: {
        user: {
          include: {
            subscriptions: {
              where: { status: 'active' },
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

    // Check if token is revoked
    if (refreshTokenRecord.revokedAt) {
      throw new UnauthorizedException('Refresh token has been revoked');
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
          where: { status: 'active' },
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
          where: { status: 'active' },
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

