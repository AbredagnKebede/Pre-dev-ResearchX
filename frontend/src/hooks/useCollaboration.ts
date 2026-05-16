import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { collaborationApi } from '../utils/collaborationApi';
import { createProjectSocket } from '../utils/socket';
import { ProjectRole } from '../utils/types';

export function useProjectCollaboration(projectId: string | undefined) {
  const queryClient = useQueryClient();

  const members = useQuery({
    queryKey: ['project-members', projectId],
    queryFn: () => collaborationApi.getMembers(projectId!),
    enabled: !!projectId,
  });

  const comments = useQuery({
    queryKey: ['project-comments', projectId],
    queryFn: () => collaborationApi.getComments(projectId!),
    enabled: !!projectId,
  });

  const activity = useQuery({
    queryKey: ['project-activity', projectId],
    queryFn: () => collaborationApi.getActivity(projectId!),
    enabled: !!projectId,
  });

  useEffect(() => {
    if (!projectId) return undefined;

    const socket = createProjectSocket(projectId, 'collaboration');
    const refreshCollaboration = () => {
      void queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-comments', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-activity', projectId] });
    };

    socket.on('comment:created', refreshCollaboration);
    socket.on('comment:updated', refreshCollaboration);
    socket.on('comment:deleted', refreshCollaboration);
    socket.on('member:joined', refreshCollaboration);
    socket.on('member:left', refreshCollaboration);
    socket.on('member:role_changed', refreshCollaboration);
    socket.on('activity:new', refreshCollaboration);

    return () => {
      socket.disconnect();
    };
  }, [projectId, queryClient]);

  const invite = useMutation({
    mutationFn: ({ email, role }: { email: string; role: Exclude<ProjectRole, 'owner'> }) =>
      collaborationApi.createInvite(projectId!, email, role),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-activity', projectId] });
    },
  });

  const comment = useMutation({
    mutationFn: ({ content, parentCommentId }: { content: string; parentCommentId?: string }) =>
      collaborationApi.createComment(projectId!, content, parentCommentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['project-comments', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-activity', projectId] });
    },
  });

  const updateRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Exclude<ProjectRole, 'owner'> }) =>
      collaborationApi.updateMemberRole(projectId!, userId, role),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-activity', projectId] });
    },
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) => collaborationApi.removeMember(projectId!, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-activity', projectId] });
    },
  });

  return {
    members,
    comments,
    activity,
    invite,
    comment,
    updateRole,
    removeMember,
  };
}
