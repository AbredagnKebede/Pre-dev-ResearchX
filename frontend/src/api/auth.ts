import { apiClient, unwrap } from './client';
import { isRecord } from './normalizers';
import type {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from '../schemas/auth';
import type { AuthResponseDto, MessageResponseDto, UserDto } from '../types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
const OAUTH_PATHS = {
  google: '/auth/oauth/google',
  github: '/auth/oauth/github',
} as const;

export const getOAuthUrl = (provider: 'google' | 'github'): string => `${API_BASE_URL}${OAUTH_PATHS[provider]}`;

const normalizeUser = (value: unknown): UserDto => {
  const user = (isRecord(value) && isRecord(value.data) ? value.data : value) as UserDto;

  if (!isRecord(user)) {
    return user;
  }

  const emailVerified =
    typeof user.emailVerified === 'boolean'
      ? user.emailVerified
      : typeof (user as { isEmailVerified?: unknown }).isEmailVerified === 'boolean'
        ? (user as { isEmailVerified?: boolean }).isEmailVerified
        : typeof (user as { emailVerifiedAt?: unknown }).emailVerifiedAt === 'string'
          ? true
          : undefined;

  return {
    ...user,
    emailVerified,
  };
};

const normalizeAuthResponse = (value: AuthResponseDto): AuthResponseDto => ({
  ...value,
  user: normalizeUser(value.user),
});

export const getMe = (): Promise<UserDto> =>
  unwrap(apiClient.get<unknown>('/auth/me')).then(normalizeUser);

export const login = (payload: LoginDto): Promise<AuthResponseDto> =>
  unwrap(apiClient.post<AuthResponseDto>('/auth/login', payload)).then(normalizeAuthResponse);

export const register = (payload: RegisterDto): Promise<AuthResponseDto> =>
  unwrap(apiClient.post<AuthResponseDto>('/auth/register', payload)).then(normalizeAuthResponse);

export const logout = (): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<MessageResponseDto>('/auth/logout', {}));

export const forgotPassword = (payload: ForgotPasswordDto): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<MessageResponseDto>('/auth/forgot-password', payload));

export const resetPassword = (payload: ResetPasswordDto): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<MessageResponseDto>('/auth/reset-password', payload));

export const verifyEmail = (payload: VerifyEmailDto): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<MessageResponseDto>('/auth/verify-email', payload));

export const changePassword = (payload: ChangePasswordDto): Promise<MessageResponseDto> =>
  unwrap(apiClient.put<MessageResponseDto>('/auth/password', payload));

export const resendVerification = (email: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<MessageResponseDto>('/auth/resend-verification', { email }));

export const deleteAccount = (): Promise<MessageResponseDto> =>
  unwrap(apiClient.delete<MessageResponseDto>('/users/me'));
