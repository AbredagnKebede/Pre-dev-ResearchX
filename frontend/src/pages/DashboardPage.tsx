import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import api from '../utils/api';
import { ResearchListResponse } from '../utils/types';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorMessage } from '../components/ErrorMessage';

export function DashboardPage() {
  const { user, logout } = useAuth();

  const {
    data,
    isLoading,
    error,
  } = useQuery<ResearchListResponse>({
    queryKey: ['research-projects'],
    queryFn: async () => {
      const response = await api.get<ResearchListResponse>('/research/list');
      return response.data;
    },
  });

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'completed':
        return 'bg-green-100 text-green-800';
      case 'processing':
        return 'bg-blue-100 text-blue-800';
      case 'submitted':
        return 'bg-yellow-100 text-yellow-800';
      case 'failed':
        return 'bg-red-100 text-red-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const formatDate = (date: string | Date) => {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center">
              <h1 className="text-xl font-bold text-gray-900">ResearchX</h1>
            </div>
            <div className="flex items-center space-x-4">
              <Link
                to="/billing"
                className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
              >
                {user?.tier ? `${user.tier} plan` : 'Billing'}
              </Link>
              <span className="text-sm text-gray-700">{user?.email}</span>
              <button
                onClick={logout}
                className="text-sm text-gray-600 hover:text-gray-900"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
        <div className="px-4 py-6 sm:px-0">
          <div className="mb-6">
            <h2 className="text-2xl font-bold text-gray-900">Research Projects</h2>
            <p className="mt-1 text-sm text-gray-600">View and manage your research projects</p>
          </div>

          {isLoading && <LoadingSpinner />}

          {error && (
            <ErrorMessage
              message={
                (error as any)?.response?.data?.message ||
                (error as any)?.message ||
                'Failed to load projects'
              }
            />
          )}

          {!isLoading && !error && (
            <>
              {data?.projects && data.projects.length === 0 ? (
                <div className="text-center py-12">
                  <p className="text-gray-500">No research projects yet.</p>
                  <p className="text-sm text-gray-400 mt-2">
                    Submit a new research project to get started.
                  </p>
                </div>
              ) : (
                <div className="bg-white shadow overflow-hidden sm:rounded-md">
                  <ul className="divide-y divide-gray-200">
                    {data?.projects.map((project) => (
                      <li key={project.id}>
                        <Link
                          to={`/projects/${project.id}`}
                          className="block hover:bg-gray-50 transition-colors"
                        >
                          <div className="px-4 py-4 sm:px-6">
                            <div className="flex items-center justify-between">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-indigo-600 truncate">
                                  {project.title}
                                </p>
                                <p className="mt-1 text-sm text-gray-500">
                                  Created {formatDate(project.created_at)}
                                </p>
                              </div>
                              <div className="ml-4 flex-shrink-0">
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getStatusColor(
                                    project.status
                                  )}`}
                                >
                                  {project.status}
                                </span>
                              </div>
                            </div>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

