import api from './api';
import {
  ActivityItem,
  InviteResponse,
  PaginatedResponse,
  ProjectComment,
  ProjectRole,
  TeamMember,
} from './types';

export const collaborationApi = {
  async createInvite(projectId: string, email: string, role: Exclude<ProjectRole, 'owner'>) {
    const response = await api.post<InviteResponse>(`/research/${projectId}/invite`, {
      email,
      role,
    });
    return response.data;
  },

  async acceptInvite(token: string, inviteId: string) {
    const response = await api.post<{ success: boolean; research_project_id: string; role: ProjectRole }>(
      '/research/invites/accept',
      {
        token,
        invite_id: inviteId,
      },
    );
    return response.data;
  },

  async getMembers(projectId: string) {
    const response = await api.get<PaginatedResponse<TeamMember>>(`/research/${projectId}/members`);
    return response.data;
  },

  async updateMemberRole(projectId: string, userId: string, role: Exclude<ProjectRole, 'owner'>) {
    const response = await api.put<{ success: boolean; role: ProjectRole }>(
      `/research/${projectId}/members/${userId}/role`,
      { role },
    );
    return response.data;
  },

  async removeMember(projectId: string, userId: string) {
    const response = await api.delete<{ success: boolean }>(`/research/${projectId}/members/${userId}`);
    return response.data;
  },

  async getComments(projectId: string) {
    const response = await api.get<PaginatedResponse<ProjectComment>>(`/research/${projectId}/comments`);
    return response.data;
  },

  async createComment(projectId: string, content: string, parentCommentId?: string) {
    const response = await api.post<ProjectComment>(`/research/${projectId}/comments`, {
      content,
      parent_comment_id: parentCommentId,
    });
    return response.data;
  },

  async deleteComment(projectId: string, commentId: string) {
    const response = await api.delete<{ success: boolean }>(`/research/${projectId}/comments/${commentId}`);
    return response.data;
  },

  async getActivity(projectId: string) {
    const response = await api.get<PaginatedResponse<ActivityItem>>(`/research/${projectId}/activity`);
    return response.data;
  },
};
