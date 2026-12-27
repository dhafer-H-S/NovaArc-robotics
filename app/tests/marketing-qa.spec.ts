import { describe, expect, it } from 'vitest';
import { evaluateQa, skippedQa, QA_AUTHENTICITY_THRESHOLD } from '~/lib/marketing/qa';

/**
 * Layer 6 gate logic. evaluateQa turns the vision model's raw authenticity
 * scores into a pass/reject verdict; it is the deterministic core that decides
 * whether a generated piece ships or forces an approach change. Tested
 * exhaustively because a wrong verdict either ships a wrong-product asset or
 * needlessly rejects a good one.
 */

describe('qa evaluateQa — product authenticity gate', () => {
  it('passes a faithful, high-score result', () => {
    const r = evaluateQa({
      product_present: true,
      color_accurate: true,
      shape_recognizable: true,
      authenticity_score: 9,
      reason: 'product faithfully shown',
    });
    expect(r.verdict).toBe('pass');
    expect(r.score).toBe(9);
  });

  it('passes exactly at the threshold', () => {
    const r = evaluateQa({ product_present: true, authenticity_score: QA_AUTHENTICITY_THRESHOLD });
    expect(r.verdict).toBe('pass');
  });

  it('rejects just below the threshold', () => {
    const r = evaluateQa({ product_present: true, authenticity_score: QA_AUTHENTICITY_THRESHOLD - 1 });
    expect(r.verdict).toBe('reject');
    expect(r.score).toBe(QA_AUTHENTICITY_THRESHOLD - 1);
  });

  it('rejects immediately when the product is absent, regardless of score', () => {
    const r = evaluateQa({ product_present: false, authenticity_score: 10 });
    expect(r.verdict).toBe('reject');
    expect(r.productPresent).toBe(false);
  });

  it('carries the model reason through on reject', () => {
    const r = evaluateQa({
      product_present: true,
      authenticity_score: 4,
      reason: 'product colour shifted from navy to purple',
    });
    expect(r.verdict).toBe('reject');
    expect(r.reason).toContain('navy to purple');
  });

  it('supplies a default reason when the model omits one', () => {
    const r = evaluateQa({ product_present: false });
    expect(r.reason.length).toBeGreaterThan(0);
  });

  it('clamps an out-of-range score', () => {
    expect(evaluateQa({ product_present: true, authenticity_score: 99 }).score).toBe(10);
    expect(evaluateQa({ product_present: true, authenticity_score: -5 }).verdict).toBe('reject');
  });

  it('coerces stringy booleans and numeric scores', () => {
    const r = evaluateQa({ product_present: 'true', authenticity_score: '9' } as never);
    expect(r.verdict).toBe('pass');
    expect(r.score).toBe(9);
  });

  it('passes by default when the result is unparseable (never block on our own uncertainty)', () => {
    const r = evaluateQa(null);
    expect(r.verdict).toBe('pass');
    expect(r.score).toBeNull();
  });

  it('passes a present product when no score is given', () => {
    const r = evaluateQa({ product_present: true });
    expect(r.verdict).toBe('pass');
  });
});

describe('qa skippedQa — literal placement', () => {
  it('is a perfect-score skipped verdict', () => {
    const r = skippedQa();
    expect(r.verdict).toBe('skipped');
    expect(r.score).toBe(10);
    expect(r.productPresent).toBe(true);
  });

  it('carries a custom reason', () => {
    expect(skippedQa('flat-art exact composite').reason).toBe('flat-art exact composite');
  });
});
