/**
 * _app.robotics.new.tsx — Start a robotics build session (/robotics/new)
 *
 * Conversation-first, like Claude Code: there's no up-front "new vs continue" or
 * target-board form. The user optionally types what they want (or just starts),
 * we create a draft session, and the assistant drives the rest of the build by
 * asking clarifying questions inside the session.
 *
 * GET  — a minimal starter screen (optional prompt + suggestions).
 * POST — creates a draft robotics session and redirects into the workspace.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useNavigation } from '@remix-run/react';
import { useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { createRoboticsProject } from '~/lib/robotics/service';
import { inferPlatformFromText } from '~/lib/robotics/types';

const SUGGESTIONS = [
  'A plant monitor that waters my plants when the soil is dry and texts me a photo.',
  'A small autonomous rover that avoids obstacles with an ultrasonic sensor.',
  'A desk clock with an OLED display that also shows the weather.',
  'An ESP32 quadcopter flight controller with an IMU and GPS.',
  'A smart door lock I can open from my phone.',
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  try {
    await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }
  return null;
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const formData = await request.formData();
  const idea = String(formData.get('idea') ?? '').trim();
  const title = deriveTitle(idea);
  // Platform is figured out in-conversation; infer an initial guess from the idea.
  const platform = idea ? inferPlatformFromText(idea) : 'unknown';

  try {
    const { roboticsId } = await createRoboticsProject({
      env,
      userId: user.id,
      planTier: user.planTier,
      title,
      origin: 'scratch',
      platform,
      idea,
    });
    throw redirect(`/robotics/${roboticsId}`);
  } catch (err) {
    if (err instanceof Response) {
      if (err.status >= 300 && err.status < 400) throw err;
      const text = await err.text().catch(() => 'Could not start this session.');
      return json({ error: text || 'Could not start this session.' }, { status: err.status });
    }
    return json({ error: err instanceof Error ? err.message : 'Could not start this session.' }, { status: 400 });
  }
}

function deriveTitle(idea: string): string {
  if (!idea) return 'New build session';
  const stop = new Set(['a', 'an', 'the', 'that', 'and', 'to', 'for', 'of', 'with', 'my', 'me']);
  const words = idea.split(/\s+/).filter(Boolean).slice(0, 6);
  while (words.length > 3 && stop.has(words[words.length - 1].toLowerCase())) {
    words.pop();
  }
  const t = words.join(' ');
  return t.length > 0 ? t.charAt(0).toUpperCase() + t.slice(1) : 'New build session';
}

export default function NewRoboticsSession() {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';
  const [idea, setIdea] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-16 flex flex-col">
      <div className="w-full max-w-2xl mx-auto flex-1 flex flex-col justify-center">
        <Link
          to="/robotics"
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary mb-8"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
          Back to sessions
        </Link>

        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-accent/15 flex items-center justify-center">
            <div className="i-ph:cpu-bold w-6 h-6 text-accent" />
          </div>
          <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary">Start a build session</h1>
        </div>
        <p className="text-sm text-novaArc-elements-textSecondary mb-8 max-w-xl">
          Just describe what you want to build — or start blank. NovaArc will ask a few questions, then take it
          all the way: components, wiring, a real 3D model, and downloadable code. You don't need to know the
          hardware yet.
        </p>

        <Form method="post" ref={formRef} className="space-y-4">
          <div className="rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-2 focus-within:border-accent transition-colors">
            <textarea
              name="idea"
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  formRef.current?.requestSubmit();
                }
              }}
              rows={3}
              autoFocus
              placeholder="e.g. A device that waters my plants automatically when the soil gets dry…"
              className="w-full resize-none bg-transparent px-3 py-2.5 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textTertiary focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-1">
              <span className="text-[11px] text-novaArc-elements-textTertiary">⌘/Ctrl + Enter to start</span>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-60 transition-colors"
              >
                {isSubmitting ? 'Starting…' : idea.trim() ? 'Start session' : 'Start blank session'}
                <div className="i-ph:arrow-right-bold w-4 h-4" />
              </button>
            </div>
          </div>

          {actionData?.error && <p className="text-sm text-red-400">{actionData.error}</p>}
        </Form>

        <div className="mt-8">
          <p className="text-xs font-medium text-novaArc-elements-textTertiary mb-3 uppercase tracking-wide">
            Need inspiration?
          </p>
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setIdea(s)}
                className="text-left text-xs px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:border-accent/50 hover:text-novaArc-elements-textPrimary transition-colors max-w-xs"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
