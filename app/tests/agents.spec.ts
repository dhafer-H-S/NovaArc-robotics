import { describe, expect, it } from 'vitest';
import {
  normalizeAgentModel,
  normalizeAgentName,
  normalizeAgentStatus,
  parseSkillSelections,
  parsePermissions,
  derivePermissions,
  toAgent,
  DEFAULT_AGENT_PERMISSIONS,
  type AgentRow,
} from '~/lib/agents/types';
import {
  AGENT_SKILLS,
  isValidSkillId,
  getSkillMeta,
  skillsRequireBrowser,
  toolGroupsForSkills,
  signInSitesForSkills,
} from '~/lib/agents/skills-catalog';
import { normalizeInterview } from '~/lib/agents/interview';
import { buildAgentTools } from '~/lib/agents/tools';

describe('agent name/status/model normalizers', () => {
  it('normalizes blank name to a default', () => {
    expect(normalizeAgentName('   ')).toBe('Untitled agent');
    expect(normalizeAgentName(null)).toBe('Untitled agent');
  });

  it('collapses whitespace and caps length', () => {
    expect(normalizeAgentName('  My   Cool  Agent ')).toBe('My Cool Agent');
    expect(normalizeAgentName('x'.repeat(200)).length).toBe(80);
  });

  it('defaults unknown status/model', () => {
    expect(normalizeAgentStatus('nonsense')).toBe('active');
    expect(normalizeAgentStatus('archived')).toBe('archived');
    expect(normalizeAgentModel('gpt-99')).toBe('default');
    expect(normalizeAgentModel('CLAUDE')).toBe('claude');
  });
});

describe('parseSkillSelections', () => {
  it('accepts bare ids and {id,config}, drops invalid + dupes', () => {
    const raw = JSON.stringify([
      'web_browsing',
      { id: 'linkedin', config: { tone: 'pro' } },
      'not_a_skill',
      'web_browsing', // dupe
      42,
    ]);
    const out = parseSkillSelections(raw);
    expect(out.map((s) => s.id)).toEqual(['web_browsing', 'linkedin']);
    expect(out[1].config).toEqual({ tone: 'pro' });
  });

  it('returns [] on malformed json', () => {
    expect(parseSkillSelections('{not json')).toEqual([]);
    expect(parseSkillSelections(null)).toEqual([]);
    expect(parseSkillSelections('"a string"')).toEqual([]);
  });
});

describe('permissions', () => {
  it('parses only known boolean flags', () => {
    expect(parsePermissions('{"browser":true,"web":true,"junk":1}')).toEqual({
      browser: true,
      projectFiles: false,
      web: true,
    });
    expect(parsePermissions('bad')).toEqual(DEFAULT_AGENT_PERMISSIONS);
  });

  it('derivePermissions forces browser when a browser skill is present', () => {
    const base = { ...DEFAULT_AGENT_PERMISSIONS };
    expect(derivePermissions(base, ['web_research']).browser).toBe(false);
    expect(derivePermissions(base, ['linkedin']).browser).toBe(true);
  });
});

describe('skills catalog integrity', () => {
  it('every skill has unique id, icon, and valid category', () => {
    const ids = new Set<string>();
    for (const s of AGENT_SKILLS) {
      expect(ids.has(s.id)).toBe(false);
      ids.add(s.id);
      expect(s.icon.startsWith('i-ph:')).toBe(true);
      expect(['browser', 'creative', 'research', 'dev']).toContain(s.category);
      // browser category skills must require the browser and unlock the browser tool group
      if (s.category === 'browser') {
        expect(s.requiresBrowser).toBe(true);
        expect(s.toolGroups).toContain('browser');
      }
    }
  });

  it('id guards + lookups', () => {
    expect(isValidSkillId('linkedin')).toBe(true);
    expect(isValidSkillId('nope')).toBe(false);
    expect(getSkillMeta('canva_design')?.label).toBe('Design in Canva');
    expect(getSkillMeta('nope')).toBeNull();
  });

  it('aggregates browser need, tool groups, and sign-in sites', () => {
    expect(skillsRequireBrowser(['content_writing', 'data_analysis'])).toBe(false);
    expect(skillsRequireBrowser(['content_writing', 'canva_design'])).toBe(true);
    expect(toolGroupsForSkills(['web_research', 'image_generation']).sort()).toEqual(['media', 'web']);
    expect(signInSitesForSkills(['linkedin', 'google_docs'])).toContain('linkedin.com');
    expect(signInSitesForSkills(['content_writing'])).toEqual([]);
  });
});

describe('toAgent row mapping', () => {
  const row: AgentRow = {
    id: 'agt_1',
    owner_user_id: 'usr_1',
    workspace_id: 'ws_1',
    name: 'Research Bot',
    avatar: 'i-ph:robot-bold',
    description: 'desc',
    purpose: 'research things',
    instructions: 'be helpful',
    skills_json: JSON.stringify(['web_research', 'linkedin']),
    model: 'claude',
    permissions_json: '{"web":true}',
    requires_browser: 1,
    status: 'active',
    visibility: 'private',
    created_at: '2026-01-01 00:00:00',
    updated_at: '2026-01-02 00:00:00',
  };

  it('decodes json columns and flags', () => {
    const a = toAgent(row);
    expect(a.skills.map((s) => s.id)).toEqual(['web_research', 'linkedin']);
    expect(a.model).toBe('claude');
    expect(a.permissions.web).toBe(true);
    expect(a.requiresBrowser).toBe(true);
    expect(a.visibility).toBe('private');
  });
});

describe('normalizeInterview safety net', () => {
  it('keeps only valid catalog skills, deduped and capped', () => {
    const out = normalizeInterview(
      {
        name: '  LinkedIn  Ghostwriter ',
        avatar: '💼',
        description: 'x'.repeat(400),
        skills: ['linkedin', 'content_writing', 'not_real', 'linkedin', 'web_research', 'data_analysis', 'image_generation', 'code_assistant'],
        instructions: 'You are helpful.',
      },
      'purpose',
    );
    expect(out.name).toBe('LinkedIn Ghostwriter');
    expect(out.avatar).toBe('💼');
    expect(out.description.length).toBe(280);
    expect(out.skills).not.toContain('not_real');
    expect(out.skills.length).toBeLessThanOrEqual(6);
    // dedupe: linkedin appears once
    expect(out.skills.filter((s) => s === 'linkedin')).toHaveLength(1);
  });

  it('falls back to a name derived from purpose + default avatar', () => {
    const out = normalizeInterview({}, 'keep my linkedin active and apply to jobs');
    expect(out.name).toBe('keep my linkedin active');
    expect(out.avatar).toBe('🤖');
    expect(out.skills).toEqual([]);
    expect(out.instructions).toBe('');
  });

  it('rejects non-emoji avatars', () => {
    expect(normalizeInterview({ avatar: 'robot' }, 'x').avatar).toBe('🤖');
    expect(normalizeInterview({ avatar: '🎨' }, 'x').avatar).toBe('🎨');
  });

  it('tolerates garbage input', () => {
    expect(normalizeInterview(null, 'do stuff').name).toBe('do stuff');
    expect(normalizeInterview('a string', 'do stuff').skills).toEqual([]);
  });
});

describe('buildAgentTools grouping', () => {
  it('grants web tools for the web group only', () => {
    const webTools = buildAgentTools(['web']);
    expect(webTools).toBeDefined();
    expect(Object.keys(webTools!).sort()).toEqual(['web_fetch', 'web_search']);
  });

  it('returns undefined when no supported groups are present', () => {
    expect(buildAgentTools([])).toBeUndefined();
    expect(buildAgentTools(['code'])).toBeUndefined();
    expect(buildAgentTools(['media'])).toBeUndefined();
  });

  it('each web tool exposes a description + execute', () => {
    const tools = buildAgentTools(['web'])!;
    expect(typeof tools.web_search.description).toBe('string');
    expect(typeof tools.web_search.execute).toBe('function');
    expect(typeof tools.web_fetch.execute).toBe('function');
  });
});


