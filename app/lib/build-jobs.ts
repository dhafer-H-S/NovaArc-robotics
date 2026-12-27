import { execute, newId, queryOne } from '~/lib/db/client';

export type BuildJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface BuildJobRow {
  id: string;
  project_id: string;
  user_id: string;
  prompt: string;
  status: BuildJobStatus;
  attempt_count: number;
  max_attempts: number;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export async function enqueueBuildJob(params: {
  db: D1Database;
  projectId: string;
  userId: string;
  prompt: string;
  buildMode: string;
}): Promise<BuildJobRow> {
  const id = newId('job');

  await execute(
    params.db,
    `INSERT INTO build_jobs (
      id, project_id, user_id, prompt, build_mode,
      status, attempt_count, max_attempts, created_at
    ) VALUES (?, ?, ?, ?, ?, 'queued', 0, 3, datetime('now'))`,
    id,
    params.projectId,
    params.userId,
    params.prompt,
    params.buildMode,
  );

  const row = await queryOne<BuildJobRow>(
    params.db,
    `SELECT id, project_id, user_id, prompt, status, attempt_count, max_attempts,
            error_message, created_at, started_at, completed_at
     FROM build_jobs WHERE id = ? LIMIT 1`,
    id,
  );

  if (!row) {
    throw new Error('Failed to create build job row');
  }

  return row;
}

export async function markBuildJobProcessing(db: D1Database, jobId: string): Promise<void> {
  await execute(
    db,
    `UPDATE build_jobs
     SET status = 'processing',
         started_at = COALESCE(started_at, datetime('now')),
         attempt_count = attempt_count + 1,
         updated_at = datetime('now')
     WHERE id = ?`,
    jobId,
  );
}

export async function markBuildJobCompleted(db: D1Database, jobId: string): Promise<void> {
  await execute(
    db,
    `UPDATE build_jobs
     SET status = 'completed',
         completed_at = datetime('now'),
         updated_at = datetime('now')
     WHERE id = ?`,
    jobId,
  );
}

export async function markBuildJobFailed(db: D1Database, jobId: string, errorMessage: string): Promise<void> {
  await execute(
    db,
    `UPDATE build_jobs
     SET status = 'failed',
         completed_at = datetime('now'),
         error_message = ?,
         updated_at = datetime('now')
     WHERE id = ?`,
    errorMessage.slice(0, 2000),
    jobId,
  );
}

export async function getBuildJobById(db: D1Database, jobId: string): Promise<BuildJobRow | null> {
  return queryOne<BuildJobRow>(
    db,
    `SELECT id, project_id, user_id, prompt, status, attempt_count, max_attempts,
            error_message, created_at, started_at, completed_at
     FROM build_jobs WHERE id = ? LIMIT 1`,
    jobId,
  );
}

export async function enqueueBuildJobIdempotent(params: {
  db: D1Database;
  projectId: string;
  userId: string;
  prompt: string;
  buildMode: string;
  clientMessageId: string;
  requestFingerprint: string;
}): Promise<{ job: BuildJobRow; duplicate: boolean }> {
  // First, check whether this clientMessageId was already seen for this user.
  const prior = await queryOne<{ id: string; request_fingerprint: string }>(
    params.db,
    `SELECT id, request_fingerprint
     FROM chat_idempotency
     WHERE user_id = ? AND client_message_id = ?
     LIMIT 1`,
    params.userId,
    params.clientMessageId,
  ).catch(() => null);

  if (prior?.id) {
    const existing = await getBuildJobById(params.db, prior.id);

    if (existing) {
      return { job: existing, duplicate: true };
    }
  }

  const job = await enqueueBuildJob({
    db: params.db,
    projectId: params.projectId,
    userId: params.userId,
    prompt: params.prompt,
    buildMode: params.buildMode,
  });

  // Best-effort idempotency record; if insert races due to duplicate, return the existing job.
  try {
    await execute(
      params.db,
      `INSERT INTO chat_idempotency (
        id, user_id, project_id, client_message_id, request_fingerprint, created_at
      ) VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      job.id,
      params.userId,
      params.projectId,
      params.clientMessageId,
      params.requestFingerprint,
    );

    return { job, duplicate: false };
  } catch {
    const fallback = await queryOne<{ id: string }>(
      params.db,
      `SELECT id FROM chat_idempotency WHERE user_id = ? AND client_message_id = ? LIMIT 1`,
      params.userId,
      params.clientMessageId,
    ).catch(() => null);

    if (fallback?.id) {
      const existing = await getBuildJobById(params.db, fallback.id);

      if (existing) {
        return { job: existing, duplicate: true };
      }
    }

    return { job, duplicate: false };
  }
}
