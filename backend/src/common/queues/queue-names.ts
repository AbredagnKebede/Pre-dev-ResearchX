/**
 * Queue name constants for BullMQ
 * These must match exactly with worker queue names
 */
export const QUEUE_NAMES = {
  RESEARCH_SUBMISSIONS: 'research-submissions',
  RESEARCH_TASKS: 'research-tasks',
  RESEARCH_SYNTHESIS: 'research-synthesis',
  PDF_GENERATION: 'pdf-generation',
  RESEARCH_REFINEMENTS: 'research-refinements',
  EMBEDDINGS_GENERATE: 'embeddings-generate',
  NOTIFICATIONS_EMAIL: 'notifications-email',
  RETENTION_CLEANUP: 'retention-cleanup',
  EXPORTS_GENERATION: 'exports-generation',
  MONITORING_SCRAPE: 'monitoring-scrape',
  DIGESTS_WEEKLY: 'digests-weekly',
  PIPELINE_WATCHDOG: 'pipeline-watchdog',
  OUTBOX_DISPATCH: 'outbox-dispatch',
  DEAD_LETTER: 'dead-letter',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
