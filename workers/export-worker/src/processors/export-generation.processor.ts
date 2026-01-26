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

/**
 * Generate HTML from markdown
 */
function generateHtml(markdown: string, title: string): string {
  // Convert markdown to HTML
  const htmlContent = marked(markdown, {
    breaks: true,
    gfm: true,
  });

  // Wrap in professional HTML document
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body {
      font-family: 'Georgia', 'Times New Roman', serif;
      line-height: 1.6;
      max-width: 900px;
      margin: 0 auto;
      padding: 40px 20px;
      color: #333;
      background-color: #fff;
    }
    h1 {
      color: #2c3e50;
      border-bottom: 3px solid #3498db;
      padding-bottom: 10px;
      margin-top: 30px;
      font-size: 2.5em;
    }
    h2 {
      color: #34495e;
      margin-top: 25px;
      border-bottom: 2px solid #ecf0f1;
      padding-bottom: 5px;
      font-size: 2em;
    }
    h3 {
      color: #7f8c8d;
      margin-top: 20px;
      font-size: 1.5em;
    }
    p {
      margin: 15px 0;
      text-align: justify;
    }
    ul, ol {
      margin: 15px 0;
      padding-left: 30px;
    }
    li {
      margin: 8px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 20px 0;
    }
    th, td {
      border: 1px solid #ddd;
      padding: 12px;
      text-align: left;
    }
    th {
      background-color: #3498db;
      color: white;
    }
    strong {
      color: #2c3e50;
      font-weight: 600;
    }
    code {
      background-color: #f4f4f4;
      padding: 2px 6px;
      border-radius: 3px;
      font-family: 'Courier New', monospace;
    }
    pre {
      background-color: #f4f4f4;
      padding: 15px;
      border-radius: 5px;
      overflow-x: auto;
    }
    blockquote {
      border-left: 4px solid #3498db;
      margin: 20px 0;
      padding-left: 20px;
      color: #555;
      font-style: italic;
    }
    hr {
      border: none;
      border-top: 2px solid #ecf0f1;
      margin: 30px 0;
    }
    @media print {
      body {
        padding: 0;
      }
    }
  </style>
</head>
<body>
  <h1>${title}</h1>
  ${htmlContent}
</body>
</html>`;
}
