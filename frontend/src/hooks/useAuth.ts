import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../utils/api';
import { authStorage } from '../utils/auth';
import { AuthResponse, LoginDto, RegisterDto, User } from '../utils/types';

interface UseAuthReturn {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (credentials: LoginDto, redirectTo?: string) => Promise<void>;
  register: (data: RegisterDto, redirectTo?: string) => Promise<void>;
  logout: () => void;
}

export function useAuth(): UseAuthReturn {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();

  // Check if user is authenticated on mount
  useEffect(() => {
    const checkAuth = async () => {
      if (!authStorage.hasToken()) {
        setIsLoading(false);
        return;
      }

      try {
        const response = await api.get<User>('/auth/me');
        setUser(response.data);
      } catch (error) {
        // Token invalid or expired
        authStorage.removeToken();
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, []);

  const login = async (credentials: LoginDto, redirectTo: string = '/dashboard') => {
    const response = await api.post<AuthResponse>('/auth/login', credentials);
    authStorage.setToken(response.data.access_token);
    setUser(response.data.user);
    navigate(redirectTo);
  };

  const register = async (data: RegisterDto, redirectTo: string = '/dashboard') => {
    const response = await api.post<AuthResponse>('/auth/register', data);
    authStorage.setToken(response.data.access_token);
    setUser(response.data.user);
    navigate(redirectTo);
  };

  const logout = () => {
    authStorage.removeToken();
    setUser(null);
    navigate('/login');
  };

  return {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    register,
    logout,
  };
}

