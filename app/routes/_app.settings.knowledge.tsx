/**
 * _app.settings.knowledge.tsx — Global instructions editor (route: /settings/knowledge)
 *
 * Spec: 12-settings-knowledge.md
 * Stores: user_settings.general_json -> instructionText field (versioned via API).
 * UI: textarea editor, char count, save button, last-saved timestamp.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation, useRevalidator } from '@remix-run/react';
import { useState, useEffect } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { classNames } from '~/utils/classNames';

const MAX_CHARS = 4_000;

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  // Fetch from API (supports versioning)
  let instructionText = '';
  let version = 0;
  let updatedAt: string | null = null;

  try {
    const cookieHeader = request.headers.get('Cookie') ?? '';
    const url = new URL(request.url);
    const base = `${url.protocol}//${url.host}`;
    const res = await fetch(`${base}/api/me/knowledge`, { headers: { Cookie: cookieHeader } });

    if (res.ok) {
      const data = (await res.json()) as { instructionText?: string; version?: number; updatedAt?: string };
      instructionText = data.instructionText ?? '';
      version = data.version ?? 0;
      updatedAt = data.updatedAt ?? null;
    }
  } catch {
    // Use empty defaults
  }

  return json({ instructionText, version, updatedAt });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const fd = await request.formData();
  const instructionText = (fd.get('instructionText') as string | null) ?? '';
  const baseVersion = Number(fd.get('version') ?? 0);

  if (instructionText.length > MAX_CHARS) {
    return json({ ok: false, error: `Instructions must be ${MAX_CHARS.toLocaleString()} characters or fewer.` }, { status: 422 });
  }

  const cookieHeader = request.headers.get('Cookie') ?? '';
  const url = new URL(request.url);
  const base = `${url.protocol}//${url.host}`;

  const res = await fetch(`${base}/api/me/knowledge`, {
    method: 'PUT',
    headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ instructionText, baseVersion }),
  });

  if (res.status === 409) {
    return json({ ok: false, error: 'Conflict: your instructions were updated elsewhere. Refresh and try again.' }, { status: 409 });
  }

  if (!res.ok) {
    return json({ ok: false, error: 'Failed to save instructions. Please try again.' }, { status: 500 });
  }

  const data = (await res.json()) as { version?: number; updatedAt?: string };

  return json({ ok: true, version: data.version ?? baseVersion + 1, updatedAt: data.updatedAt ?? new Date().toISOString() });
}

// ── Page ──────────────────────────────────────────────────────────────────────

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

export default function KnowledgePage() {
  const { instructionText: initialText, version: initialVersion, updatedAt } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<{
    ok: boolean; error?: string; version?: number; updatedAt?: string;
  }>();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const isSaving = navigation.state === 'submitting';

  const [text, setText] = useState(initialText);
  const [version, setVersion] = useState(initialVersion);

  // Version history state
  interface VersionEntry { id: string; version: number; content: string; created_at: string; }
  const [versions, setVersions] = useState<VersionEntry[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);

  const loadVersions = async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch('/api/me/knowledge/versions');
      if (res.ok) {
        const data = await res.json() as { versions: VersionEntry[] };
        setVersions(data.versions ?? []);
      }
    } finally {
      setHistoryLoading(false);
    }
  };

  const restoreVersion = async (versionId: string) => {
    setRestoring(versionId);
    try {
      const res = await fetch('/api/me/knowledge/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      if (res.ok) {
        revalidator.revalidate();
        setHistoryOpen(false);
      }
    } finally {
      setRestoring(null);
    }
  };

  // Update version after successful save
  useEffect(() => {
    if (actionData?.ok && actionData.version) setVersion(actionData.version);
  }, [actionData]);

  const isDirty = text !== initialText;
  const charCount = text.length;
  const overLimit = charCount > MAX_CHARS;
  const lastSaved = actionData?.updatedAt ?? updatedAt;

  return (
    <div className="max-w-2xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">Knowledge</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Global instructions applied across all projects.
        </p>
      </div>

      {/* Save feedback */}
      {actionData?.ok === false && actionData.error && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {actionData.error}
        </div>
      )}
      {actionData?.ok && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-400 text-sm">
          Instructions saved.
        </div>
      )}

      <Form method="post">
        <input type="hidden" name="version" value={version} />

        {/* Helper link */}
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs text-novaArc-elements-textSecondary">
            Write instructions the AI will follow in every project.{' '}
            <a
              href="/help/connectors"
              target="_blank"
              rel="noreferrer"
              className="text-accent hover:underline"
            >
              Browse examples ↗
            </a>
          </p>
          {lastSaved && (
            <p className="text-xs text-novaArc-elements-textSecondary" suppressHydrationWarning>
              Last saved {timeAgo(lastSaved)}
            </p>
          )}
        </div>

        {/* Editor */}
        <textarea
          name="instructionText"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={16}
          placeholder="I am a backend developer who prefers TypeScript and functional patterns. Always add error handling. Never use `any` types..."
          className={classNames(
            'w-full px-4 py-3 rounded-xl border bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary font-mono resize-y focus:outline-none transition-colors',
            overLimit
              ? 'border-red-500/50 focus:border-red-500'
              : 'border-novaArc-elements-borderColor focus:border-accent/60',
          )}
        />

        {/* Char count + save */}
        <div className="flex items-center justify-between mt-2">
          <p className={classNames('text-xs', overLimit ? 'text-red-400' : 'text-novaArc-elements-textSecondary')}>
            {charCount.toLocaleString()} / {MAX_CHARS.toLocaleString()} characters
          </p>

          <div className="flex items-center gap-3">
            {isDirty && !isSaving && (
              <span className="text-xs text-novaArc-elements-textSecondary">Unsaved changes</span>
            )}
            <button
              type="submit"
              disabled={!isDirty || isSaving || overLimit}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <>
                  <div className="i-ph:spinner-gap-bold w-4 h-4 animate-spin" />
                  Saving…
                </>
              ) : (
                'Save prompt'
              )}
            </button>
          </div>
        </div>
      </Form>

      {/* Version history */}
      <div className="mt-6 border-t border-novaArc-elements-borderColor pt-4">
        <button
          type="button"
          onClick={() => {
            if (!historyOpen) loadVersions();
            setHistoryOpen((v) => !v);
          }}
          className="flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
        >
          <div className={classNames('i-ph:clock-counter-clockwise', 'shrink-0')} />
          Version history
          <div className={classNames('i-ph:caret-down', historyOpen ? 'rotate-180' : '', 'transition-transform')} />
        </button>

        {historyOpen && (
          <div className="mt-3 space-y-2">
            {historyLoading && (
              <p className="text-xs text-novaArc-elements-textSecondary">Loading…</p>
            )}
            {!historyLoading && versions.length === 0 && (
              <p className="text-xs text-novaArc-elements-textSecondary">No previous versions found.</p>
            )}
            {!historyLoading && versions.map((v) => (
              <div
                key={v.id}
                className="flex items-start justify-between gap-3 px-3 py-2.5 rounded-lg bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-novaArc-elements-textPrimary" suppressHydrationWarning>
                    v{v.version} &middot; {timeAgo(v.created_at)}
                  </p>
                  <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 truncate max-w-xs">
                    {v.content}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => restoreVersion(v.id)}
                  disabled={restoring === v.id}
                  className="shrink-0 text-xs px-2.5 py-1 rounded-md bg-accent/10 text-accent hover:bg-accent/20 transition-colors disabled:opacity-40"
                >
                  {restoring === v.id ? 'Restoring…' : 'Restore'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
