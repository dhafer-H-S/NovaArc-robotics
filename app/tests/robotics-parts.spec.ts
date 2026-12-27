import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PARTS,
  getBuiltinPart,
  normalizePartType,
  colorForCategory,
  CATEGORY_COLORS,
} from '~/lib/robotics/parts';

describe('normalizePartType', () => {
  it('keeps real wokwi ids unchanged', () => {
    expect(normalizePartType('wokwi-led')).toBe('wokwi-led');
    expect(normalizePartType('wokwi-arduino-uno')).toBe('wokwi-arduino-uno');
  });

  it('canonicalizes free-form names to a mod- kebab id', () => {
    expect(normalizePartType('NVIDIA Jetson Orin NX')).toBe('mod-nvidia-jetson-orin-nx');
    expect(normalizePartType('Intel RealSense D435i')).toBe('mod-intel-realsense-d435i');
    expect(normalizePartType('mod-pixhawk-6c')).toBe('mod-pixhawk-6c');
    expect(normalizePartType('  Weird__Part!!Name  ')).toBe('mod-weird-part-name');
  });

  it('never produces an empty module id', () => {
    expect(normalizePartType('!!!')).toBe('mod-part');
  });
});

describe('builtin advanced parts catalog', () => {
  it('includes the core autonomous-stack modules', () => {
    for (const t of [
      'mod-jetson-orin-nx',
      'mod-pixhawk-6c',
      'mod-realsense-d435i',
      'mod-rplidar-a3',
      'mod-esc-4in1',
      'mod-gps-m9n',
      'mod-lipo-4s',
    ]) {
      expect(getBuiltinPart(t), `missing builtin ${t}`).toBeTruthy();
    }
  });

  it('every builtin has a category and at least one pin', () => {
    for (const p of BUILTIN_PARTS) {
      expect(p.type.startsWith('mod-')).toBe(true);
      expect(p.category.length).toBeGreaterThan(0);
      expect(p.pins.length).toBeGreaterThan(0);
      expect(p.source).toBe('builtin');
    }
  });

  it('Jetson Orin NX exposes real interfaces (USB3/UART/CSI)', () => {
    const j = getBuiltinPart('mod-jetson-orin-nx');
    expect(j?.pins).toContain('USB3');
    expect(j?.pins).toContain('UART');
    expect(j?.interfaces?.USB3).toBe('USB3');
  });

  it('returns null for an unknown type', () => {
    expect(getBuiltinPart('mod-totally-unknown-thing')).toBeNull();
  });
});

describe('category colours', () => {
  it('maps known categories and falls back to other', () => {
    expect(colorForCategory('compute')).toBe(CATEGORY_COLORS.compute);
    expect(colorForCategory('lidar')).toBe(CATEGORY_COLORS.lidar);
    expect(colorForCategory('nonsense')).toBe(CATEGORY_COLORS.other);
    expect(colorForCategory(null)).toBe(CATEGORY_COLORS.other);
  });
});
