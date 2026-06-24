import { create } from 'zustand';
import type { UserDto } from '../types';

const ACCESS_TOKEN_KEY = 'researchx.access_token';

interface AuthState {
  accessToken: string | null;
  user: UserDto | null;
  setAccessToken: (accessToken: string | null) => void;
  setUser: (user: UserDto | null) => void;
  setSession: (accessToken: string, user: UserDto) => void;
  logout: () => void;
}

const readStoredToken = (): string | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
};

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: readStoredToken(),
  user: null,
  setAccessToken: (accessToken) => {
    if (typeof window !== 'undefined') {
      if (accessToken) {
        window.localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
      } else {
        window.localStorage.removeItem(ACCESS_TOKEN_KEY);
      }
    }

    set({ accessToken });
  },
  setUser: (user) => set({ user }),
  setSession: (accessToken, user) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
    }

    set({ accessToken, user });
  },
  logout: () => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(ACCESS_TOKEN_KEY);
    }

    set({ accessToken: null, user: null });
  },
}));

export const authStore = useAuthStore;
