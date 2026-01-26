// Load .env FIRST before any other imports that might need it
import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { marked } from 'marked';
import { uploadToS3 } from '../services/s3-client';

const prisma = new PrismaClient();

/**
 * Aggregate markdown content from research tasks
 */
async function aggregateMarkdownFromTasks(researchProjectId: string): Promise<string> {
  const tasks = await prisma.researchTask.findMany({
    where: {
      researchProjectId,
      status: 'completed',
    },
    orderBy: {
      taskId: 'asc',
    },
  });

  if (tasks.length === 0) {
    throw new Error('No completed tasks found for export');
  }

  // Aggregate markdown reports from all tasks
  const markdownSections = tasks
    .map((task) => {
      if (!task.markdownReport) {
        return null;
      }
      // Add task header if available
      const header = task.taskName ? `## ${task.taskName}\n\n` : '';
      return header + task.markdownReport;
    })
    .filter((section): section is string => section !== null);

  return markdownSections.join('\n\n---\n\n');
}

/**
 * Convert markdown to DOCX document
 */
