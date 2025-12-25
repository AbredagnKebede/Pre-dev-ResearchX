import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';

/**
 * Mock Integration AI Service
 * Combines all task outputs into a cohesive report
 */
@Injectable()
export class IntegrationAIService {
  constructor(private prisma: PrismaService) {}

  /**
   * Synthesize all task outputs into a complete report
   * @param researchProjectId Research project ID
   * @returns Combined markdown report
   */
  async synthesizeReport(researchProjectId: string): Promise<string> {
    // Fetch all completed tasks
    const tasks = await this.prisma.researchTask.findMany({
      where: {
        researchProjectId,
        status: 'completed',
      },
      orderBy: {
        taskId: 'asc',
      },
    });

    // Combine all markdown reports
    const sections = tasks.map((task) => task.markdownReport || '').filter(Boolean);

    // Generate combined report with table of contents
    const combinedReport = this.generateCombinedReport(sections, tasks);

    return combinedReport;
  }

  private generateCombinedReport(
    sections: string[],
    tasks: Array<{ taskId: string; taskName: string }>,
  ): string {
    const toc = tasks
      .map((task, index) => `${index + 1}. [${task.taskName}](#section-${index + 1})`)
      .join('\n');

    return `# Master Research Report

## Table of Contents
${toc}

---

${sections
  .map(
    (section, index) => `
## Section ${index + 1}: ${tasks[index]?.taskName || 'Analysis'}

${section}
`,
  )
  .join('\n---\n')}

## Executive Summary

This comprehensive research report synthesizes findings from multiple specialized analyses, providing a holistic view of the project's viability, market potential, financial feasibility, and technical requirements.

### Key Highlights
- Market analysis reveals competitive landscape with growth opportunities
- Financial projections show path to profitability within 18 months
- Technical stack is proven and development is feasible

### Recommendations
1. Proceed with MVP development focusing on identified market gaps
2. Secure initial funding through bootstrapping or angel investment
3. Build core team with 2 developers and 1 designer
4. Target 3-month MVP timeline with 6-month full product launch

---

*Report generated on ${new Date().toISOString().split('T')[0]}*
`;
  }
}

