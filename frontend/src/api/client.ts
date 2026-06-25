import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { authStore } from '../store/authStore';
import type { AuthResponseDto } from '../types';

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

type AuthResponseWireDto = AuthResponseDto & {
  access_token?: string;
  tokens?: AuthResponseDto['tokens'] & {
    access_token?: string;
  };
};

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (Object.prototype.toString.call(value) !== '[object Object]') {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
};

const camelToSnake = (value: string): string => value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

const snakeToCamel = (value: string): string => value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

const transformKeys = (value: unknown, transform: (key: string) => string): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => transformKeys(item, transform));
  }

  if (!isPlainObject(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => [transform(key), transformKeys(nestedValue, transform)]),
  );
};

export const getAccessTokenFromAuthResponse = (data: AuthResponseWireDto): string | undefined =>
  data.accessToken ?? data.access_token ?? data.tokens?.accessToken ?? data.tokens?.access_token;

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

apiClient.interceptors.request.use((config) => {
  const token = authStore.getState().accessToken;

  config.params = transformKeys(config.params, camelToSnake) as typeof config.params;
  config.data = transformKeys(config.data, camelToSnake) as typeof config.data;

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    response.data = transformKeys(response.data, snakeToCamel);
    return response;
  },
  async (error: AxiosError) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined;

    if (error.response?.status !== 401 || !originalRequest) {
      return Promise.reject(error);
    }

    if (originalRequest._retry) {
      authStore.getState().logout();
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      const response = await axios.post<AuthResponseWireDto>(
        `${API_BASE_URL}/auth/refresh`,
        undefined,
        { withCredentials: true },
      );

      const accessToken = getAccessTokenFromAuthResponse(response.data);

      if (!accessToken) {
        throw new Error('Refresh response did not include an access token.');
      }

      authStore.getState().setAccessToken(accessToken);
      originalRequest.headers.Authorization = `Bearer ${accessToken}`;

      return apiClient(originalRequest);
    } catch (refreshError) {
      authStore.getState().logout();
      return Promise.reject(refreshError);
    }
  },
);

export const unwrap = <T>(request: Promise<AxiosResponse<T>>): Promise<T> =>
  request.then((response) => response.data);
