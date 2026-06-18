import * as crypto from 'crypto';

import { Prisma, PrismaClient } from '@prisma/client';
import { Job, Queue } from 'bullmq';

import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';
import { createLogger } from '../../../shared/src/logger';
import { metrics } from '../../../shared/src/metrics';
import { createConnection } from '../../../shared/src/redis';
import {
  EmailJobPayloadSchema,
  MonitoringScrapeJobPayloadSchema,
} from '../../../shared/src/schemas/job-payload.schemas';
import {
  NewsArticle,
  RegulatoryUpdate,
  ScraperService,
} from '../services/scraper.service';


type AlertSeverity = 'low' | 'medium' | 'high' | 'critical';
export type MonitoringTarget = {
  id: string;
  type: string;
  value: string;
  normalizedValue: string;
  lastContentHash: string | null;
};
export type AlertInput = {
  alertType: string;
  title: string;
  description: string;
  sourceUrl?: string | null;
  severity: AlertSeverity;
  fingerprint: string;
  metadata?: Record<string, unknown>;
};
type CreatedAlert = {
  id: string;
  alertType: string;
  title: string;
  description: string | null;
  severity: string;
  sourceUrl: string | null;
  researchProjectId: string;
};

type MonitoringConfigRecord = Awaited<
  ReturnType<PrismaClient['monitoringConfig']['findUnique']>
> & {
  researchProject?: {
    ownerId: string;
    title: string;
    owner: { email: string };
  };
};

type QueueLike = Pick<Queue, 'add'>;

export interface MonitoringProcessorDeps {
  prisma: PrismaClient;
  scraperService: Pick<
    ScraperService,
    'scrapeWithCheerio' | 'scrapeWithPlaywright' | 'detectChanges' | 'searchNews' | 'checkRegulatoryUpdates'
  >;
  emailQueue: QueueLike;
  monitoringQueue: QueueLike;
}

const logger = createLogger('monitoring-worker');
let defaultDeps: MonitoringProcessorDeps | null = null;

/* istanbul ignore next -- bootstrap wiring is verified by typecheck/build; processor behavior is tested via injected dependencies. */
function getDefaultDeps(): MonitoringProcessorDeps {
  if (!defaultDeps) {
    const redisConnection = createConnection();
    defaultDeps = {
      prisma: new PrismaClient(),
      scraperService: new ScraperService(),
      emailQueue: new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, {
        connection: redisConnection,
      }),
      monitoringQueue: new Queue(QUEUE_NAMES.MONITORING_SCRAPE, {
        connection: redisConnection,
      }),
    };
  }

  return defaultDeps;
}

/* istanbul ignore next -- thin BullMQ adapter around the injected processor. */
export async function processMonitoringScrape(job: Job) {
  return processMonitoringScrapeWithDeps(job, getDefaultDeps());
}

/**
 * Release the lazily-created default resources (Prisma + the email/monitoring
 * queues) on shutdown so SIGTERM/SIGINT does not leak connections. Safe when no
 * default deps were ever created (tests inject their own).
 */
export async function closeDefaultDeps(): Promise<void> {
  const deps = defaultDeps;
  if (!deps) return;
  /* istanbul ignore next -- only the lazily-created production clients reach here. */
  defaultDeps = null;
  /* istanbul ignore next */
  const closeQueue = (q: QueueLike): Promise<void> => {
    const closable = q as Partial<Queue>;
    return typeof closable.close === 'function' ? closable.close() : Promise.resolve();
  };
  /* istanbul ignore next */
  await Promise.allSettled([
    deps.prisma.$disconnect(),
    closeQueue(deps.emailQueue),
    closeQueue(deps.monitoringQueue),
  ]);
}

export async function processMonitoringScrapeWithDeps(
  job: Pick<Job, 'data' | 'id'>,
  deps: MonitoringProcessorDeps,
) {
  const payload = MonitoringScrapeJobPayloadSchema.parse(job.data);
  const { researchProjectId, monitoringConfigId } = payload;

  const config = (await deps.prisma.monitoringConfig.findUnique({
    where: { id: monitoringConfigId },
    include: {
      researchProject: {
        include: { owner: true },
      },
    },
  })) as MonitoringConfigRecord;

  if (!config || !config.enabled) {
    metrics.increment('monitoring_scrape_skipped_total', { reason: 'disabled_or_missing' });
    return { alertsGenerated: 0, emailsQueued: 0 };
  }

  if (config.researchProjectId !== researchProjectId) {
    metrics.increment('monitoring_scrape_failed_total', { reason: 'payload_config_mismatch' });
    throw new Error('Monitoring job payload does not match monitoring config');
  }

  if (!config.researchProject) {
    throw new Error('Monitoring config is missing its research project relation');
  }

  const configData = config.config as {
    frequency?: 'daily' | 'weekly' | 'monthly';
    alert_thresholds?: Partial<Record<AlertSeverity, boolean>>;
    last_scrape_at?: string | null;
  };
  const thresholds = resolveThresholds(configData.alert_thresholds);
  const startedAt = new Date();
  let targetsAttempted = 0;
  let targetsSucceeded = 0;
  let targetsFailed = 0;
  let alertsGenerated = 0;
  let emailsQueued = 0;

  const targets = await deps.prisma.monitoringTarget.findMany({
    where: {
      monitoringConfigId,
      enabled: true,
    },
  });

  for (const target of targets as MonitoringTarget[]) {
    targetsAttempted++;
    metrics.increment('monitoring_target_attempt_total', { type: target.type });

    try {
      const alerts = await processTarget(target, deps.scraperService);
      for (const alertInput of alerts) {
        const result = await createAlertIfNew(deps, researchProjectId, alertInput);
        if (!result.created) {
          metrics.increment('monitoring_alert_suppressed_total', {
            alertType: alertInput.alertType,
          });
          continue;
        }

        alertsGenerated++;
        metrics.increment('monitoring_alert_created_total', {
          alertType: alertInput.alertType,
          severity: alertInput.severity,
        });

        await createInAppNotification(
          deps,
          config.researchProject.ownerId,
          config.researchProject.title,
          result.alert,
        );

        if (thresholds[alertInput.severity]) {
          await queueMonitoringEmail(
            deps,
            config.researchProject.owner.email,
            config.researchProject.ownerId,
            config.researchProject.title,
            result.alert,
          );
          emailsQueued++;
          metrics.increment('monitoring_email_queued_total', {
            alertType: alertInput.alertType,
            severity: alertInput.severity,
          });
        }
      }

      targetsSucceeded++;
      await markTargetSuccess(
        deps,
        target.id,
        startedAt,
        alerts.find((alert) => typeof alert.metadata?.contentHash === 'string')?.metadata
          ?.contentHash as string | undefined,
      );
      metrics.increment('monitoring_target_success_total', { type: target.type });
    } catch (error) {
      targetsFailed++;
      await markTargetFailure(deps, target.id, startedAt, error);
      metrics.increment('monitoring_target_failed_total', {
        type: target.type,
        reason: error instanceof Error ? error.name : 'unknown',
      });
      logger.error('Monitoring target failed', {
        jobId: String(job.id ?? ''),
        researchProjectId,
        targetId: target.id,
        targetType: target.type,
        error,
      });
    }
  }

  if (targetsAttempted > 0 && targetsSucceeded === 0) {
    metrics.increment('monitoring_scrape_failed_total', { reason: 'all_targets_failed' });
    throw new Error(`All monitoring targets failed for project ${researchProjectId}`);
  }

  if (targetsSucceeded > 0) {
    await deps.prisma.monitoringConfig.update({
      where: { id: monitoringConfigId },
      data: {
        config: {
          ...configData,
          last_scrape_at: startedAt.toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  await scheduleNextScrapeIfEnabled(
    deps,
    researchProjectId,
    monitoringConfigId,
    configData.frequency,
  );

  // Per-job counts are reported via the per-target counters above; this counter
  // tracks completed scrape runs only (numeric counts as labels would explode
  // Prometheus cardinality).
  metrics.increment('monitoring_scrape_completed_total');

  return {
    alertsGenerated,
    emailsQueued,
    targetsAttempted,
    targetsSucceeded,
    targetsFailed,
  };
}

export function resolveThresholds(
  thresholds?: Partial<Record<AlertSeverity, boolean>>,
): Record<AlertSeverity, boolean> {
  return {
    low: thresholds?.low ?? false,
    medium: thresholds?.medium ?? true,
    high: thresholds?.high ?? true,
    critical: thresholds?.critical ?? true,
  };
}

export async function processTarget(
  target: MonitoringTarget,
  scraperService: MonitoringProcessorDeps['scraperService'],
): Promise<AlertInput[]> {
  if (target.type === 'competitor') {
    return processCompetitorTarget(target, scraperService);
  }
  if (target.type === 'news_keyword') {
    return processNewsTarget(target, scraperService);
  }
  if (target.type === 'regulatory_jurisdiction') {
    return processRegulatoryTarget(target, scraperService);
  }
  throw new Error(`Unsupported monitoring target type: ${target.type}`);
}

async function processCompetitorTarget(
  target: MonitoringTarget,
  scraperService: MonitoringProcessorDeps['scraperService'],
): Promise<AlertInput[]> {
  let content: string;
  try {
    content = await scraperService.scrapeWithCheerio(target.value);
  } catch {
    content = await scraperService.scrapeWithPlaywright(target.value);
  }

  const contentHash = hashValue(content);
  if (!(await scraperService.detectChanges(content, target.lastContentHash))) {
    return [];
  }

  return [
    {
      alertType: 'competitor_update',
      title: `Competitor website updated: ${target.value}`,
      description: 'Significant changes detected on competitor website',
      sourceUrl: target.value,
      severity: 'medium',
      fingerprint: hashValue(`competitor:${target.normalizedValue}:${contentHash}`),
      metadata: { targetId: target.id, contentHash },
    },
  ];
}

async function processNewsTarget(
  target: MonitoringTarget,
  scraperService: MonitoringProcessorDeps['scraperService'],
): Promise<AlertInput[]> {
  const articles = await scraperService.searchNews([target.value]);
  return articles.map((article) => newsArticleToAlert(target, article));
}

async function processRegulatoryTarget(
  target: MonitoringTarget,
  scraperService: MonitoringProcessorDeps['scraperService'],
): Promise<AlertInput[]> {
  const updates = await scraperService.checkRegulatoryUpdates(target.value);
  return updates.map((update) => regulatoryUpdateToAlert(target, update));
}

export function newsArticleToAlert(target: MonitoringTarget, article: NewsArticle): AlertInput {
  return {
    alertType: 'news',
    title: article.title,
    description: `News article related to keyword: ${target.value}`,
    sourceUrl: article.url,
    severity: 'low',
    fingerprint: hashValue(`news:${target.normalizedValue}:${article.url}:${article.title}`),
    metadata: {
      targetId: target.id,
      source: article.source,
      publishedAt: article.publishedAt.toISOString(),
    },
  };
}

export function regulatoryUpdateToAlert(
  target: MonitoringTarget,
  update: RegulatoryUpdate,
): AlertInput {
  return {
    alertType: 'regulatory',
    title: update.title,
    description: `Regulatory update in ${target.value}`,
    sourceUrl: update.url,
    severity: 'high',
    fingerprint: hashValue(`regulatory:${target.normalizedValue}:${update.url}:${update.title}`),
    metadata: {
      targetId: target.id,
      jurisdiction: update.jurisdiction,
      publishedAt: update.publishedAt.toISOString(),
    },
  };
}

async function createAlertIfNew(
  deps: MonitoringProcessorDeps,
  researchProjectId: string,
  input: AlertInput,
) {
  try {
    const alert = await deps.prisma.monitoringAlert.create({
      data: {
        researchProjectId,
        alertType: input.alertType,
        title: input.title,
        description: input.description,
        sourceUrl: input.sourceUrl,
        severity: input.severity,
        fingerprint: input.fingerprint,
        metadata: (input.metadata || {}) as unknown as Prisma.InputJsonValue,
      },
    });

    return { alert, created: true };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const alert = await deps.prisma.monitoringAlert.findFirstOrThrow({
        where: {
          researchProjectId,
          fingerprint: input.fingerprint,
        },
      });
      return { alert, created: false };
    }
    throw error;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    (typeof error === 'object' && error !== null && 'code' in error)
  ) && (error as { code?: string }).code === 'P2002';
}

async function createInAppNotification(
  deps: MonitoringProcessorDeps,
  userId: string,
  researchTitle: string,
  alert: CreatedAlert,
): Promise<void> {
  await deps.prisma.notification.create({
    data: {
      userId,
      researchProjectId: alert.researchProjectId,
      type: 'monitoring_alert',
      title: alert.title,
      body: alert.description,
      data: {
        kind: 'monitoring_alert:new',
        alertId: alert.id,
        alertType: alert.alertType,
        severity: alert.severity,
        sourceUrl: alert.sourceUrl,
        researchProjectId: alert.researchProjectId,
        researchTitle,
      } as unknown as Prisma.InputJsonValue,
    },
  });
}

async function queueMonitoringEmail(
  deps: MonitoringProcessorDeps,
  email: string,
  userId: string,
  researchTitle: string,
  alert: CreatedAlert,
): Promise<void> {
  const payload = EmailJobPayloadSchema.parse({
    job_id: `monitoring-alert-${alert.id}`,
    type: 'monitoring_alert',
    userId,
    email,
    idempotencyKey: `monitoring-alert-${alert.id}`,
    data: {
      alertId: alert.id,
      alertType: alert.alertType,
      title: alert.title,
      description: alert.description,
      severity: alert.severity,
      sourceUrl: alert.sourceUrl,
      researchProjectId: alert.researchProjectId,
      researchTitle,
    },
  });

  await deps.emailQueue.add('send-email', payload, {
    jobId: payload.idempotencyKey,
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 500 },
  });
}

async function markTargetSuccess(
  deps: MonitoringProcessorDeps,
  targetId: string,
  scrapedAt: Date,
  contentHash?: string,
): Promise<void> {
  await deps.prisma.monitoringTarget.update({
    where: { id: targetId },
    data: {
      lastScrapeAt: scrapedAt,
      lastSuccessAt: scrapedAt,
      failureCount: 0,
      lastError: null,
      ...(contentHash ? { lastContentHash: contentHash } : {}),
    },
  });
}

async function markTargetFailure(
  deps: MonitoringProcessorDeps,
  targetId: string,
  scrapedAt: Date,
  error: unknown,
): Promise<void> {
  await deps.prisma.monitoringTarget.update({
    where: { id: targetId },
    data: {
      lastScrapeAt: scrapedAt,
      lastFailureAt: scrapedAt,
      failureCount: { increment: 1 },
      lastError: error instanceof Error ? error.message : String(error),
    },
  });
}

async function scheduleNextScrapeIfEnabled(
  deps: MonitoringProcessorDeps,
  researchProjectId: string,
  monitoringConfigId: string,
  frequency: 'daily' | 'weekly' | 'monthly' = 'daily',
): Promise<void> {
  const config = await deps.prisma.monitoringConfig.findUnique({
    where: { id: monitoringConfigId },
    select: { enabled: true },
  });

  if (!config?.enabled) return;

  const frequencyMap: Record<string, number> = {
    daily: 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000,
    monthly: 30 * 24 * 60 * 60 * 1000,
  };

  await deps.monitoringQueue.add(
    'scrape-monitoring',
    {
      researchProjectId,
      monitoringConfigId,
    },
    {
      jobId: `monitoring-${researchProjectId}-${Date.now()}`,
      delay: frequencyMap[frequency] || frequencyMap.daily,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 500 },
    },
  );
}

export function hashValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
