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

