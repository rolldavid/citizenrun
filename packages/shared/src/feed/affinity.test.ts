import { describe, expect, it } from 'vitest';
import {
  AFFINITY_DELETE_BELOW,
  AFFINITY_DWELL_DELTA,
  AFFINITY_DWELL_MIN_MS,
  AFFINITY_EVENT_DELTAS,
  AFFINITY_LIMIT,
  AFFINITY_DAILY_DECAY,
  applyAffinityEvents,
  decayAffinity,
  splitAffinityKey,
  type AffinityEvent,
} from './affinity.ts';

const TOLERANCE = 1e-12;

/** An event with no value, on a run-against card of schools and school-board unless overridden. */
function ev(event: AffinityEvent['event'], overrides: Partial<AffinityEvent> = {}): AffinityEvent {
  return {
    event,
    value: null,
    cardType: 'run_against',
    issueId: 'schools',
    officeTypeId: 'school-board',
    ...overrides,
  };
}

/** The result has exactly `expected`'s keys, each within 1e-12. */
function expectWeights(actual: Map<string, number>, expected: Record<string, number>): void {
  expect([...actual.keys()].sort()).toEqual(Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) {
    const got = actual.get(key);
    expect(got, key).toBeDefined();
    expect(Math.abs((got ?? Number.NaN) - value), `${key}: ${String(got)}`).toBeLessThanOrEqual(
      TOLERANCE,
    );
  }
}

describe('affinity steps', () => {
  it('the constants', () => {
    expect(AFFINITY_EVENT_DELTAS).toEqual({
      open: 0.02,
      like: 0.03,
      comment: 0.04,
      repost: 0.05,
      share: 0.05,
      follow: 0.06,
      bookmark: 0.06,
      help: 0.06,
      run: 0.1,
      hide: -0.15,
    });
    expect(AFFINITY_DWELL_DELTA).toBe(0.01);
    expect(AFFINITY_DWELL_MIN_MS).toBe(3000);
    expect(AFFINITY_LIMIT).toBe(0.5);
    expect(AFFINITY_DAILY_DECAY).toBe(0.98);
  });

  it('a like on a run-against card', () => {
    expectWeights(applyAffinityEvents(new Map(), [ev('like')], true), {
      'issue:schools': 0.03,
      'office_type:school-board': 0.03,
      'card_type:run_against': 0.03,
    });
  });

  it('run clamps at the limit', () => {
    expectWeights(applyAffinityEvents(new Map([['issue:schools', 0.48]]), [ev('run')], true), {
      'issue:schools': 0.5,
      'office_type:school-board': 0.1,
      'card_type:run_against': 0.1,
    });
  });

  it('hide on a post with no tags', () => {
    const events = [ev('hide', { cardType: 'post', issueId: null, officeTypeId: null })];
    expectWeights(applyAffinityEvents(new Map([['card_type:post', 0.1]]), events, true), {
      'card_type:post': -0.05,
    });
  });

  it('a dwell of exactly three seconds', () => {
    expectWeights(applyAffinityEvents(new Map(), [ev('dwell', { value: 3000 })], true), {});
  });

  it('a dwell over three seconds and an open on a deadline card', () => {
    const on = {
      cardType: 'deadline',
      issueId: 'climate',
      officeTypeId: 'county-commission',
    } as const;
    const events = [ev('dwell', { ...on, value: 3001 }), ev('open', on)];
    expectWeights(applyAffinityEvents(new Map(), events, true), {
      'issue:climate': 0.03,
      'office_type:county-commission': 0.03,
      'card_type:deadline': 0.03,
    });
  });

  it('hide clamps at the negative limit', () => {
    const events = [ev('hide', { cardType: 'post', issueId: 'climate', officeTypeId: null })];
    expectWeights(applyAffinityEvents(new Map([['issue:climate', -0.45]]), events, true), {
      'issue:climate': -0.5,
      'card_type:post': -0.15,
    });
  });

  it('personalisation off gives an empty map', () => {
    const weights = new Map([['issue:schools', 0.2]]);
    const result = applyAffinityEvents(weights, [ev('run'), ev('like'), ev('hide')], false);
    expect(result.size).toBe(0);
    expect(result).not.toBe(weights);
  });

  it('steps apply in batch order', () => {
    const start = new Map([['issue:schools', 0.48]]);
    const runThenHide = applyAffinityEvents(start, [ev('run'), ev('hide')], true);
    expect(Math.abs((runThenHide.get('issue:schools') ?? Number.NaN) - 0.35)).toBeLessThanOrEqual(
      TOLERANCE,
    );
    const hideThenRun = applyAffinityEvents(start, [ev('hide'), ev('run')], true);
    expect(Math.abs((hideThenRun.get('issue:schools') ?? Number.NaN) - 0.43)).toBeLessThanOrEqual(
      TOLERANCE,
    );
  });

  it('only changed keys are returned', () => {
    const result = applyAffinityEvents(new Map([['issue:schools', 0.5]]), [ev('follow')], true);
    expect(result.has('issue:schools')).toBe(false);
    expectWeights(result, { 'office_type:school-board': 0.06, 'card_type:run_against': 0.06 });
  });

  it('impressions and short dwells change nothing', () => {
    const start = new Map([['issue:schools', 0.1]]);
    const events = [ev('impression'), ev('dwell', { value: 3000 }), ev('dwell', { value: null })];
    expect(applyAffinityEvents(start, events, true).size).toBe(0);
    expect(applyAffinityEvents(new Map(), events, true).size).toBe(0);
  });

  it('the input map is unchanged', () => {
    const start = new Map([
      ['issue:schools', 0.48],
      ['card_type:post', -0.2],
    ]);
    const before = [...start.entries()];
    const events = Object.freeze([ev('run'), ev('hide', { cardType: 'post' })]);
    const result = applyAffinityEvents(start, events, true);
    expect([...start.entries()]).toEqual(before);
    expect(result).not.toBe(start);
  });

  it('split a stored key', () => {
    expect(splitAffinityKey('office_type:school-board')).toEqual({
      kind: 'office_type',
      key: 'school-board',
    });
    expect(splitAffinityKey('issue:schools')).toEqual({ kind: 'issue', key: 'schools' });
    expect(splitAffinityKey('card_type:run_against')).toEqual({
      kind: 'card_type',
      key: 'run_against',
    });
    expect(() => splitAffinityKey('party:x')).toThrow(RangeError);
    expect(() => splitAffinityKey('issue')).toThrow(RangeError);
  });

  it('decay', () => {
    expect(decayAffinity(0.5)).toBe(0.49);
    let w = 0.5;
    for (let day = 0; day < 30; day += 1) {
      w = decayAffinity(w);
    }
    expect(Math.abs(w - 0.27274215969121846)).toBeLessThanOrEqual(TOLERANCE);
    expect(AFFINITY_DELETE_BELOW).toBe(0.001);
  });
});
