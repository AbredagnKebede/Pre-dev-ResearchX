import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController logout', () => {
  it('revokes the refresh session and clears the cookie', async () => {
    const authService = {
      logout: jest.fn().mockResolvedValue({ message: 'Logged out successfully' }),
    };
    const configService = {
      get: jest.fn().mockReturnValue({
        refreshCookieName: 'refresh_token',
      }),
    };
    const controller = new AuthController(
      authService as unknown as AuthService,
      configService as unknown as ConfigService,
    );

    const req = {
      cookies: { refresh_token: 'refresh-cookie-value' },
    } as unknown as Request;
    const clearCookie = jest.fn();
    const res = { clearCookie } as unknown as Response;

    await expect(controller.logout(req, res)).resolves.toEqual({
      message: 'Logged out successfully',
    });

    expect(authService.logout).toHaveBeenCalledWith('refresh-cookie-value');
    expect(clearCookie).toHaveBeenCalledWith(
      'refresh_token',
      expect.objectContaining({
        httpOnly: true,
        path: '/api/v1/auth/refresh',
      }),
    );
  });
});
