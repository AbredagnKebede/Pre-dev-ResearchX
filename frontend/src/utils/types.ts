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
  current_tier?: string;
  required_tier?: string;
  resource?: string;
  usage?: {
    current?: number;
    limit: number;
  };
  upgrade_url?: string;
}

export interface TierLimits {
  researches_per_month: number;
  chat_messages_per_project: number;
  retention_days: number;
  collaboration: boolean;
  monitoring: boolean;
}

export interface BillingSubscription {
  subscription_id?: string;
  tier: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  limits: TierLimits;
}

export interface BillingInvoice {
  id: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  pdfUrl?: string;
}

export interface BillingSubscribeResponse {
  requires_confirmation?: boolean;
  subscription_id?: string;
  checkout_session_id?: string;
  checkout_url?: string;
  tier_pending?: string;
  tier?: string;
  status?: string;
  message?: string;
}

export interface BillingMutationResponse {
  requires_confirmation?: boolean;
  current_tier?: string;
  requested_tier?: string;
  status?: string;
  message?: string;
  success?: boolean;
  cancel_at_period_end?: boolean;
  effective_date?: string;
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
    totalPages?: number;
  };
}

export interface ChatSource {
  section_name: string;
  chunk_index: number;
  report_version_id: string;
  score?: number;
  preview: string;
}

export interface ChatCitation {
  section_name: string;
  chunk_index: number;
}

export interface ChatResponse {
  message: string;
  citations: ChatCitation[];
  sources: ChatSource[];
  reportVersionId: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tokensUsed?: number;
  createdAt: string;
}

export type MonitoringFrequency = 'daily' | 'weekly' | 'monthly';
export type MonitoringSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface MonitoringAlertThresholds {
  low?: boolean;
  medium?: boolean;
  high?: boolean;
  critical?: boolean;
}

export interface MonitoringConfigInput {
  competitors: string[];
  keywords: string[];
  regulatory_jurisdictions: string[];
  alert_thresholds: MonitoringAlertThresholds;
  frequency: MonitoringFrequency;
}

export interface MonitoringConfigResponse {
  id: string;
  researchProjectId: string;
  enabled: boolean;
  config: MonitoringConfigInput & { last_scrape_at?: string | null };
}

export interface MonitoringAlert {
  id: string;
  alertType: string;
  title: string;
  description?: string;
  sourceUrl?: string;
  severity: MonitoringSeverity;
  fingerprint?: string;
  isRead: boolean;
  createdAt: string;
}

export interface InviteResponse {
  invite_id: string;
  email: string;
  role: Exclude<ProjectRole, 'owner'>;
  expires_at: string;
}

