const DEFAULT_MAX_TASK_ATTEMPTS = 5;

export function getMaxTaskAttempts(
  env: NodeJS.ProcessEnv = process.env
): number {
  const parsed = Number.parseInt(
    env.MAX_TASK_ATTEMPTS ?? String(DEFAULT_MAX_TASK_ATTEMPTS),
    10
  );

  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_TASK_ATTEMPTS;
}
