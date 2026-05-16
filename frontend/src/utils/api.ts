import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { authStorage } from './auth';
import { ApiError } from './types';

// Create axios instance with base configuration
const api: AxiosInstance = axios.create({
  baseURL: '/api/v1',
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor: Add JWT token to all requests
api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = authStorage.getToken();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor: Handle 401 errors (unauthorized)
api.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiError>) => {
    if (error.response?.status === 401) {
      // Token expired or invalid - clear storage and redirect to login
      authStorage.removeToken();
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    if (
      error.response?.status === 403 &&
      (error.response.data?.upgrade_url || error.response.data?.current_tier)
    ) {
      window.dispatchEvent(
        new CustomEvent('billing-upgrade-required', {
          detail: error.response.data,
        }),
      );
    }
    return Promise.reject(error);
  }
);

export default api;

