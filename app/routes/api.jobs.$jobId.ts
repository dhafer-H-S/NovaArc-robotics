import { json, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { getBuildJobById } from '~/lib/build-jobs';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const jobId = params.jobId;

  if (!jobId) {
    return json({ error: 'missing job id' }, { status: 400 });
  }

  let user;
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const job = await getBuildJobById(env.DB, jobId);
  if (!job) {
    return json({ error: 'job not found' }, { status: 404 });
  }

  if (job.user_id !== user.id) {
    return json({ error: 'not found' }, { status: 404 });
  }

  return json({
    id: job.id,
    projectId: job.project_id,
    status: job.status,
    attemptCount: job.attempt_count,
    maxAttempts: job.max_attempts,
    error: job.error_message,
    createdAt: job.created_at,
    startedAt: job.started_at,
    completedAt: job.completed_at,
  });
}
