import { FormEvent, useState } from 'react';
import { useProjectCollaboration } from '../hooks/useCollaboration';
import { useAuth } from '../hooks/useAuth';
import { ProjectRole } from '../utils/types';

type Props = {
  projectId: string;
  ownerId?: string;
};

const assignableRoles: Array<Exclude<ProjectRole, 'owner'>> = ['editor', 'viewer', 'commenter'];

export function CollaborationPanel({ projectId, ownerId }: Props) {
  const collaboration = useProjectCollaboration(projectId);
  const { user } = useAuth();
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<ProjectRole, 'owner'>>('viewer');
  const [commentText, setCommentText] = useState('');

  const submitInvite = (event: FormEvent) => {
    event.preventDefault();
    if (!inviteEmail.trim()) return;
    collaboration.invite.mutate(
      { email: inviteEmail, role: inviteRole },
      {
        onSuccess: () => setInviteEmail(''),
      },
    );
  };

  const submitComment = (event: FormEvent) => {
    event.preventDefault();
    if (!commentText.trim()) return;
    collaboration.comment.mutate(
      { content: commentText },
      {
        onSuccess: () => setCommentText(''),
      },
    );
  };

  const currentMember = collaboration.members.data?.data.find((member) => member.user_id === user?.id);
  const currentRole: ProjectRole | null =
    user?.id && ownerId === user.id ? 'owner' : currentMember?.role ?? null;
  const canManageMembers = currentRole === 'owner';
  const canInvite = currentRole === 'owner' || currentRole === 'editor';
  const canComment =
    currentRole === 'owner' || currentRole === 'editor' || currentRole === 'commenter';

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
      <section className="bg-white shadow sm:rounded-lg p-4">
        <h3 className="text-lg font-medium text-gray-900">Members</h3>
        {canInvite && (
          <form onSubmit={submitInvite} className="mt-4 space-y-3">
            <input
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder="teammate@example.com"
              className="block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 sm:text-sm"
            />
            <select
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as Exclude<ProjectRole, 'owner'>)}
              className="block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 sm:text-sm"
            >
              {assignableRoles
                .filter((role) => currentRole === 'owner' || role !== 'editor')
                .map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
            </select>
            <button
              type="submit"
              disabled={collaboration.invite.isPending}
              className="w-full rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {collaboration.invite.isPending ? 'Sending...' : 'Send Invite'}
            </button>
          </form>
        )}

        <div className="mt-4 divide-y divide-gray-200">
          {collaboration.members.data?.data.map((member) => (
            <div key={member.user_id} className="py-3 text-sm">
              <div className="font-medium text-gray-900">{member.name || member.email}</div>
              <div className="text-gray-500">{member.email}</div>
              {canManageMembers && (
                <div className="mt-2 flex gap-2">
                  <select
                    value={member.role}
                    disabled={member.role === 'owner' || collaboration.updateRole.isPending}
                    onChange={(event) =>
                      collaboration.updateRole.mutate({
                        userId: member.user_id,
                        role: event.target.value as Exclude<ProjectRole, 'owner'>,
                      })
                    }
                    className="rounded-md border-gray-300 text-sm"
                  >
                    {assignableRoles.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => collaboration.removeMember.mutate(member.user_id)}
                    className="text-red-600 hover:text-red-700 disabled:opacity-50"
                    disabled={member.role === 'owner' || collaboration.removeMember.isPending}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          ))}
          {collaboration.members.data?.data.length === 0 && (
            <p className="py-3 text-sm text-gray-500">No collaborators yet.</p>
          )}
        </div>
      </section>

      <section className="bg-white shadow sm:rounded-lg p-4">
        <h3 className="text-lg font-medium text-gray-900">Comments</h3>
        {canComment && (
          <form onSubmit={submitComment} className="mt-4 space-y-3">
            <textarea
              value={commentText}
              onChange={(event) => setCommentText(event.target.value)}
              maxLength={5000}
              rows={4}
              placeholder="Add a plain-text comment..."
              className="block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 sm:text-sm"
            />
            <button
              type="submit"
              disabled={collaboration.comment.isPending}
              className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {collaboration.comment.isPending ? 'Posting...' : 'Post Comment'}
            </button>
          </form>
        )}
        <div className="mt-4 space-y-4">
          {collaboration.comments.data?.data.map((comment) => (
            <article key={comment.comment_id} className="rounded-md border border-gray-200 p-3">
              <div className="text-sm font-medium text-gray-900">
                {comment.user.name || comment.user.email}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700">{comment.content}</p>
              {comment.childComments.length > 0 && (
                <div className="mt-3 space-y-2 border-l border-gray-200 pl-3">
                  {comment.childComments.map((reply) => (
                    <div key={reply.comment_id} className="text-sm text-gray-700">
                      <span className="font-medium">{reply.user.name || reply.user.email}: </span>
                      {reply.content}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
          {collaboration.comments.data?.data.length === 0 && (
            <p className="text-sm text-gray-500">No comments yet.</p>
          )}
        </div>
      </section>

      <section className="bg-white shadow sm:rounded-lg p-4">
        <h3 className="text-lg font-medium text-gray-900">Activity</h3>
        <div className="mt-4 space-y-3">
          {collaboration.activity.data?.data.map((item) => (
            <div key={item.id} className="text-sm">
              <div className="font-medium text-gray-900">{item.action.replace(/_/g, ' ')}</div>
              <div className="text-gray-500">
                {item.user?.name || item.user?.email || 'System'} ·{' '}
                {new Date(item.created_at).toLocaleString()}
              </div>
            </div>
          ))}
          {collaboration.activity.data?.data.length === 0 && (
            <p className="text-sm text-gray-500">No activity yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
