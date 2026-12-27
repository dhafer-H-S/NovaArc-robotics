/**
 * Curated agent SKILL catalog.
 *
 * A skill is a named capability the user grants an agent in the creation wizard.
 * This file holds only the client-safe METADATA (label, icon, category, which
 * tool groups it unlocks, whether it needs the live browser). The actual
 * system-prompt text each skill contributes is assembled server-side in
 * `app/lib/.server/llm/skills/agent-skills.ts`, keyed by the same ids.
 *
 * Framework- and server-free so the wizard/selector can import it directly.
 */

export type AgentSkillId =
  | 'web_browsing'
  | 'linkedin'
  | 'canva_design'
  | 'google_docs'
  | 'web_research'
  | 'content_writing'
  | 'data_analysis'
  | 'image_generation'
  | 'code_assistant';

export type AgentSkillCategory = 'browser' | 'creative' | 'research' | 'dev';

/**
 * Tool groups a skill unlocks in the agentic runtime. `browser` requires the
 * live-browser workspace; the rest are server-side (non-browser) tools.
 */
export type AgentToolGroup = 'browser' | 'web' | 'media' | 'code';

export interface AgentSkillMeta {
  id: AgentSkillId;
  label: string;
  /** Phosphor icon class (UnoCSS `i-ph:*`). */
  icon: string;
  /** One-line description shown in the wizard. */
  description: string;
  category: AgentSkillCategory;
  /** Tool groups this skill enables. */
  toolGroups: AgentToolGroup[];
  /** True when the skill drives the live in-app browser (computer-use). */
  requiresBrowser: boolean;
  /**
   * Sites the skill signs into. Sign-in is always human-in-the-loop — the agent
   * pauses and asks the user to sign in live; credentials are never stored.
   */
  signInSites?: string[];
}

export const AGENT_SKILLS: AgentSkillMeta[] = [
  {
    id: 'web_browsing',
    label: 'Web Browsing',
    icon: 'i-ph:globe-bold',
    description: 'Navigate the web, read pages, click, type, and fill forms in a live browser.',
    category: 'browser',
    toolGroups: ['browser'],
    requiresBrowser: true,
  },
  {
    id: 'linkedin',
    label: 'LinkedIn Actions',
    icon: 'i-ph:linkedin-logo-bold',
    description: 'Sign in yourself, then have the agent draft posts, engage, or help apply for jobs.',
    category: 'browser',
    toolGroups: ['browser'],
    requiresBrowser: true,
    signInSites: ['linkedin.com'],
  },
  {
    id: 'canva_design',
    label: 'Design in Canva',
    icon: 'i-ph:paint-brush-broad-bold',
    description: 'Open Canva (you sign in), then create and edit designs to your brief.',
    category: 'browser',
    toolGroups: ['browser'],
    requiresBrowser: true,
    signInSites: ['canva.com'],
  },
  {
    id: 'google_docs',
    label: 'Google Docs',
    icon: 'i-ph:file-doc-bold',
    description: 'Open Google Docs (you sign in), then write and format documents.',
    category: 'browser',
    toolGroups: ['browser'],
    requiresBrowser: true,
    signInSites: ['docs.google.com', 'accounts.google.com'],
  },
  {
    id: 'web_research',
    label: 'Web Research',
    icon: 'i-ph:magnifying-glass-bold',
    description: 'Search the web, read sources, and synthesize findings with citations.',
    category: 'research',
    toolGroups: ['web'],
    requiresBrowser: false,
  },
  {
    id: 'content_writing',
    label: 'Content Writing',
    icon: 'i-ph:pen-nib-bold',
    description: 'Write posts, articles, emails, and marketing copy in your voice.',
    category: 'creative',
    toolGroups: [],
    requiresBrowser: false,
  },
  {
    id: 'data_analysis',
    label: 'Data Analysis',
    icon: 'i-ph:chart-line-bold',
    description: 'Analyze data you provide and produce insights, summaries, and tables.',
    category: 'research',
    toolGroups: [],
    requiresBrowser: false,
  },
  {
    id: 'image_generation',
    label: 'Image Generation',
    icon: 'i-ph:image-bold',
    description: 'Generate images and visuals from a description.',
    category: 'creative',
    toolGroups: ['media'],
    requiresBrowser: false,
  },
  {
    id: 'code_assistant',
    label: 'Code Assistant',
    icon: 'i-ph:code-bold',
    description: 'Explain, review, and help write code for your projects.',
    category: 'dev',
    toolGroups: ['code'],
    requiresBrowser: false,
  },
];

const SKILL_BY_ID = new Map<string, AgentSkillMeta>(AGENT_SKILLS.map((s) => [s.id, s]));

export function isValidSkillId(id: string): id is AgentSkillId {
  return SKILL_BY_ID.has(id);
}

export function getSkillMeta(id: string): AgentSkillMeta | null {
  return SKILL_BY_ID.get(id) ?? null;
}

/** True if ANY of the given skills needs the live browser workspace. */
export function skillsRequireBrowser(ids: AgentSkillId[]): boolean {
  return ids.some((id) => SKILL_BY_ID.get(id)?.requiresBrowser === true);
}

/** Union of tool groups unlocked by the given skills. */
export function toolGroupsForSkills(ids: AgentSkillId[]): AgentToolGroup[] {
  const groups = new Set<AgentToolGroup>();

  for (const id of ids) {
    for (const g of SKILL_BY_ID.get(id)?.toolGroups ?? []) {
      groups.add(g);
    }
  }

  return [...groups];
}

/** All sign-in sites referenced by the given skills (deduped). */
export function signInSitesForSkills(ids: AgentSkillId[]): string[] {
  const sites = new Set<string>();

  for (const id of ids) {
    for (const site of SKILL_BY_ID.get(id)?.signInSites ?? []) {
      sites.add(site);
    }
  }

  return [...sites];
}
