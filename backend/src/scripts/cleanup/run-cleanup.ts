/**
 * One-time database cleanup script.
 *
 * Fixes orphaned projects, stuck report versions, task-project inconsistencies,
 * and duplicate benchmark scores left by pre-Sprint-1 bugs.
 *
 * Usage:
 *   npx ts-node backend/src/scripts/cleanup/run-cleanup.ts              # dry-run
 *   npx ts-node backend/src/scripts/cleanup/run-cleanup.ts --apply      # apply
 *
 * Safe to re-run: all operations are idempotent (guarded updateMany).
 */
import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(__dirname, '../../../../.env') });

const prisma = new PrismaClient();
const dryRun = !process.argv.includes('--apply');

interface CleanupResult {
  script: string;
  found: number;
  fixed: number;
  details: unknown[];
}

// ─── Script 1: Fail stuck projects ─────────────────────────────────────────

async function failStuckProjects(): Promise<CleanupResult> {
  const STUCK_THRESHOLD_MS = 60 * 60 * 1000;
  const cutoff = new Date(Date.now() - STUCK_THRESHOLD_MS);

  const stuck = await prisma.researchProject.findMany({
    where: {
      status: { in: ['processing', 'refining', 'queued'] },
      updatedAt: { lt: cutoff },
    },
    select: { id: true, status: true, updatedAt: true },
  });

  const details: unknown[] = [];
  let fixed = 0;

  for (const project of stuck) {
    if (!dryRun) {
      const result = await prisma.researchProject.updateMany({
        where: { id: project.id, status: project.status },
        data: {
          status: 'failed',
          completedAt: new Date(),
          updatedAt: new Date(),
        },
      });
      if (result.count > 0) fixed++;
    }
    details.push({
      projectId: project.id,
      previousStatus: project.status,
      stuckSince: project.updatedAt,
    });
  }

  return {
    script: 'failStuckProjects',
    found: stuck.length,
    fixed: dryRun ? 0 : fixed,
    details,
  };
}

// ─── Script 2: Fail stuck report versions ──────────────────────────────────

async function failStuckReportVersions(): Promise<CleanupResult> {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);

  const stuck = await prisma.reportVersion.findMany({
    where: { status: 'generating', createdAt: { lt: cutoff } },
    select: { id: true, researchProjectId: true, createdAt: true },
  });

  let fixed = 0;
  for (const version of stuck) {
    if (!dryRun) {
      const result = await prisma.reportVersion.updateMany({
        where: { id: version.id, status: 'generating' },
        data: { status: 'failed' },
      });
      if (result.count > 0) fixed++;
    }
  }

  return {
    script: 'failStuckReportVersions',
    found: stuck.length,
    fixed: dryRun ? 0 : fixed,
    details: stuck,
  };
}

// ─── Script 3: Reconcile task-project consistency ──────────────────────────

async function reconcileTaskProjectConsistency(): Promise<CleanupResult> {
  const processingProjects = await prisma.researchProject.findMany({
    where: { status: 'processing' },
    include: { researchTasks: { select: { id: true, status: true } } },
  });

  const details: unknown[] = [];
  let fixed = 0;

  for (const project of processingProjects) {
    const tasks = project.researchTasks;
    if (tasks.length === 0) continue;

    const allTerminal = tasks.every(
      t => t.status === 'completed' || t.status === 'failed'
    );
    if (!allTerminal) continue;

    const hasFailures = tasks.some(t => t.status === 'failed');
    const reason = hasFailures
      ? `${tasks.filter(t => t.status === 'failed').length} tasks failed`
      : 'All tasks completed but synthesis never triggered';

    if (!dryRun) {
      const result = await prisma.researchProject.updateMany({
        where: { id: project.id, status: 'processing' },
        data: { status: 'failed', completedAt: new Date() },
      });
      if (result.count > 0) fixed++;
    }
    details.push({ projectId: project.id, action: 'marked_failed', reason });
  }

  return {
    script: 'reconcileTaskProjectConsistency',
    found: details.length,
    fixed: dryRun ? 0 : fixed,
    details,
  };
}

// ─── Script 4: Deduplicate benchmark scores ────────────────────────────────

async function deduplicateBenchmarkScores(): Promise<CleanupResult> {
  const projects = await prisma.researchProject.findMany({
    select: { id: true },
  });
  let totalRemoved = 0;
  const details: unknown[] = [];

  for (const project of projects) {
    const scores = await prisma.benchmarkScore.findMany({
      where: { researchProjectId: project.id },
      orderBy: { createdAt: 'desc' },
    });
    if (scores.length <= 1) continue;

    const toRemove = scores.slice(1);
    if (!dryRun) {
      await prisma.benchmarkScore.deleteMany({
        where: { id: { in: toRemove.map(s => s.id) } },
      });
    }
    totalRemoved += toRemove.length;
    details.push({ projectId: project.id, duplicatesRemoved: toRemove.length });
  }

  return {
    script: 'deduplicateBenchmarkScores',
    found: totalRemoved,
    fixed: dryRun ? 0 : totalRemoved,
    details,
  };
}

// ─── Script 5: Report completed projects without ready report ──────────────

async function flagCompletedWithoutReport(): Promise<CleanupResult> {
  const completedNoReport = await prisma.researchProject.findMany({
    where: {
      status: 'completed',
      reportVersions: { none: { status: 'ready' } },
    },
    select: { id: true },
  });

  return {
    script: 'flagCompletedWithoutReport',
    found: completedNoReport.length,
    fixed: 0,
    details: completedNoReport.map(p => ({
      projectId: p.id,
      action: 'flagged_for_review',
      reason: 'completed project has no ready report version',
    })),
  };
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n═══ ResearchX Database Cleanup ═══`);
  console.log(
    `Mode: ${dryRun ? 'DRY RUN (no changes)' : 'APPLY (writing changes)'}\n`
  );

  const scripts = [
    failStuckProjects,
    failStuckReportVersions,
    reconcileTaskProjectConsistency,
    deduplicateBenchmarkScores,
    flagCompletedWithoutReport,
  ];

  for (const script of scripts) {
    try {
      const result = await script();
      console.log(
        `[${result.script}] Found: ${result.found}, Fixed: ${result.fixed}`
      );
      if (result.details.length > 0 && result.details.length <= 20) {
        console.log(`  Details:`, JSON.stringify(result.details, null, 2));
      } else if (result.details.length > 20) {
        console.log(`  (${result.details.length} items, showing first 5)`);
        console.log(
          `  Details:`,
          JSON.stringify(result.details.slice(0, 5), null, 2)
        );
      }
    } catch (error) {
      console.error(`[${script.name}] ERROR:`, error);
    }
  }

  console.log(`\n═══ Cleanup ${dryRun ? 'dry run' : 'applied'} complete ═══\n`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
