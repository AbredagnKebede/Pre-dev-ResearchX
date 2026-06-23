export type UserRole = 'user' | 'admin';
export type ResearchStatus = 'queued' | 'processing' | 'generating' | 'completed' | 'failed';
export type ReportVersionStatus = 'generating' | 'ready' | 'failed';
export type TeamRole = 'owner' | 'editor' | 'viewer' | 'commenter';
export type InviteStatus = 'pending' | 'accepted' | 'revoked' | 'expired';
export type UserTier = 'free' | 'basic' | 'premium' | 'enterprise';
export type SubscriptionStatus = 'active' | 'cancelled' | 'canceled' | 'past_due' | 'trialing' | 'incomplete';
export type AlertSeverity = 'low' | 'medium' | 'high' | 'critical' | 'info' | 'warning';
export type DeadLetterStatus = 'pending' | 'replayed' | 'failed';
export type ExportFormat = 'docx' | 'md' | 'html';

export interface ApiErrorResponse {
  message: string;
  code?: string;
  details?: Record<string, unknown>;
}

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface UserDto {
  id: string;
  email: string;
  tier: UserTier;
  firstName?: string;
  lastName?: string;
  name?: string;
  role?: UserRole;
  emailVerified?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthTokensDto {
  accessToken: string;
  refreshToken?: string;
}

export interface AuthResponseDto {
  user: UserDto;
  accessToken: string;
  tokens?: AuthTokensDto;
}

export interface MessageResponseDto {
  message: string;
}

export interface ResearchDto {
  id: string;
  title: string;
  description?: string;
  topic?: string;
  summary?: string;
  status: ResearchStatus;
  ownerId?: string;
  progress: number;
  currentStage?: string;
  currentVersionId?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface FailedTaskDto {
  id: string;
  name: string;
}

export interface ResearchDetailDto extends ResearchDto {
  sections?: ResearchSectionDto[];
  versions?: ResearchVersionDto[];
  failedTasks?: FailedTaskDto[];
  reportContent?: string;
}

export interface ResearchStatusDto {
  id: string;
  status: ResearchStatus;
  progress: number;
  currentStage?: string;
  failedReason?: string;
  updatedAt?: string;
}

export interface ResearchVersionDto {
  id: string;
  researchId: string;
  version: number;
  status: ReportVersionStatus;
  createdAt: string;
  pageCount?: number | null;
  fileSizeBytes?: number | null;
  notes?: string | null;
  isCurrent?: boolean;
}

export interface ResearchSectionDto {
  id: string;
  taskId: string;
  title: string;
  order?: number;
  content?: string;
  assignedAgent?: string;
  completedAt?: string | null;
  citations?: CitationDto[];
  createdAt: string;
  updatedAt: string;
}

export interface CitationDto {
  id: string;
  title: string;
  url?: string;
  authors: string[];
  publishedAt?: string;
  source: string;
}

export interface ExportResponseDto {
  exportId: string;
  status: 'queued' | 'completed' | 'failed';
  estimatedCompletionSeconds?: number;
  downloadUrl?: string;
  expiresIn?: number;
}

export interface RefineResearchResponseDto {
  refinementId: string;
  researchProjectId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  newVersionNumber: number;
  affectedSections: string[];
  estimatedCompletionSeconds?: number;
}

export interface RollbackResponseDto {
  versionId: string;
  versionNumber: number;
  status: ReportVersionStatus;
  createdAt: string;
  parentReportVersionId: string;
  researchProjectId: string;
}

export interface RetryPdfResponseDto {
  researchProjectId: string;
  reportVersionId: string;
  versionNumber: number;
  jobId: string;
  status: 'queued';
  estimatedCompletionSeconds: number;
}

export interface RetryTaskResponseDto {
  researchProjectId: string;
  taskRowId: string;
  taskName: string;
  assignedAgent: string;
  jobId: string;
  status: string;
  attemptNumber: number;
}

export interface SubscriptionDto {
  id?: string;
  tier: Exclude<UserTier, 'free'>;
  planId?: string;
  planName?: string;
  status: SubscriptionStatus;
  currentPeriodEnd: string;
  cancelAtPeriodEnd?: boolean;
}

export interface InvoiceDto {
  id: string;
  number?: string;
  amount: number;
  currency: string;
  status: string;
  pdfUrl?: string;
  createdAt: string;
}

export interface BillingPortalDto {
  url: string;
}

export interface TeamMemberDto {
  researchId: string;
  userId: string;
  user: UserDto;
  role: TeamRole;
  joinedAt: string;
  invitedBy?: string | null;
}

export interface InviteDto {
  id: string;
  researchId: string;
  email: string;
  role: TeamRole;
  status: InviteStatus;
  token: string;
  invitedBy: UserDto;
  expiresAt: string;
  createdAt: string;
}

export interface CommentDto {
  id: string;
  researchId: string;
  sectionName?: string | null;
  parentId?: string;
  author: UserDto;
  body: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
  replies: CommentDto[];
}

export interface ActivityDto {
  id: string;
  researchId: string;
  actor: UserDto;
  action: string;
  details: Record<string, unknown>;
  message?: string;
  createdAt: string;
}

export interface ChatMessageDto {
  id: string;
  researchId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
}

export interface ChatCitationDto {
  sectionName: string;
  chunkIndex: number;
}

export interface ChatSourceDto {
  sectionName: string;
  chunkIndex: number;
  reportVersionId: string;
  score?: number;
  preview: string;
}

export interface ChatResponseDto {
  message: string;
  citations: ChatCitationDto[];
  sources: ChatSourceDto[];
  reportVersionId: string;
}

export interface FileUploadPresignDto {
  attachmentId: string;
  uploadMethod?: 'POST' | 'PUT';
  uploadUrl: string;
  uploadFields?: Record<string, string>;
  headers: Record<string, string>;
  expiresIn: number;
}

export interface FileDto {
  id: string;
  researchId?: string;
  kind?: 'user_upload' | 'export' | 'generated_report';
  status?: 'pending' | 'completed' | 'failed';
  filename: string;
  contentType: string;
  size: number;
  url?: string;
  checksum?: string;
  createdBy?: string;
  downloadExpiresIn?: number;
  createdAt: string;
}

export interface FileUploadCompleteDto {
  attachmentId: string;
  status: 'completed';
}

export interface MonitoringAlertDto {
  id: string;
  researchId: string;
  alertType?: string;
  title?: string;
  description?: string;
  message: string;
  url?: string;
  severity: AlertSeverity;
  fingerprint?: string;
  isRead: boolean;
  createdAt: string;
}

export interface DeadLetterDto {
  id: string;
  queue: string;
  payload: Record<string, unknown>;
  error: string;
  status: DeadLetterStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface LlmKeyPoolKeyDto {
  keyId: string;
  status?: string;
  model?: string;
  rpmLimit?: number;
  remaining?: number;
  resetAt?: string;
  lastUsedAt?: string;
  lastError?: string;
  raw: Record<string, unknown>;
}

export interface LlmKeyPoolProviderDto {
  provider: string;
  status?: string;
  availableKeys?: number;
  totalKeys?: number;
  keys: LlmKeyPoolKeyDto[];
  raw: Record<string, unknown>;
}
