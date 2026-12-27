/**
 * _app.agents.new.tsx — Agent creation wizard (/agents/new)
 *
 * A multi-step, client-driven wizard: identity → purpose → skills →
 * instructions → review. Posts to /api/agents and opens the new agent.
 * The AI-assisted interview (suggested skills + instructions from the purpose)
 * is layered on in a later phase via /api/agents/interview.
 */
import { redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useNavigate } from '@remix-run/react';
import { useMemo, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { AGENT_SKILLS, skillsRequireBrowser, type AgentSkillId } from '~/lib/agents/skills-catalog';
import type { AgentModel } from '~/lib/agents/types';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  try {
    await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  return null;
}

const AVATAR_CHOICES = ['🤖', '🧠', '✍️', '🎨', '🔎', '📊', '💼', '🚀', '📈', '🧑‍💻'];

type Step = 'identity' | 'purpose' | 'skills' | 'instructions' | 'review';
const STEP_ORDER: Step[] = ['identity', 'purpose', 'skills', 'instructions', 'review'];
const STEP_LABELS: Record<Step, string> = {
  identity: 'Identity',
  purpose: 'Purpose',
  skills: 'Skills',
  instructions: 'Personality',
  review: 'Review',
};

export default function NewAgent() {
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>('identity');
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('🤖');
  const [description, setDescription] = useState('');
  const [purpose, setPurpose] = useState('');
  const [selectedSkills, setSelectedSkills] = useState<AgentSkillId[]>([]);
  const [instructions, setInstructions] = useState('');
  const [model, setModel] = useState<AgentModel>('default');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // AI interview: designs skills + instructions from the stated purpose.
  const [interviewing, setInterviewing] = useState(false);
  const [interviewApplied, setInterviewApplied] = useState(false);

  const stepIndex = STEP_ORDER.indexOf(step);
  const needsBrowser = useMemo(() => skillsRequireBrowser(selectedSkills), [selectedSkills]);

  const canNext =
    step === 'identity' ? name.trim().length > 0 : step === 'purpose' ? purpose.trim().length > 0 : true;

  const toggleSkill = (id: AgentSkillId) => {
    setSelectedSkills((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));
  };

  const runInterview = async () => {
    if (!purpose.trim() || interviewing) return;

    setInterviewing(true);
    setError(null);

    try {
      const res = await fetch('/api/agents/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose }),
      });

      if (!res.ok) throw new Error('interview failed');

      const { suggestion } = (await res.json()) as {
        suggestion: {
          name: string;
          avatar: string;
          description: string;
          skills: AgentSkillId[];
          instructions: string;
        };
      };

      // Pre-fill anything the user hasn't already set; always apply skills + instructions.
      if (!name.trim() && suggestion.name) setName(suggestion.name);
      if (!description.trim() && suggestion.description) setDescription(suggestion.description);
      if (suggestion.avatar) setAvatar(suggestion.avatar);
      if (suggestion.skills.length > 0) setSelectedSkills(suggestion.skills);
      if (suggestion.instructions) setInstructions(suggestion.instructions);

      setInterviewApplied(true);
      setStep('skills');
    } catch {
      setError('Could not design the agent automatically. You can pick skills yourself.');
    } finally {
      setInterviewing(false);
    }
  };

  const goNext = () => {
    const next = STEP_ORDER[Math.min(stepIndex + 1, STEP_ORDER.length - 1)];
    setStep(next);
  };

  const goBack = () => {
    const prev = STEP_ORDER[Math.max(stepIndex - 1, 0)];
    setStep(prev);
  };

  const handleCreate = async () => {
    setSubmitting(true);
    setError(null);

    // A browser agent must run on a vision + tool-capable model.
    const resolvedModel: AgentModel = needsBrowser ? 'claude' : model;

    const res = await fetch('/api/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        avatar,
        description,
        purpose,
        instructions,
        skills: selectedSkills,
        model: resolvedModel,
        permissions: { browser: needsBrowser, web: selectedSkills.includes('web_research') },
      }),
    });

    if (!res.ok) {
      setSubmitting(false);
      setError('Could not create the agent. Please try again.');
      return;
    }

    const data = (await res.json()) as { agent: { id: string } };
    navigate(`/agents/${data.agent.id}`);
  };

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-10">
      <div className="max-w-2xl mx-auto">
        <button
          onClick={() => navigate('/agents')}
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary mb-6"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
          Agents
        </button>

        <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary mb-1">Create an agent</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mb-6">
          Give your agent an identity, a purpose, and the skills it needs.
        </p>

        {/* Step indicator */}
        <div className="flex items-center gap-2 mb-8">
          {STEP_ORDER.map((s, i) => (
            <div key={s} className="flex items-center gap-2 flex-1">
              <div
                className={`flex items-center justify-center w-6 h-6 rounded-full text-xs font-medium ${
                  i < stepIndex
                    ? 'bg-accent text-white'
                    : i === stepIndex
                      ? 'bg-accent/20 text-accent border border-accent'
                      : 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textTertiary'
                }`}
              >
                {i < stepIndex ? <div className="i-ph:check-bold w-3 h-3" /> : i + 1}
              </div>
              <span
                className={`text-xs hidden sm:block ${
                  i === stepIndex ? 'text-novaArc-elements-textPrimary' : 'text-novaArc-elements-textTertiary'
                }`}
              >
                {STEP_LABELS[s]}
              </span>
              {i < STEP_ORDER.length - 1 && <div className="flex-1 h-px bg-novaArc-elements-borderColor" />}
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6">
          {step === 'identity' && (
            <div className="space-y-5">
              <Field label="Name">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. LinkedIn Assistant"
                  maxLength={80}
                  className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent"
                />
              </Field>
              <Field label="Avatar">
                <div className="flex flex-wrap gap-2">
                  {AVATAR_CHOICES.map((emoji) => (
                    <button
                      key={emoji}
                      onClick={() => setAvatar(emoji)}
                      className={`w-10 h-10 rounded-lg text-lg flex items-center justify-center transition-colors ${
                        avatar === emoji
                          ? 'bg-accent/20 border border-accent'
                          : 'bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor hover:border-accent/50'
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Short description" hint="Shown in the agents list.">
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Drafts and publishes LinkedIn posts"
                  maxLength={280}
                  className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent"
                />
              </Field>
            </div>
          )}

          {step === 'purpose' && (
            <div className="space-y-4">
              <Field label="What is this agent for?" hint="Describe what it should help you accomplish.">
                <textarea
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  rows={6}
                  placeholder="e.g. Keep my LinkedIn active — draft posts in my voice about my projects, and help me apply to relevant jobs. I'll sign in myself."
                  maxLength={2000}
                  className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent resize-none"
                />
              </Field>
              <div className="flex items-center gap-3">
                <button
                  onClick={runInterview}
                  disabled={!purpose.trim() || interviewing}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent/10 border border-accent/40 text-accent text-sm font-medium hover:bg-accent/15 disabled:opacity-50"
                >
                  {interviewing ? (
                    <div className="i-svg-spinners:90-ring-with-bg w-4 h-4" />
                  ) : (
                    <div className="i-ph:sparkle-bold w-4 h-4" />
                  )}
                  {interviewing ? 'Designing…' : 'Design with AI'}
                </button>
                <span className="text-xs text-novaArc-elements-textTertiary">
                  Let NovaArc pick skills and draft instructions for you.
                </span>
              </div>
              {error && <p className="text-sm text-novaArc-elements-icon-error">{error}</p>}
            </div>
          )}

          {step === 'skills' && (
            <div>
              <p className="text-sm text-novaArc-elements-textSecondary mb-4">
                Pick the skills this agent should have. Browser skills let it act for you in a live in-app browser —
                you sign in yourself; credentials are never stored.
              </p>
              {interviewApplied && (
                <div className="mb-4 flex items-start gap-2 p-3 rounded-lg bg-accent/10 border border-accent/30">
                  <div className="i-ph:sparkle-bold w-4 h-4 text-accent mt-0.5 flex-shrink-0" />
                  <p className="text-xs text-novaArc-elements-textSecondary">
                    NovaArc pre-selected skills and drafted instructions from your purpose. Adjust anything below.
                  </p>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {AGENT_SKILLS.map((skill) => {
                  const active = selectedSkills.includes(skill.id);

                  return (
                    <button
                      key={skill.id}
                      onClick={() => toggleSkill(skill.id)}
                      className={`text-left p-3 rounded-lg border transition-colors ${
                        active
                          ? 'bg-accent/10 border-accent'
                          : 'bg-novaArc-elements-background-depth-1 border-novaArc-elements-borderColor hover:border-accent/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <div className={`${skill.icon} w-4 h-4 text-accent`} />
                        <span className="text-sm font-medium text-novaArc-elements-textPrimary">{skill.label}</span>
                        {skill.requiresBrowser && (
                          <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-3 text-novaArc-elements-textTertiary">
                            browser
                          </span>
                        )}
                        {active && <div className="i-ph:check-circle-fill w-4 h-4 text-accent ml-auto" />}
                      </div>
                      <p className="text-xs text-novaArc-elements-textSecondary">{skill.description}</p>
                    </button>
                  );
                })}
              </div>
              {needsBrowser && (
                <div className="mt-4 flex items-start gap-2 p-3 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor">
                  <div className="i-ph:info-bold w-4 h-4 text-accent mt-0.5 flex-shrink-0" />
                  <p className="text-xs text-novaArc-elements-textSecondary">
                    This agent will run in a live browser. You sign in to any site yourself during the session —
                    NovaArc never stores your credentials. Automating some sites may violate their terms of service.
                  </p>
                </div>
              )}
            </div>
          )}

          {step === 'instructions' && (
            <Field
              label="Personality & instructions"
              hint="How should it behave, what's its tone, any rules? Leave blank for sensible defaults."
            >
              <textarea
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={7}
                placeholder="e.g. You are a concise, professional LinkedIn ghostwriter. Match my voice: direct, no buzzwords. Always ask before publishing."
                maxLength={20000}
                className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent resize-none"
              />
            </Field>
          )}

          {step === 'review' && (
            <div className="space-y-4">
              <ReviewRow label="Name" value={`${avatar}  ${name}`} />
              {description && <ReviewRow label="Description" value={description} />}
              <ReviewRow label="Purpose" value={purpose || '—'} />
              <ReviewRow
                label="Skills"
                value={
                  selectedSkills.length
                    ? selectedSkills.map((id) => AGENT_SKILLS.find((s) => s.id === id)?.label).join(', ')
                    : 'None'
                }
              />
              <ReviewRow label="Runs in browser" value={needsBrowser ? 'Yes' : 'No'} />
              {!needsBrowser && (
                <Field label="Model">
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value as AgentModel)}
                    className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent"
                  >
                    <option value="default">Default (platform brain)</option>
                    <option value="claude">Claude (stronger reasoning)</option>
                  </select>
                </Field>
              )}
              {error && <p className="text-sm text-novaArc-elements-icon-error">{error}</p>}
            </div>
          )}
        </div>

        {/* Nav buttons */}
        <div className="flex items-center justify-between mt-6">
          <button
            onClick={goBack}
            disabled={stepIndex === 0}
            className="px-4 py-2 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary disabled:opacity-40"
          >
            Back
          </button>
          {step === 'review' ? (
            <button
              onClick={handleCreate}
              disabled={submitting || !name.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50"
            >
              {submitting ? <div className="i-svg-spinners:90-ring-with-bg w-4 h-4" /> : <div className="i-ph:check-bold w-4 h-4" />}
              Create agent
            </button>
          ) : (
            <button
              onClick={goNext}
              disabled={!canNext}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50"
            >
              Next
              <div className="i-ph:arrow-right-bold w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1">{label}</span>
      {hint && <span className="block text-xs text-novaArc-elements-textTertiary mb-2">{hint}</span>}
      {children}
    </label>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="text-xs font-medium uppercase tracking-wide text-novaArc-elements-textTertiary w-28 flex-shrink-0 pt-0.5">
        {label}
      </span>
      <span className="text-sm text-novaArc-elements-textPrimary whitespace-pre-wrap">{value}</span>
    </div>
  );
}
