import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useMe } from '../../hooks/useAuth';
import { useAuthStore } from '../../store/authStore';
import { LoadingSpinner } from './LoadingSpinner';

export function ProtectedRoute() {
  const token = useAuthStore((state) => state.accessToken);
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const logout = useAuthStore((state) => state.logout);
  const location = useLocation();
  const meQuery = useMe();

  useEffect(() => {
    if (meQuery.data) {
      setUser(meQuery.data);
    }
  }, [meQuery.data, setUser]);

  useEffect(() => {
    if (meQuery.isError) {
      logout();
    }
  }, [logout, meQuery.isError]);

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (!user && meQuery.isLoading) {
    return (
      <main className="auth-shell">
        <LoadingSpinner label="Restoring session" />
      </main>
    );
  }

  return <Outlet />;
}
