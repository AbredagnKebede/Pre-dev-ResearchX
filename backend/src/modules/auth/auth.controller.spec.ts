import { UnauthorizedException } from '@nestjs/common';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let authService: {
    register: jest.Mock;
    login: jest.Mock;
    refresh: jest.Mock;
    logout: jest.Mock;
    getCurrentUser: jest.Mock;
    handleOAuthCallback: jest.Mock;
    forgotPassword: jest.Mock;
    resetPassword: jest.Mock;
    verifyEmail: jest.Mock;
    resendVerificationEmail: jest.Mock;
    changePassword: jest.Mock;
  };
  let configService: { get: jest.Mock };
  let controller: AuthController;
  let cookie: jest.Mock;
  let clearCookie: jest.Mock;
  let res: Response;

  beforeEach(() => {
    authService = {
      register: jest.fn(),
      login: jest.fn(),
      refresh: jest.fn(),
      logout: jest
        .fn()
        .mockResolvedValue({ message: 'Logged out successfully' }),
      getCurrentUser: jest.fn(),
      handleOAuthCallback: jest.fn(),
      forgotPassword: jest.fn(),
      resetPassword: jest.fn(),
      verifyEmail: jest.fn(),
      resendVerificationEmail: jest.fn(),
      changePassword: jest.fn(),
    };
    configService = {
      get: jest.fn().mockReturnValue({
        refreshCookieName: 'refresh_token',
        refreshExpiresIn: '30d',
      }),
    };
    controller = new AuthController(
      authService as unknown as AuthService,
      configService as unknown as ConfigService
    );
    cookie = jest.fn();
    clearCookie = jest.fn();
    res = { cookie, clearCookie } as unknown as Response;
  });

  describe('login', () => {
    it('should_set_refresh_cookie_and_strip_token_from_body', async () => {
      authService.login.mockResolvedValue({
        user: { id: 'u1' },
        access_token: 'at',
        refresh_token: 'secret-refresh',
      });
      const req = { headers: {}, ip: '1.1.1.1' } as unknown as Request;

      const result = await controller.login(
        { email: 'e', password: 'p' },
        req,
        res
      );

      expect(result).toEqual({ user: { id: 'u1' }, access_token: 'at' });
      expect(result).not.toHaveProperty('refresh_token');
      expect(cookie).toHaveBeenCalledWith(
        'refresh_token',
        'secret-refresh',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/v1/auth/refresh',
        })
      );
    });
  });

  describe('refresh', () => {
    it('should_throw_when_cookie_is_missing', async () => {
      const req = { cookies: {} } as unknown as Request;
      await expect(controller.refresh(req, res)).rejects.toBeInstanceOf(
        UnauthorizedException
      );
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it('should_rotate_cookie_and_strip_token_from_body', async () => {
      authService.refresh.mockResolvedValue({
        access_token: 'new-at',
        refresh_token: 'new-refresh',
      });
      const req = {
        cookies: { refresh_token: 'old' },
        headers: {},
        ip: '1.1.1.1',
      } as unknown as Request;

      const result = await controller.refresh(req, res);

      expect(result).toEqual({ access_token: 'new-at' });
      expect(cookie).toHaveBeenCalledWith(
        'refresh_token',
        'new-refresh',
        expect.any(Object)
      );
    });
  });

  describe('logout', () => {
    it('should_revoke_session_and_clear_cookie', async () => {
      const req = {
        cookies: { refresh_token: 'rt' },
      } as unknown as Request;

      await expect(controller.logout(req, res)).resolves.toEqual({
        message: 'Logged out successfully',
      });
      expect(authService.logout).toHaveBeenCalledWith('rt');
      expect(clearCookie).toHaveBeenCalledWith(
        'refresh_token',
        expect.objectContaining({
          httpOnly: true,
          path: '/api/v1/auth/refresh',
        })
      );
    });
  });

  describe('OAuth callbacks', () => {
    it.each(['google', 'github'] as const)(
      'should_set_cookie_and_strip_token_for_%s_callback',
      async provider => {
        authService.handleOAuthCallback.mockResolvedValue({
          user: { id: 'u1' },
          access_token: 'at',
          refresh_token: 'oauth-refresh',
        });
        const profile = { provider, providerAccountId: 'x', email: 'e@e.com' };
        const req = {
          user: profile,
          headers: {},
          ip: '1.1.1.1',
        } as unknown as Request;

        const handler =
          provider === 'google'
            ? controller.googleCallback(req, res)
            : controller.githubCallback(req, res);
        const result = await handler;

        expect(result).not.toHaveProperty('refresh_token');
        expect(authService.handleOAuthCallback).toHaveBeenCalledWith(
          provider,
          profile,
          req
        );
        expect(cookie).toHaveBeenCalled();
      }
    );
  });

  describe('passthrough handlers', () => {
    it('should_delegate_register_login_independent_endpoints', async () => {
      authService.register.mockResolvedValue({ user: { id: 'u1' } });
      authService.getCurrentUser.mockResolvedValue({ id: 'u1' });
      authService.forgotPassword.mockResolvedValue({ message: 'ok' });
      authService.resetPassword.mockResolvedValue({ message: 'ok' });
      authService.verifyEmail.mockResolvedValue({ message: 'ok' });
      authService.resendVerificationEmail.mockResolvedValue({ message: 'ok' });
      authService.changePassword.mockResolvedValue({ message: 'ok' });

      await controller.register({
        email: 'e',
        password: 'p',
        firstName: 'F',
        lastName: 'L',
      });
      await controller.getCurrentUser({ id: 'u1' } as never);
      await controller.forgotPassword({ email: 'e' });
      await controller.resetPassword({
        token: 't',
        new_password: 'p',
      } as never);
      await controller.verifyEmail({ token: 't' });
      await controller.resendVerification({ email: 'e' });
      await controller.changePassword(
        { id: 'u1' } as never,
        {
          current_password: 'c',
          new_password: 'n',
        } as never
      );

      expect(authService.register).toHaveBeenCalled();
      expect(authService.getCurrentUser).toHaveBeenCalledWith('u1');
      expect(authService.forgotPassword).toHaveBeenCalledWith('e');
      expect(authService.resetPassword).toHaveBeenCalledWith('t', 'p');
      expect(authService.verifyEmail).toHaveBeenCalledWith('t');
      expect(authService.resendVerificationEmail).toHaveBeenCalledWith('e');
      expect(authService.changePassword).toHaveBeenCalledWith('u1', 'c', 'n');
    });

    it('should_resolve_oauth_initiation_handlers_as_noops', async () => {
      await expect(controller.googleLogin()).resolves.toBeUndefined();
      await expect(controller.githubLogin()).resolves.toBeUndefined();
    });
  });
});
