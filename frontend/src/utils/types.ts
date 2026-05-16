// TypeScript interfaces matching backend DTOs

export interface User {
  id: string;
  email: string;
  tier: string;
  firstName?: string;
  lastName?: string;
}

export interface AuthResponse {
  user: User;
  access_token: string;
}

export interface LoginDto {
  email: string;
  password: string;
}

export interface RegisterDto {
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
}

export interface ResearchProject {
  id: string;
  ownerId?: string;
  title: string;
  status: string;
  created_at: string | Date;
  description?: string;
  industry?: string;
  targetLocations?: string[];
  implementationIntent?: string;
  budgetRange?: string;
  timelineGoal?: string;
  constraints?: string[];
  reportVersions?: Array<{
    versionNumber: number;
    status: string;
    mrpPdfAttachment?: {
      s3Key: string;
      fileName: string;
    };
  }>;
}

export interface ResearchListResponse {
  projects: ResearchProject[];
}

export interface DownloadResponse {
  download_url: string;
  expires_in: number;
  file_name: string;
}

export interface ApiError {
  message: string;
  statusCode?: number;
  error?: string;
}

export type ProjectRole = 'owner' | 'editor' | 'viewer' | 'commenter';

export interface TeamMember {
  user_id: string;
  email: string;
  name: string | null;
  role: ProjectRole;
  joined_at: string;
  invited_by: string | null;
}

export interface CommentUser {
  id: string;
  name: string | null;
  email: string;
}

export interface ProjectComment {
  comment_id: string;
  content: string;
  section_name: string | null;
  parent_comment_id?: string | null;
  is_resolved: boolean;
  created_at: string;
  updated_at: string;
  user: CommentUser;
  childComments: ProjectComment[];
}

export interface ActivityItem {
  id: string;
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
  user: CommentUser | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
  };
}

export interface InviteResponse {
  invite_id: string;
  email: string;
  role: Exclude<ProjectRole, 'owner'>;
  expires_at: string;
}

