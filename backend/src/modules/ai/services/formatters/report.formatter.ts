import { Injectable, Logger } from '@nestjs/common';
import {
  ResearchProjectData,
  TaskData,
  HolisticAnalysisResult,
  BenchmarkScoresResponse,
  SynthesisResults,
} from '../types/integration-ai.types';
import { formatEvidenceContractMarkdown } from '../../retrieval/evidence-grounding';

/**
 * Service responsible for formatting and assembling the final research report
 * Separates presentation logic from business logic
 */
@Injectable()
export class ReportFormatter {
  private readonly logger = new Logger(ReportFormatter.name);

  /**
   * Assemble final report with all components
   */
  assembleFinalReport(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
    synthesisResults: SynthesisResults,
  ): string {
    const sections: string[] = [];

    // Title Page
    sections.push(`# ${projectData.title}\n\n*Master Research Report*\n\n---\n\n`);

    // Executive Summary
    sections.push(`## Executive Summary\n\n${synthesisResults.executiveSummary}\n\n---\n\n`);

    if (synthesisResults.quality?.status === 'degraded') {
      sections.push(this.formatSynthesisQualityWarning(synthesisResults));
    }

    // Table of Contents
    const toc = tasksData
      .map((task, index) => `${index + 1}. [${task.taskName}](#section-${index + 1})`)
      .join('\n');
    sections.push(`## Table of Contents\n\n${toc}\n\n---\n\n`);

    // Research Sections with Cross-References
    const sectionsWithCrossRefs = this.injectCrossReferences(
      tasksData,
      synthesisResults.holisticAnalysis,
    );
    sections.push(sectionsWithCrossRefs);

    // Benchmark Scores Summary
    sections.push(
      this.formatBenchmarkScoresSummary(synthesisResults.benchmarkScores),
    );

    // Next Steps
    sections.push(`## Next Steps\n\n${synthesisResults.nextSteps}\n\n---\n\n`);

    // Footer
    sections.push(
      `*Report generated on ${new Date().toISOString().split('T')[0]}*\n`,
    );

    return sections.join('\n');
  }

  private formatSynthesisQualityWarning(synthesisResults: SynthesisResults): string {
    const findings = synthesisResults.quality?.findings ?? [];
    const details = findings.length > 0
      ? findings.map((finding) => `- ${finding}`).join('\n')
      : '- One or more synthesis components used a fallback path.';

    return [
      '## Synthesis Quality Warning',
      '',
      'This report was generated with explicit degraded synthesis metadata. Review the findings below before relying on the report as final.',
      '',
      details,
      '',
      '---',
      '',
    ].join('\n');
  }

  /**
   * Inject cross-references into sections
   */
  private injectCrossReferences(
    tasksData: TaskData[],
    holisticAnalysis: HolisticAnalysisResult,
  ): string {
    const sections: string[] = [];

    tasksData.forEach((task, index) => {
      const sectionNumber = index + 1;
      let sectionContent = task.markdownReport || '';
      const evidenceContent = formatEvidenceContractMarkdown(task.resultData, {
        headingLevel: 3,
      });
      if (evidenceContent && !sectionContent.includes('Evidence And Source Notes')) {
        sectionContent = `${sectionContent.trim()}\n\n${evidenceContent}`;
      }

      // Add cross-references based on holistic analysis
      const relevantCrossRefs = holisticAnalysis.cross_references.filter(
        (ref) => ref.from_section === task.taskName || ref.to_section === task.taskName,
      );

      if (relevantCrossRefs.length > 0) {
        const crossRefText = relevantCrossRefs
          .map((ref) => {
            const targetSectionIndex = tasksData.findIndex(
              (t) => t.taskName === ref.to_section,
            );
            if (targetSectionIndex >= 0) {
              return `> **See also:** [${ref.to_section}](#section-${targetSectionIndex + 1}) - ${ref.reason}`;
            }
            return null;
          })
          .filter(Boolean)
          .join('\n');

        if (crossRefText) {
          sectionContent = `${sectionContent}\n\n${crossRefText}\n`;
        }
      }

      sections.push(
        `## Section ${sectionNumber}: ${task.taskName}\n\n${sectionContent}\n\n---\n\n`,
      );
    });

    return sections.join('\n');
  }

  /**
   * Format benchmark scores summary
   * Handles malformed data gracefully with defensive checks
   */
  private formatBenchmarkScoresSummary(scores: BenchmarkScoresResponse): string {
    const summary = `## Benchmark Scores\n\n`;
    const scoreTable = `| Dimension | Score | Assessment |
|-----------|-------|------------|
| Market Viability | ${scores.scores.market_viability}/10 | ${this.getScoreAssessment(scores.scores.market_viability)} |
| Implementation Difficulty | ${scores.scores.implementation_difficulty}/10 | ${this.getDifficultyAssessment(scores.scores.implementation_difficulty)} |
| Competitive Advantage | ${scores.scores.competitive_advantage}/10 | ${this.getScoreAssessment(scores.scores.competitive_advantage)} |
| Financial Feasibility | ${scores.scores.financial_feasibility}/10 | ${this.getScoreAssessment(scores.scores.financial_feasibility)} |
| Overall Success Probability | ${scores.scores.overall_success_probability}/10 | ${this.getScoreAssessment(scores.scores.overall_success_probability)} |

### Detailed Analysis

${Object.entries(scores.reasoning || {})
  .map(([key, value]) => {
    // Defensive checks for malformed data after JSON repair
    if (!value || typeof value !== 'object') {
      this.logger.warn(`Invalid reasoning structure for ${key}, using fallback`);
      return `#### ${this.formatDimensionName(key)}\n\n**Score: N/A**\n\n*Reasoning data unavailable*\n\n`;
    }

    const score = typeof value.score === 'number' ? value.score : 'N/A';
    const factors = Array.isArray(value.factors) ? value.factors : [];
    const evidence = Array.isArray(value.evidence) ? value.evidence : [];
    const concerns = Array.isArray(value.concerns) ? value.concerns : [];

    return `#### ${this.formatDimensionName(key)}\n\n**Score: ${score}/10**\n\n**Key Factors:**\n${factors.length > 0 ? factors.map((f) => `- ${f}`).join('\n') : '*No factors available*'}\n\n**Supporting Evidence:**\n${evidence.length > 0 ? evidence.map((e) => `- ${e}`).join('\n') : '*No evidence available*'}\n\n${concerns.length > 0 ? `**Concerns:**\n${concerns.map((c) => `- ${c}`).join('\n')}\n\n` : ''}`;
  })
  .join('\n')}
`;

    return summary + scoreTable + '\n---\n\n';
  }

  private getScoreAssessment(score: number): string {
    if (score >= 8) return 'Excellent';
    if (score >= 6) return 'Good';
    if (score >= 4) return 'Moderate';
    return 'Needs Improvement';
  }

  private getDifficultyAssessment(score: number): string {
    // For implementation_difficulty, higher = more difficult
    if (score >= 8) return 'Very Difficult';
    if (score >= 6) return 'Moderately Difficult';
    if (score >= 4) return 'Moderate';
    return 'Relatively Easy';
  }

  private formatDimensionName(key: string): string {
    return key
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }
}
