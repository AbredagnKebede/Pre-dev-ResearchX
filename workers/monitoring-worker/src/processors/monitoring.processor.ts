import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';
import { ScraperService } from '../services/scraper.service';
import * as crypto from 'crypto';

const prisma = new PrismaClient();
const scraperService = new ScraperService();
const redisConnection = createConnection();
const emailQueue = new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, {
  connection: redisConnection,
});

type MonitoringJobData = {
  researchProjectId: string;
  monitoringConfig: {
    competitors: string[];
    keywords: string[];
    regulatory_jurisdictions: string[];
    alert_thresholds: {
      low?: boolean;
      medium?: boolean;
      high?: boolean;
      critical?: boolean;
    };
    frequency: 'daily' | 'weekly' | 'monthly';
  };
};

export async function processMonitoringScrape(job: Job<MonitoringJobData>) {
  const { researchProjectId, monitoringConfig } = job.data;

  const config = await prisma.monitoringConfig.findUnique({
    where: { researchProjectId },
  });

  if (!config || !config.enabled) {
    return { alertsGenerated: 0, emailsQueued: 0 };
  }

  const configData = config.config as any;
  let alertsGenerated = 0;
  let emailsQueued = 0;

  for (const competitorUrl of monitoringConfig.competitors) {
    try {
      let content: string;
      try {
        content = await scraperService.scrapeWithCheerio(competitorUrl);
      } catch {
        content = await scraperService.scrapeWithPlaywright(competitorUrl);
      }

      const currentHash = crypto.createHash('sha256').update(content).digest('hex');
      const previousHash = configData.competitor_hashes?.[competitorUrl] || null;

      if (await scraperService.detectChanges(content, previousHash)) {
        const alert = await prisma.monitoringAlert.create({
          data: {
            researchProjectId,
            alertType: 'competitor_update',
            title: `Competitor website updated: ${competitorUrl}`,
            description: 'Significant changes detected on competitor website',
            sourceUrl: competitorUrl,
            severity: 'medium',
          },
        });

        alertsGenerated++;

        if (monitoringConfig.alert_thresholds.medium) {
          await emailQueue.add('send-email', {
            type: 'monitoring_alert',
            to: (await prisma.researchProject.findUnique({
              where: { id: researchProjectId },
              include: { owner: true },
            }))?.owner.email,
            subject: `Monitoring Alert: Competitor Update`,
            body: `A competitor website has been updated: ${competitorUrl}`,
            data: { alertId: alert.id },
          });
          emailsQueued++;
        }
      }

      if (!configData.competitor_hashes) {
        configData.competitor_hashes = {};
      }
      configData.competitor_hashes[competitorUrl] = currentHash;
    } catch (error) {
      console.error(`Failed to scrape competitor ${competitorUrl}:`, error);
    }
  }

  for (const keyword of monitoringConfig.keywords) {
    try {
      const articles = await scraperService.searchNews([keyword]);

      for (const article of articles) {
        const alert = await prisma.monitoringAlert.create({
          data: {
            researchProjectId,
            alertType: 'news',
            title: article.title,
            description: `News article related to keyword: ${keyword}`,
            sourceUrl: article.url,
            severity: 'low',
          },
        });

        alertsGenerated++;

        if (monitoringConfig.alert_thresholds.low) {
          await emailQueue.add('send-email', {
            type: 'monitoring_alert',
            to: (await prisma.researchProject.findUnique({
              where: { id: researchProjectId },
              include: { owner: true },
            }))?.owner.email,
            subject: `Monitoring Alert: News Update`,
            body: `New article found: ${article.title}`,
            data: { alertId: alert.id },
          });
          emailsQueued++;
        }
      }
    } catch (error) {
      console.error(`Failed to search news for keyword ${keyword}:`, error);
    }
  }

  for (const jurisdiction of monitoringConfig.regulatory_jurisdictions) {
    try {
      const updates = await scraperService.checkRegulatoryUpdates(jurisdiction);

      for (const update of updates) {
        const alert = await prisma.monitoringAlert.create({
          data: {
            researchProjectId,
            alertType: 'regulatory',
            title: update.title,
            description: `Regulatory update in ${jurisdiction}`,
            sourceUrl: update.url,
            severity: 'high',
          },
        });

        alertsGenerated++;

        if (monitoringConfig.alert_thresholds.high) {
          await emailQueue.add('send-email', {
            type: 'monitoring_alert',
            to: (await prisma.researchProject.findUnique({
              where: { id: researchProjectId },
              include: { owner: true },
            }))?.owner.email,
            subject: `Monitoring Alert: Regulatory Update`,
            body: `Regulatory update in ${jurisdiction}: ${update.title}`,
            data: { alertId: alert.id },
          });
          emailsQueued++;
        }
      }
    } catch (error) {
      console.error(`Failed to check regulatory updates for ${jurisdiction}:`, error);
    }
  }

  configData.last_scrape_at = new Date().toISOString();

  await prisma.monitoringConfig.update({
    where: { researchProjectId },
    data: { config: configData },
  });

  const frequencyMap: Record<string, number> = {
    daily: 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000,
    monthly: 30 * 24 * 60 * 60 * 1000,
  };

  const delay = frequencyMap[monitoringConfig.frequency] || frequencyMap.daily;

  const monitoringQueue = new Queue(QUEUE_NAMES.MONITORING_SCRAPE, {
    connection: redisConnection,
  });

  await monitoringQueue.add(
    'scrape-monitoring',
    {
      researchProjectId,
      monitoringConfig,
    },
    {
      jobId: `monitoring-${researchProjectId}`,
      delay,
    },
  );

  return { alertsGenerated, emailsQueued };
}
