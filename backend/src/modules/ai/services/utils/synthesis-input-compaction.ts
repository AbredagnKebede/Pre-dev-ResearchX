import { TokenEstimator } from '../../llm/utils/token-estimator.util';
import { formatEvidenceContractMarkdown } from '../../retrieval/evidence-grounding';
import type {
  SynthesisInputMetadata,
  TaskData,
} from '../types/integration-ai.types';

export interface SynthesisInputCompactionResult {
  tasks: TaskData[];
  metadata: SynthesisInputMetadata;
}

const HIGH_VALUE_LINE_PATTERN =
  /(^#{1,4}\s)|https?:\/\/|source|citation|evidence|claim|metric|\b\d+(?:\.\d+)?%|\$[\d,.]+|risk|recommend|assumption|limitation|finding|conclusion|insight|cost|revenue|market/i;
const DEFAULT_SYNTHESIS_TOKEN_BUDGET = 24000;
const SEVERE_TRUNCATION_RATIO = 0.65;
const MAX_COMPACTION_PASSES = 5;
const MIN_REPORT_CHARS_PER_TASK = 240;

export function fitTasksToSynthesisBudget(
  tasksData: TaskData[],
  maxInputTokens: number
): SynthesisInputCompactionResult {
  const tokenBudget = normalizeTokenBudget(maxInputTokens);
  const taskTokens = estimateTasksTokens(tasksData);
  const totalTokens = taskTokens.reduce((sum, item) => sum + item.tokens, 0);

  if (totalTokens <= tokenBudget) {
    return {
      tasks: tasksData,
      metadata: {
        input_truncated: false,
        input_token_estimate: totalTokens,
        compacted_token_estimate: totalTokens,
        token_budget: tokenBudget,
        truncation_ratio: 1,
        preserved_evidence: true,
        severe_truncation: false,
      },
    };
  }

  let targetRatio = tokenBudget / totalTokens;
  let tasks = compactTasks(taskTokens, targetRatio);
  let compactedTokenEstimate = estimateTotalTokens(tasks);

  for (
    let pass = 0;
    pass < MAX_COMPACTION_PASSES && compactedTokenEstimate > tokenBudget;
    pass += 1
  ) {
    targetRatio *= Math.max(0.2, tokenBudget / compactedTokenEstimate);
    tasks = compactTasks(taskTokens, targetRatio);
    compactedTokenEstimate = estimateTotalTokens(tasks);
  }

  const truncationRatio = Math.min(
    1,
    compactedTokenEstimate / Math.max(totalTokens, 1)
  );

  return {
    tasks,
    metadata: {
      input_truncated: true,
      input_token_estimate: totalTokens,
      compacted_token_estimate: compactedTokenEstimate,
      token_budget: tokenBudget,
      truncation_ratio: truncationRatio,
      preserved_evidence: compactedTokenEstimate <= tokenBudget,
      severe_truncation:
        compactedTokenEstimate > tokenBudget ||
        truncationRatio < SEVERE_TRUNCATION_RATIO,
    },
  };
}

function normalizeTokenBudget(maxInputTokens: number): number {
  if (Number.isFinite(maxInputTokens) && maxInputTokens > 0) {
    return Math.floor(maxInputTokens);
  }
  return DEFAULT_SYNTHESIS_TOKEN_BUDGET;
}

function estimateTasksTokens(tasksData: TaskData[]) {
  return tasksData.map(task => ({
    task,
    tokens: estimateTaskTokens(task),
  }));
}

function estimateTotalTokens(tasksData: TaskData[]): number {
  return tasksData.reduce((sum, task) => sum + estimateTaskTokens(task), 0);
}

function estimateTaskTokens(task: TaskData): number {
  return TokenEstimator.estimateTokensFromString(
    [
      task.markdownReport ?? '',
      formatEvidenceContractMarkdown(task.resultData, { headingLevel: 4 }),
    ]
      .filter(Boolean)
      .join('\n\n')
  );
}

function compactTasks(
  taskTokens: Array<{ task: TaskData; tokens: number }>,
  ratio: number
): TaskData[] {
  return taskTokens.map(({ task, tokens }) => {
    const report = task.markdownReport ?? '';
    const targetChars = Math.max(
      MIN_REPORT_CHARS_PER_TASK,
      Math.floor(tokens * ratio * 4)
    );
    if (report.length <= targetChars) return task;

    return {
      ...task,
      markdownReport: compactMarkdownReport(report, targetChars),
    };
  });
}

function compactMarkdownReport(report: string, targetChars: number): string {
  if (report.length <= targetChars) return report;

  const startChars = Math.floor(targetChars * 0.4);
  const highValueChars = Math.floor(targetChars * 0.4);
  const endChars = Math.floor(targetChars * 0.2);
  const highValue = collectHighValueLines(report, highValueChars);

  return [
    trimToNearestLine(report.slice(0, startChars)),
    '\n\n[... section compacted for synthesis; evidence notes are preserved separately ...]\n\n',
    highValue,
    highValue ? '\n\n[... section ending follows ...]\n\n' : '',
    trimToNearestLine(report.slice(Math.max(0, report.length - endChars))),
  ].join('');
}

function collectHighValueLines(report: string, maxChars: number): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  let usedChars = 0;

  for (const rawLine of report.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !HIGH_VALUE_LINE_PATTERN.test(line) || seen.has(line))
      continue;
    if (usedChars + line.length > maxChars) break;
    seen.add(line);
    lines.push(line);
    usedChars += line.length + 1;
  }

  return lines.join('\n');
}

function trimToNearestLine(value: string): string {
  const trimmed = value.trim();
  const lastNewline = trimmed.lastIndexOf('\n');
  if (lastNewline > 200) {
    return trimmed.slice(0, lastNewline).trim();
  }
  return trimmed;
}
