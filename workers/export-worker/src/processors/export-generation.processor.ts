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
async function generateDocx(markdown: string, title: string): Promise<Buffer> {
  const children: Paragraph[] = [];

  // Add title
  children.push(
    new Paragraph({
      text: title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 400 },
    }),
  );

  // Simple markdown parsing for DOCX
  // Split by lines and process
  const lines = markdown.split('\n');
  let inList = false;
  let listItems: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (rawLine === undefined) continue;
    const line = rawLine.trim();

    if (!line) {
      if (inList && listItems.length > 0) {
        // Flush list
        listItems.forEach((item) => {
          children.push(
            new Paragraph({
              text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
              bullet: { level: 0 },
            }),
          );
        });
        listItems = [];
        inList = false;
      }
      continue;
    }

    // Headers
    if (line.startsWith('# ')) {
      if (inList && listItems.length > 0) {
        listItems.forEach((item) => {
          children.push(
            new Paragraph({
              text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
              bullet: { level: 0 },
            }),
          );
        });
        listItems = [];
        inList = false;
      }
      children.push(
        new Paragraph({
          text: line.substring(2),
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 300, after: 200 },
        }),
      );
    } else if (line.startsWith('## ')) {
      if (inList && listItems.length > 0) {
        listItems.forEach((item) => {
          children.push(
            new Paragraph({
              text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
              bullet: { level: 0 },
            }),
          );
        });
        listItems = [];
        inList = false;
      }
      children.push(
        new Paragraph({
          text: line.substring(3),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 150 },
        }),
      );
    } else if (line.startsWith('### ')) {
      if (inList && listItems.length > 0) {
        listItems.forEach((item) => {
          children.push(
            new Paragraph({
              text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
              bullet: { level: 0 },
            }),
          );
        });
        listItems = [];
        inList = false;
      }
      children.push(
        new Paragraph({
          text: line.substring(4),
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 150, after: 100 },
        }),
      );
    } else if (line.match(/^[-*]\s/) || line.match(/^\d+\.\s/)) {
      // List item
      inList = true;
      listItems.push(line);
    } else {
      // Regular paragraph
      if (inList && listItems.length > 0) {
        listItems.forEach((item) => {
          children.push(
            new Paragraph({
              text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
              bullet: { level: 0 },
            }),
          );
        });
        listItems = [];
        inList = false;
      }

      // Handle bold and italic
      const textRuns: TextRun[] = [];
      let currentText = line;
      let pos = 0;

      while (pos < currentText.length) {
        const boldMatch = currentText.substring(pos).match(/\*\*(.*?)\*\*/);
        const italicMatch = currentText.substring(pos).match(/\*(.*?)\*/);

        if (boldMatch && (!italicMatch || boldMatch.index! < italicMatch.index!)) {
          // Add text before bold
          if (boldMatch.index! > 0) {
            textRuns.push(new TextRun(currentText.substring(pos, pos + boldMatch.index!)));
          }
          // Add bold text
          textRuns.push(new TextRun({ text: boldMatch[1], bold: true }));
          pos += boldMatch.index! + boldMatch[0].length;
        } else if (italicMatch) {
          // Add text before italic
          if (italicMatch.index! > 0) {
            textRuns.push(new TextRun(currentText.substring(pos, pos + italicMatch.index!)));
          }
          // Add italic text
          textRuns.push(new TextRun({ text: italicMatch[1], italics: true }));
          pos += italicMatch.index! + italicMatch[0].length;
        } else {
          // Add remaining text
          textRuns.push(new TextRun(currentText.substring(pos)));
          break;
        }
      }

      children.push(
        new Paragraph({
          children: textRuns.length > 0 ? textRuns : [new TextRun(line)],
          spacing: { after: 200 },
        }),
      );
    }
  }

  // Flush any remaining list items
  if (inList && listItems.length > 0) {
    listItems.forEach((item) => {
      children.push(
        new Paragraph({
          text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
          bullet: { level: 0 },
        }),
      );
    });
  }

  const doc = new Document({
    sections: [
      {
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}
