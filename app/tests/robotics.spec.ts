import { describe, expect, it } from 'vitest';
import { parseRoboticsBlocks, parseFileActions, stripRoboticsTags } from '~/lib/robotics/parse-blocks';
import {
  normalizeOrigin,
  normalizePlatform,
  normalizePhase,
  isSimulatablePlatform,
  isAiComputePlatform,
  isConnectionMapPlatform,
  inferPlatformFromText,
  phaseProgress,
  resolvePhaseStatuses,
} from '~/lib/robotics/types';
import { getRoboticsSkill } from '~/lib/.server/llm/skills/robotics';

describe('robotics type normalizers', () => {
  it('normalizes origin', () => {
    expect(normalizeOrigin('improve')).toBe('improve');
    expect(normalizeOrigin('scratch')).toBe('scratch');
    expect(normalizeOrigin('garbage')).toBe('scratch');
    expect(normalizeOrigin(null)).toBe('scratch');
  });

  it('normalizes platform to a known value or unknown', () => {
    expect(normalizePlatform('esp32')).toBe('esp32');
    expect(normalizePlatform('microbit')).toBe('microbit');
    expect(normalizePlatform('nonsense')).toBe('unknown');
    expect(normalizePlatform(undefined)).toBe('unknown');
  });

  it('marks Raspberry Pi (Linux) as non-simulatable but boards as simulatable', () => {
    expect(isSimulatablePlatform('arduino')).toBe(true);
    expect(isSimulatablePlatform('esp32')).toBe(true);
    expect(isSimulatablePlatform('pico')).toBe(true);
    expect(isSimulatablePlatform('microbit')).toBe(true);
    expect(isSimulatablePlatform('raspberrypi')).toBe(false);
    expect(isSimulatablePlatform('unknown')).toBe(false);
  });

  it('normalizes phase', () => {
    expect(normalizePhase('wiring')).toBe('wiring');
    expect(normalizePhase('bogus')).toBe('intake');
  });

  it('computes phase progress', () => {
    expect(phaseProgress([])).toBe(0);
    expect(phaseProgress([{ status: 'done' }, { status: 'active' }, { status: 'pending' }, { status: 'pending' }])).toBe(
      0.25,
    );
  });

  it('resolves a phase stuck active behind a completed later phase (furthest-done-wins)', () => {
    const resolved = resolvePhaseStatuses([
      { phase: 'intake', status: 'done' },
      { phase: 'brainstorm', status: 'done' },
      { phase: 'visual', status: 'done' },
      { phase: 'components', status: 'active' }, // stuck
      { phase: 'wiring', status: 'done' },
      { phase: 'firmware', status: 'done' },
      { phase: 'package', status: 'pending' },
    ]);
    expect(resolved.find((p) => p.phase === 'components')?.status).toBe('done');
    // package is AFTER firmware (last done) → left as-is.
    expect(resolved.find((p) => p.phase === 'package')?.status).toBe('pending');
  });

  it('leaves phases unchanged when nothing is done yet', () => {
    const input = [
      { phase: 'intake' as const, status: 'active' as const },
      { phase: 'brainstorm' as const, status: 'pending' as const },
    ];
    expect(resolvePhaseStatuses(input)).toEqual(input);
  });

  it('infers platform from board text', () => {
    expect(inferPlatformFromText('ESP32 DevKit v1')).toBe('esp32');
    expect(inferPlatformFromText('Arduino Nano (CH340 clone)')).toBe('arduino');
    expect(inferPlatformFromText('Raspberry Pi Pico')).toBe('pico');
    expect(inferPlatformFromText('NodeMCU ESP8266')).toBe('esp8266');
    expect(inferPlatformFromText('BBC micro:bit v2')).toBe('microbit');
    expect(inferPlatformFromText('Raspberry Pi 4 Model B')).toBe('raspberrypi');
    expect(inferPlatformFromText('some random widget')).toBe('unknown');
    expect(inferPlatformFromText(null)).toBe('unknown');
  });

  it('recognizes NVIDIA Jetson / AI compute platforms', () => {
    expect(normalizePlatform('jetson')).toBe('jetson');
    // Jetson keywords win over the "nano" that would otherwise look like an Arduino Nano.
    expect(inferPlatformFromText('NVIDIA Jetson Orin Nano 8GB')).toBe('jetson');
    expect(inferPlatformFromText('Jetson Orin NX 16GB')).toBe('jetson');
    expect(inferPlatformFromText('Jetson AGX Xavier')).toBe('jetson');
    expect(inferPlatformFromText('autonomous drone with an NVIDIA board running TensorRT')).toBe('jetson');
    // Plain Arduino Nano must still be arduino, not jetson.
    expect(inferPlatformFromText('Arduino Nano')).toBe('arduino');
  });

  it('treats Jetson/Pi as non-simulatable AI compute / connection-map platforms', () => {
    expect(isSimulatablePlatform('jetson')).toBe(false);
    expect(isAiComputePlatform('jetson')).toBe(true);
    expect(isAiComputePlatform('raspberrypi')).toBe(true);
    expect(isAiComputePlatform('arduino')).toBe(false);
    expect(isConnectionMapPlatform('jetson')).toBe(true);
    expect(isConnectionMapPlatform('esp32')).toBe(false);
  });
});

describe('parseFileActions', () => {
  it('extracts file writes and strips a wrapping code fence', () => {
    const text = `intro <novaArcAction type="file" filePath="src/main.ino">\n\`\`\`cpp\nvoid setup(){}\n\`\`\`\n</novaArcAction> done`;
    const files = parseFileActions(text);
    expect(files).toHaveLength(1);
    expect(files[0].filePath).toBe('src/main.ino');
    expect(files[0].content).toBe('void setup(){}');
  });

  it('ignores non-file actions and actions without a path', () => {
    const text = `<novaArcAction type="shell">npm i</novaArcAction><novaArcAction type="file">no path</novaArcAction>`;
    expect(parseFileActions(text)).toEqual([]);
  });

  it('returns empty for plain text', () => {
    expect(parseFileActions('just talking')).toEqual([]);
  });
});

describe('parseRoboticsBlocks', () => {
  it('extracts phase signals', () => {
    const text = `ok <roboticsPhase name="brainstorm" status="done"></roboticsPhase> now <roboticsPhase name="components" status="active"></roboticsPhase>`;
    const out = parseRoboticsBlocks(text);
    expect(out.phases).toEqual([
      { phase: 'brainstorm', status: 'done' },
      { phase: 'components', status: 'active' },
    ]);
  });

  it('ignores unknown phase/status', () => {
    const text = `<roboticsPhase name="nope" status="active"></roboticsPhase>`;
    expect(parseRoboticsBlocks(text).phases).toEqual([]);
  });

  it('parses the last spec block', () => {
    const text = `<roboticsSpec>{"idea":"old"}</roboticsSpec> <roboticsSpec>{"idea":"new","platform":"esp32"}</roboticsSpec>`;
    expect(parseRoboticsBlocks(text).spec).toEqual({ idea: 'new', platform: 'esp32' });
  });

  it('parses and normalizes components', () => {
    const text = `<roboticsComponents>[{"name":"ESP32","category":"board","quantity":1,"spec":"WiFi","purpose":"brain","estPriceUsd":6,"buyUrl":"https://x"},{"name":"","quantity":2}]</roboticsComponents>`;
    const out = parseRoboticsBlocks(text);
    expect(out.components).toHaveLength(1);
    expect(out.components?.[0]).toMatchObject({ name: 'ESP32', category: 'board', quantity: 1, estPriceUsd: 6 });
  });

  it('parses wiring into diagramJson + notes', () => {
    const text = `<roboticsWiring>{"diagram":{"version":1,"parts":[{"type":"led","id":"l1"}],"connections":[["a","b","red",[]]]},"notes":"connect"}</roboticsWiring>`;
    const out = parseRoboticsBlocks(text);
    expect(out.wiring?.notes).toBe('connect');
    expect(JSON.parse(out.wiring!.diagramJson)).toMatchObject({ version: 1 });
  });

  it('tolerates malformed JSON', () => {
    const text = `<roboticsComponents>[not json</roboticsComponents><roboticsSpec>{bad}</roboticsSpec>`;
    const out = parseRoboticsBlocks(text);
    expect(out.components).toBeNull();
    expect(out.spec).toBeNull();
  });

  it('returns empty result for plain text', () => {
    const out = parseRoboticsBlocks('just a normal reply');
    expect(out).toEqual({ phases: [], spec: null, components: null, wiring: null, cad: null, cadCode: null });
  });
});

describe('stripRoboticsTags', () => {
  it('removes structured blocks and keeps prose', () => {
    const text =
      'Here is the plan.\n<roboticsPhase name="components" status="active"></roboticsPhase>\n<roboticsComponents>[{"name":"ESP32"}]</roboticsComponents>\nDone.';
    const out = stripRoboticsTags(text);
    expect(out).toContain('Here is the plan.');
    expect(out).toContain('Done.');
    expect(out).not.toContain('roboticsComponents');
    expect(out).not.toContain('roboticsPhase');
  });

  it('replaces a firmware file action with a Firmware panel reference', () => {
    const text = 'Code:\n<novaArcAction type="file" filePath="src/main.ino">void setup(){}</novaArcAction>';
    const out = stripRoboticsTags(text);
    expect(out).toContain('`main.ino`');
    expect(out).toContain('Firmware');
    expect(out).not.toContain('void setup');
  });
});

describe('getRoboticsSkill mode branching', () => {
  const base = {
    origin: 'scratch' as const,
    platform: 'arduino' as const,
    currentPhase: 'brainstorm',
    idea: 'a plant waterer',
    hasReferencePhoto: false,
  };

  it('ask mode forbids structured blocks and files', () => {
    const s = getRoboticsSkill({ ...base, chatMode: 'ask' });
    expect(s).toContain('MODE = ASK');
    expect(s).toMatch(/do NOT write any files/i);
  });

  it('plan mode holds off on components/firmware until approval', () => {
    const s = getRoboticsSkill({ ...base, chatMode: 'plan' });
    expect(s).toContain('MODE = PLAN');
    expect(s).toMatch(/HOLD OFF/i);
  });

  it('agent mode builds now', () => {
    const s = getRoboticsSkill({ ...base, chatMode: 'agent' });
    expect(s).toContain('MODE = AGENT');
  });

  it('activates the intelligent autonomous systems protocol for a Jetson platform', () => {
    const s = getRoboticsSkill({ ...base, platform: 'jetson', chatMode: 'agent' });
    expect(s).toContain('INTELLIGENT AUTONOMOUS SYSTEMS PROTOCOL (AI compute brains');
    expect(s).toMatch(/companion-computer pattern/i);
    expect(s).toMatch(/CONNECTION MAP/);
    expect(s).toMatch(/ROS2/);
  });

  it('activates the intelligent protocol from an autonomous idea even when the board is unknown', () => {
    const s = getRoboticsSkill({
      ...base,
      platform: 'unknown',
      idea: 'an autonomous drone with obstacle avoidance and a Pixhawk flight controller',
      chatMode: 'agent',
    });
    expect(s).toContain('INTELLIGENT AUTONOMOUS SYSTEMS PROTOCOL (AI compute brains');
  });

  it('does NOT inject the intelligent protocol for a simple Arduino build', () => {
    const s = getRoboticsSkill({ ...base, platform: 'arduino', idea: 'a plant waterer', chatMode: 'agent' });
    expect(s).not.toContain('INTELLIGENT AUTONOMOUS SYSTEMS PROTOCOL (AI compute brains');
    expect(s).not.toMatch(/companion-computer pattern/i);
  });
});
