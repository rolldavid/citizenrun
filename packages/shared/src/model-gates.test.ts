import { describe, expect, it } from 'vitest';
import { STATE_CODES } from './constants/geo.ts';
import {
  EASE_CYCLE_JURISDICTIONS,
  EASE_CYCLE_STATE_CODES,
  MODEL_GATE_KEYS,
  easeGatePasses,
  feedArmsGatePasses,
  feedDataGatePasses,
  matcherGatePasses,
  votesGatePasses,
  type ArmCounts,
} from './model-gates.ts';
import * as root from './index.ts';

describe('model gates', () => {
  it('gate keys in metric order', () => {
    expect(MODEL_GATE_KEYS).toEqual([
      'gate_feed_ranker_data',
      'gate_feed_ranker_arms',
      'gate_votes_model',
      'gate_ease_cycle',
      'gate_filing_matcher',
    ]);
  });

  it('is exported from the root entry', () => {
    expect(root.MODEL_GATE_KEYS).toBe(MODEL_GATE_KEYS);
    expect(root.feedArmsGatePasses).toBe(feedArmsGatePasses);
  });

  it('the 50 states and DC', () => {
    expect(EASE_CYCLE_STATE_CODES).toHaveLength(51);
    expect(EASE_CYCLE_STATE_CODES).toHaveLength(EASE_CYCLE_JURISDICTIONS);
    for (const code of ['DC', 'AK', 'HI']) expect(EASE_CYCLE_STATE_CODES).toContain(code);
    for (const code of ['AS', 'GU', 'MP', 'PR', 'VI']) {
      expect(EASE_CYCLE_STATE_CODES).not.toContain(code);
    }
    const order = EASE_CYCLE_STATE_CODES.map((code) =>
      (STATE_CODES as readonly string[]).indexOf(code),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('the feed data gate at its thresholds', () => {
    expect(feedDataGatePasses(199_999, 1_000)).toBe(false);
    expect(feedDataGatePasses(200_000, 999)).toBe(false);
    expect(feedDataGatePasses(200_000, 1_000)).toBe(true);
    expect(feedDataGatePasses(0, 0)).toBe(false);
  });

  it('the arms gate', () => {
    const rules: ArmCounts = { sessions: 10, impressions: 100, deep: 4, hides: 2 };
    const model: ArmCounts = { sessions: 10, impressions: 100, deep: 6, hides: 2 };
    expect(feedArmsGatePasses({ daysActive: 14, rules, model })).toBe(true);
    expect(feedArmsGatePasses({ daysActive: 13, rules, model })).toBe(false);
    expect(feedArmsGatePasses({ daysActive: 14, rules, model: { ...model, deep: 4 } })).toBe(false);
    expect(feedArmsGatePasses({ daysActive: 14, rules, model: { ...model, hides: 3 } })).toBe(
      false,
    );
    expect(feedArmsGatePasses({ daysActive: 14, rules, model: { ...model, hides: 1 } })).toBe(true);
    expect(feedArmsGatePasses({ daysActive: 14, rules: { ...rules, sessions: 0 }, model })).toBe(
      false,
    );
    expect(feedArmsGatePasses({ daysActive: 14, rules, model: { ...model, sessions: 0 } })).toBe(
      false,
    );
    // 1,500,000 / 3,000,000 = 0.5 against 1,500,000 / 3,000,001 = 0.4999998
    expect(
      feedArmsGatePasses({
        daysActive: 20,
        rules: { sessions: 3_000_001, deep: 1_500_000, hides: 0, impressions: 0 },
        model: { sessions: 3_000_000, deep: 1_500_000, hides: 0, impressions: 0 },
      }),
    ).toBe(true);
  });

  it('the votes gate', () => {
    expect(votesGatePasses({ beatsTable: true, quantilesRegistered: true })).toBe(true);
    expect(votesGatePasses({ beatsTable: true, quantilesRegistered: false })).toBe(false);
    expect(votesGatePasses({ beatsTable: false, quantilesRegistered: true })).toBe(false);
    expect(votesGatePasses({ beatsTable: null, quantilesRegistered: true })).toBe(false);
  });

  it('the Ease gate', () => {
    const at = (cycleReached: boolean, jurisdictionsCertified: number, decidedElections: number) =>
      easeGatePasses({ cycleReached, jurisdictionsCertified, decidedElections });
    expect(at(true, 51, 20)).toBe(true);
    expect(at(false, 51, 20)).toBe(false);
    expect(at(true, 50, 20)).toBe(false);
    expect(at(true, 51, 19)).toBe(false);
  });

  it('the matcher gate', () => {
    expect(matcherGatePasses(499, null)).toBe(false);
    expect(matcherGatePasses(500, null)).toBe(true);
    // With a matcher registered, it has to match on its own what the launch rules match.
    expect(matcherGatePasses(500, { matched: 6, needed: 6 })).toBe(true);
    expect(matcherGatePasses(500, { matched: 5, needed: 6 })).toBe(false);
    expect(matcherGatePasses(499, { matched: 6, needed: 6 })).toBe(false);
  });
});
