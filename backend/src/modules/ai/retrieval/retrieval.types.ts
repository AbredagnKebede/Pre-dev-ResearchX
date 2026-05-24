export type RetrievalSourceType =
  | 'web'
  | 'government'
  | 'regulatory'
  | 'patent'
  | 'funding'
  | 'structured';

export interface RetrievalSearchResult {
  title: string;
  url: string;
  snippet?: string;
  publisher?: string;
  sourceType?: RetrievalSourceType;
  retrievedAt?: string;
}

export interface RetrievedEvidence {
  id: string;
  title: string;
  url: string;
  publisher: string;
  retrieved_at: string;
  content_hash: string;
  source_type: RetrievalSourceType;
  credibility_score: number;
  snippet?: string;
  extracted_text?: string;
}

export interface RetrievalTaskInput {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  research_project_id: string;
  research_project: {
    title: string;
    description: string;
    industry?: string;
    targetLocations?: string[];
    constraints?: string[];
  };
}

export interface RetrievalMetadata {
  provider: string;
  query: string;
  query_fingerprint: string;
  retrieval_policy_version: string;
  retrieved_at: string;
  degraded: boolean;
  failure_code?: string;
}

export interface RetrievalResult {
  sources: RetrievedEvidence[];
  metadata: RetrievalMetadata;
}

export interface RetrievalAdapter {
  readonly providerName: string;
  isConfigured(): boolean;
  search(
    query: string,
    options?: { limit?: number }
  ): Promise<RetrievalSearchResult[]>;
}

export interface ContentFetcher {
  fetch(url: string): Promise<{ extractedText: string; contentHash: string }>;
}
