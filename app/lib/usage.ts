import { execute, queryOne } from '~/lib/db/client';

export interface MonthlyUsage {
  user_id: string;
  usage_month: string;
  ai_tokens_used: number;
  projects_created: number;
  deployments_created: number;
  bonus_ai_tokens: number;
  reset_count: number;
}

export function getCurrentUsageMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export async function ensureMonthlyUsageRow(
  db: D1Database,
  userId: string,
  usageMonth = getCurrentUsageMonth(),
): Promise<void> {
  await execute(
    db,
    `INSERT OR IGNORE INTO user_usage_monthly
       (user_id, usage_month, ai_tokens_used, projects_created, deployments_created, bonus_ai_tokens, reset_count, created_at, updated_at)
     VALUES (?, ?, 0, 0, 0, 0, 0, datetime('now'), datetime('now'))`,
    userId,
    usageMonth,
  );
}

export async function getMonthlyUsage(
  db: D1Database,
  userId: string,
  usageMonth = getCurrentUsageMonth(),
): Promise<MonthlyUsage> {
  await ensureMonthlyUsageRow(db, userId, usageMonth);

  const row = await queryOne<MonthlyUsage>(
    db,
    `SELECT user_id, usage_month, ai_tokens_used, projects_created, deployments_created, bonus_ai_tokens, reset_count
     FROM user_usage_monthly
     WHERE user_id = ? AND usage_month = ?`,
    userId,
    usageMonth,
  );

  return (
    row ?? {
      user_id: userId,
      usage_month: usageMonth,
      ai_tokens_used: 0,
      projects_created: 0,
      deployments_created: 0,
      bonus_ai_tokens: 0,
      reset_count: 0,
    }
  );
}

export async function incrementMonthlyUsage(
  db: D1Database,
  userId: string,
  deltas: {
    aiTokensUsed?: number;
    projectsCreated?: number;
    deploymentsCreated?: number;
  },
  usageMonth = getCurrentUsageMonth(),
): Promise<void> {
  const aiTokensUsed = Math.max(0, Math.trunc(deltas.aiTokensUsed ?? 0));
  const projectsCreated = Math.max(0, Math.trunc(deltas.projectsCreated ?? 0));
  const deploymentsCreated = Math.max(0, Math.trunc(deltas.deploymentsCreated ?? 0));

  if (aiTokensUsed === 0 && projectsCreated === 0 && deploymentsCreated === 0) {
    return;
  }

  await execute(
    db,
    `INSERT INTO user_usage_monthly
       (user_id, usage_month, ai_tokens_used, projects_created, deployments_created, bonus_ai_tokens, reset_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, datetime('now'), datetime('now'))
     ON CONFLICT(user_id, usage_month)
     DO UPDATE SET
       ai_tokens_used = ai_tokens_used + excluded.ai_tokens_used,
       projects_created = projects_created + excluded.projects_created,
       deployments_created = deployments_created + excluded.deployments_created,
       updated_at = datetime('now')`,
    userId,
    usageMonth,
    aiTokensUsed,
    projectsCreated,
    deploymentsCreated,
  );
}

export async function resetMonthlyUsage(
  db: D1Database,
  userId: string,
  usageMonth = getCurrentUsageMonth(),
): Promise<void> {
  await execute(
    db,
    `INSERT INTO user_usage_monthly
       (user_id, usage_month, ai_tokens_used, projects_created, deployments_created, bonus_ai_tokens, reset_count, created_at, updated_at)
     VALUES (?, ?, 0, 0, 0, 0, 1, datetime('now'), datetime('now'))
     ON CONFLICT(user_id, usage_month)
     DO UPDATE SET
       ai_tokens_used = 0,
       projects_created = 0,
       deployments_created = 0,
       reset_count = reset_count + 1,
       updated_at = datetime('now')`,
    userId,
    usageMonth,
  );
}

export async function grantMonthlyBonusTokens(
  db: D1Database,
  userId: string,
  bonusTokens: number,
  usageMonth = getCurrentUsageMonth(),
): Promise<void> {
  const amount = Math.max(0, Math.trunc(bonusTokens));
  if (amount === 0) {
    return;
  }

  await execute(
    db,
    `INSERT INTO user_usage_monthly
       (user_id, usage_month, ai_tokens_used, projects_created, deployments_created, bonus_ai_tokens, reset_count, created_at, updated_at)
     VALUES (?, ?, 0, 0, 0, ?, 0, datetime('now'), datetime('now'))
     ON CONFLICT(user_id, usage_month)
     DO UPDATE SET
       bonus_ai_tokens = bonus_ai_tokens + excluded.bonus_ai_tokens,
       updated_at = datetime('now')`,
    userId,
    usageMonth,
    amount,
  );
}
