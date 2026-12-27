/**
 * _app.agents.$agentId.edit.tsx — Edit an agent (/agents/:agentId/edit)
 *
 * A single-page editor for an existing agent's identity, skills, and
 * instructions. Saves via PATCH /api/agents/:agentId.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useNavigate, useLoaderData } from '@remix-run/react';
import { useMemo, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getAgent } from '~/lib/agents/service';
import { AGENT_SKILLS, skillsRequireBrowser, type AgentSkillId } from '~/lib/agents/skills-catalog';
import type { AgentModel } from '~/lib/agents/types';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const agentId = params.agentId;
  if (!agentId) throw redirect('/agents');

  const agent = await getAgent(env, agentId, user.id);
  if (!agent) throw redirect('/agents');

  return json({ agent });
}

const AVATAR_CHOICES = ['🤖', '🧠', '✍️', '🎨', '🔎', '📊', '💼', '🚀', '📈', '🧑‍💻'];

export default function EditAgent() {
  const { agent } = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  const [name, setName] = useState(agent.name);
  const [avatar, setAvatar] = useState(agent.avatar.startsWith('i-') ? '🤖' : agent.avatar);
  const [description, setDescription] = useState(agent.description);
  const [purpose, setPurpose] = useState(agent.purpose);
  const [selectedSkills, setSelectedSkills] = useState<AgentSkillId[]>(agent.skills.map((s) => s.id));
  const [instructions, setInstructions] = useState(agent.instructions);
  const [model, setModel] = useState<AgentModel>(agent.model);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsBrowser = useMemo(() => skillsRequireBrowser(selectedSkills), [selectedSkills]);

  const toggleSkill = (id: AgentSkillId) => {
    setSelectedSkills((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    const resolvedModel: AgentModel = needsBrowser ? 'claude' : model;

    const res = await fetch(`/api/agents/${agent.id}`, {
      method: 'PATCH',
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
      setSaving(false);
      setError('Could not save changes. Please try again.');
      return;
    }

    navigate(`/agents/${agent.id}`);
  };

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-10">
      <div className="max-w-2xl mx-auto">
        <button
          onClick={() => navigate(`/agents/${agent.id}`)}
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary mb-6"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
          Back to agent
        </button>

        <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary mb-6">Edit agent</h1>

        <div className="space-y-6">
          <Card>
            <Field label="Name">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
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
            <Field label="Short description">
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={280}
                className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent"
              />
            </Field>
          </Card>

          <Card>
            <Field label="Purpose">
              <textarea
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                rows={3}
                maxLength={2000}
                className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent resize-none"
              />
            </Field>
          </Card>

          <Card>
            <span className="block text-sm font-medium text-novaArc-elements-textPrimary mb-3">Skills</span>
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
                    <div className="flex items-center gap-2">
                      <div className={`${skill.icon} w-4 h-4 text-accent`} />
                      <span className="text-sm font-medium text-novaArc-elements-textPrimary">{skill.label}</span>
                      {skill.requiresBrowser && (
                        <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-3 text-novaArc-elements-textTertiary">
                          browser
                        </span>
                      )}
                      {active && <div className="i-ph:check-circle-fill w-4 h-4 text-accent ml-auto" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card>
            <Field label="Personality & instructions">
              <textarea
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={6}
                maxLength={20000}
                className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent resize-none"
              />
            </Field>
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
          </Card>

          {error && <p className="text-sm text-novaArc-elements-icon-error">{error}</p>}

          <div className="flex items-center justify-end gap-3">
            <button
              onClick={() => navigate(`/agents/${agent.id}`)}
              className="px-4 py-2 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !name.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50"
            >
              {saving ? <div className="i-svg-spinners:90-ring-with-bg w-4 h-4" /> : <div className="i-ph:check-bold w-4 h-4" />}
              Save changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6 space-y-5">
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-novaArc-elements-textPrimary mb-2">{label}</span>
      {children}
    </label>
  );
}
