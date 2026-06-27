import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { AdminRoute } from '../components/common/AdminRoute';
import { ProtectedRoute } from '../components/common/ProtectedRoute';
import { RouteErrorPage } from '../components/common/RouteErrorPage';
import { AppLayout } from '../components/layout/AppLayout';
import { AuthLayout } from '../components/layout/AuthLayout';

function InviteAcceptRedirect() {
  const location = useLocation();

  return <Navigate to={`/invite/accept${location.search}`} replace />;
}

export const router = createBrowserRouter([
  {
    path: '/',
    errorElement: <RouteErrorPage />,
    lazy: async () => ({ Component: (await import('../pages/LandingPage')).default }),
  },
  {
    element: <AuthLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        path: '/login',
        lazy: async () => ({ Component: (await import('../pages/LoginPage')).default }),
      },
      {
        path: '/register',
        lazy: async () => ({ Component: (await import('../pages/RegisterPage')).default }),
      },
      {
        path: '/forgot-password',
        lazy: async () => ({ Component: (await import('../pages/ForgotPasswordPage')).default }),
      },
      {
        path: '/reset-password',
        lazy: async () => ({ Component: (await import('../pages/ResetPasswordPage')).default }),
      },
      {
        path: '/verify-email',
        lazy: async () => ({ Component: (await import('../pages/VerifyEmailPage')).default }),
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: '/invite/accept',
            lazy: async () => ({ Component: (await import('../pages/AcceptInvitePage')).default }),
          },
        ],
      },
      {
        element: <AppLayout />,
        children: [
          {
            path: '/dashboard',
            lazy: async () => ({ Component: (await import('../pages/DashboardPage')).default }),
          },
          {
            path: '/research/new',
            lazy: async () => ({ Component: (await import('../pages/NewResearchPage')).default }),
          },
          {
            path: '/research/:id',
            lazy: async () => ({ Component: (await import('../pages/ResearchDetailPage')).default }),
          },
          {
            path: '/settings/account',
            lazy: async () => ({ Component: (await import('../pages/SettingsAccountPage')).default }),
          },
          {
            path: '/settings/billing',
            lazy: async () => ({ Component: (await import('../pages/SettingsBillingPage')).default }),
          },
          {
            element: <AdminRoute />,
            children: [
              {
                path: '/admin/dead-letter',
                lazy: async () => ({ Component: (await import('../pages/AdminDeadLetterPage')).default }),
              },
              {
                path: '/admin/llm-keys',
                lazy: async () => ({ Component: (await import('../pages/AdminLlmKeysPage')).default }),
              },
            ],
          },
        ],
      },
    ],
  },
  {
    path: '/invites/accept',
    element: <InviteAcceptRedirect />,
  },
  {
    path: '*',
    element: <Navigate to="/" replace />,
  },
]);
