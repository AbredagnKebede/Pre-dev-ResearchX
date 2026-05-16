import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { collaborationApi } from '../utils/collaborationApi';

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  const inviteId = params.get('invite_id') || '';

  const acceptInvite = useMutation({
    mutationFn: () => collaborationApi.acceptInvite(token, inviteId),
    onSuccess: (result) => {
      navigate(`/projects/${result.research_project_id}`);
    },
  });

  const isMissingLinkData = !token || !inviteId;

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white shadow sm:rounded-lg p-6">
        <h1 className="text-xl font-semibold text-gray-900">Accept Collaboration Invite</h1>
        {isMissingLinkData ? (
          <p className="mt-4 text-sm text-red-600">
            This invite link is missing required data. Ask the project owner to resend it.
          </p>
        ) : (
          <>
            <p className="mt-4 text-sm text-gray-600">
              Accepting this invite will add your account to the shared research project.
            </p>
            <button
              type="button"
              onClick={() => acceptInvite.mutate()}
              disabled={acceptInvite.isPending}
              className="mt-6 w-full rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {acceptInvite.isPending ? 'Accepting...' : 'Accept Invite'}
            </button>
          </>
        )}

        {acceptInvite.isError && (
          <p className="mt-4 text-sm text-red-600">
            {(acceptInvite.error as any)?.response?.data?.message ||
              (acceptInvite.error as any)?.message ||
              'Failed to accept invite'}
          </p>
        )}

        <Link to="/dashboard" className="mt-6 inline-block text-sm text-indigo-600 hover:text-indigo-500">
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
