import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as authApi from '../api/auth';
import { getAccessTokenFromAuthResponse } from '../api/client';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  type ChangePasswordDto,
  type ForgotPasswordDto,
  type LoginDto,
  type RegisterDto,
  type ResetPasswordDto,
  type VerifyEmailDto,
} from '../schemas/auth';
import { useAuthStore } from '../store/authStore';
import type { AuthResponseDto, MessageResponseDto } from '../types';

const authKeys = {
  me: ['auth', 'me'] as const,
};

export const useMe = () => {
  const token = useAuthStore((state) => state.accessToken);

  return useQuery({
    queryKey: authKeys.me,
    queryFn: authApi.getMe,
    enabled: Boolean(token),
  });
};

export const useLoginForm = () =>
  useForm<LoginDto>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

export const useRegisterForm = () =>
  useForm<RegisterDto>({
    resolver: zodResolver(registerSchema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '' },
  });

export const useForgotPasswordForm = () =>
  useForm<ForgotPasswordDto>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

export const useResetPasswordForm = (token = '') =>
  useForm<ResetPasswordDto>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token, newPassword: '' },
  });

export const useVerifyEmailForm = (token = '') =>
  useForm<VerifyEmailDto>({
    resolver: zodResolver(verifyEmailSchema),
    defaultValues: { token },
  });

export const useChangePasswordForm = () =>
  useForm<ChangePasswordDto>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

export const useLogin = () => {
  const queryClient = useQueryClient();
  const setSession = useAuthStore((state) => state.setSession);

  return useMutation<AuthResponseDto, Error, LoginDto>({
    mutationFn: authApi.login,
    onSuccess: (data) => {
      const accessToken = getAccessTokenFromAuthResponse(data);
      if (!accessToken) {
        throw new Error('Login response did not include an access token.');
      }
      setSession(accessToken, data.user);
      queryClient.setQueryData(authKeys.me, data.user);
    },
  });
};

export const useRegister = () => {
  const queryClient = useQueryClient();
  const setSession = useAuthStore((state) => state.setSession);

  return useMutation<AuthResponseDto, Error, RegisterDto>({
    mutationFn: authApi.register,
    onSuccess: (data) => {
      const accessToken = getAccessTokenFromAuthResponse(data);
      if (!accessToken) {
        throw new Error('Registration response did not include an access token.');
      }
      setSession(accessToken, data.user);
      queryClient.setQueryData(authKeys.me, data.user);
    },
  });
};

export const useLogout = () => {
  const queryClient = useQueryClient();
  const clearSession = useAuthStore((state) => state.logout);

  return useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      clearSession();
      queryClient.clear();
    },
  });
};

export const useForgotPassword = () =>
  useMutation<MessageResponseDto, Error, ForgotPasswordDto>({
    mutationFn: authApi.forgotPassword,
  });

export const useResetPassword = () =>
  useMutation<MessageResponseDto, Error, ResetPasswordDto>({
    mutationFn: authApi.resetPassword,
  });

export const useVerifyEmail = () =>
  useMutation<MessageResponseDto, Error, VerifyEmailDto>({
    mutationFn: authApi.verifyEmail,
  });

export const useChangePassword = () =>
  useMutation<MessageResponseDto, Error, ChangePasswordDto>({
    mutationFn: authApi.changePassword,
  });

export const useResendVerification = () =>
  useMutation<MessageResponseDto, Error, string>({
    mutationFn: authApi.resendVerification,
  });

export const useDeleteAccount = () => {
  const queryClient = useQueryClient();
  const clearSession = useAuthStore((state) => state.logout);

  return useMutation({
    mutationFn: authApi.deleteAccount,
    onSuccess: () => {
      clearSession();
      queryClient.clear();
    },
  });
};
