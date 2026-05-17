import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useAuth } from '../hooks/useAuth';
import api from '../utils/api';
import { ResearchProject, DownloadResponse } from '../utils/types';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorMessage } from '../components/ErrorMessage';
import { CollaborationPanel } from '../components/CollaborationPanel';
import { ResearchChatPanel } from '../components/ResearchChatPanel';
import { MonitoringPanel } from '../components/MonitoringPanel';

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { logout } = useAuth();

  const {
    data: project,
    isLoading,
    error,
  } = useQuery<ResearchProject>({
    queryKey: ['research-project', id],
    queryFn: async () => {
      const response = await api.get<ResearchProject>(`/research/${id}`);
      return response.data;
    },
    enabled: !!id,
  });

  const downloadMutation = useMutation<DownloadResponse>({
    mutationFn: async () => {
      const response = await api.get<DownloadResponse>(`/research/${id}/download`);
      return response.data;
    },
    onSuccess: (data) => {
      // Open download URL in new tab
      window.open(data.download_url, '_blank');
    },
  });

  const handleDownload = () => {
    downloadMutation.mutate();
  };

  const hasReadyReport =
    project?.reportVersions &&
    project.reportVersions.length > 0 &&
    !!project.reportVersions[0]?.status &&
    ['ready', 'degraded'].includes(project.reportVersions[0].status) &&
    project.reportVersions[0]?.mrpPdfAttachment;

  const formatDate = (date: string | Date) => {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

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

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <LoadingSpinner />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 p-8">
        <ErrorMessage
          message={
            (error as any)?.response?.data?.message ||
            (error as any)?.message ||
            'Failed to load project'
          }
        />
        <div className="mt-4">
          <Link to="/dashboard" className="text-indigo-600 hover:text-indigo-500">
            ← Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="min-h-screen bg-gray-50 p-8">
        <p className="text-gray-500">Project not found</p>
        <div className="mt-4">
          <Link to="/dashboard" className="text-indigo-600 hover:text-indigo-500">
            ← Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center">
              <Link to="/dashboard" className="text-indigo-600 hover:text-indigo-500 mr-4">
                ← Back
              </Link>
              <h1 className="text-xl font-bold text-gray-900">ResearchX</h1>
            </div>
            <div className="flex items-center">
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
          <div className="bg-white shadow overflow-hidden sm:rounded-lg">
            <div className="px-4 py-5 sm:px-6">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg leading-6 font-medium text-gray-900">
                    {project.title}
                  </h3>
                  <p className="mt-1 max-w-2xl text-sm text-gray-500">
                    Created {formatDate(project.created_at)}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${getStatusColor(
                    project.status
                  )}`}
                >
                  {project.status}
                </span>
              </div>
            </div>

            <div className="border-t border-gray-200 px-4 py-5 sm:px-6">
              <dl className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2">
                {project.description && (
                  <>
                    <dt className="text-sm font-medium text-gray-500">Description</dt>
                    <dd className="mt-1 text-sm text-gray-900">{project.description}</dd>
                  </>
                )}

                {project.industry && (
                  <>
                    <dt className="text-sm font-medium text-gray-500">Industry</dt>
                    <dd className="mt-1 text-sm text-gray-900">{project.industry}</dd>
                  </>
                )}

                {project.targetLocations && project.targetLocations.length > 0 && (
                  <>
                    <dt className="text-sm font-medium text-gray-500">Target Locations</dt>
                    <dd className="mt-1 text-sm text-gray-900">
                      {project.targetLocations.join(', ')}
                    </dd>
                  </>
                )}

                {project.implementationIntent && (
                  <>
                    <dt className="text-sm font-medium text-gray-500">Implementation Intent</dt>
                    <dd className="mt-1 text-sm text-gray-900">{project.implementationIntent}</dd>
                  </>
                )}

                {project.budgetRange && (
                  <>
                    <dt className="text-sm font-medium text-gray-500">Budget Range</dt>
                    <dd className="mt-1 text-sm text-gray-900">{project.budgetRange}</dd>
                  </>
                )}

                {project.timelineGoal && (
                  <>
                    <dt className="text-sm font-medium text-gray-500">Timeline Goal</dt>
                    <dd className="mt-1 text-sm text-gray-900">{project.timelineGoal}</dd>
                  </>
                )}
              </dl>
            </div>

            <div className="border-t border-gray-200 px-4 py-5 sm:px-6">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-medium text-gray-900">Report</h4>
                  <p className="mt-1 text-sm text-gray-500">
                    {hasReadyReport
                      ? 'Report is ready for download'
                      : 'Report is not yet available'}
                  </p>
                </div>
                {hasReadyReport && (
                  <button
                    onClick={handleDownload}
                    disabled={downloadMutation.isPending}
                    className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {downloadMutation.isPending ? 'Preparing...' : 'Download PDF'}
                  </button>
                )}
              </div>

              {downloadMutation.isError && (
                <div className="mt-4">
                  <ErrorMessage
                    message={
                      (downloadMutation.error as any)?.response?.data?.message ||
                      (downloadMutation.error as any)?.message ||
                      'Failed to get download URL'
                    }
                  />
                </div>
              )}
            </div>
          </div>
          <CollaborationPanel projectId={project.id} ownerId={project.ownerId} />
          {hasReadyReport && (
            <>
              <ResearchChatPanel projectId={project.id} />
              <MonitoringPanel projectId={project.id} />
            </>
          )}
        </div>
      </main>
    </div>
  );
}

