import { describe, expect, it } from 'vitest';
import { fixturePlan } from './measurements.fixtures.ts';
import { HALF_TWO_AFTER_MS, dueSteps } from './submit.ts';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const none = { one: 0, two: 0 };

describe('the steps due', () => {
  it('a new plan counts, screens and submits half one', () => {
    expect(dueSteps(fixturePlan(), NOW, none)).toEqual(['counts', 'screen', 'half_one']);
  });

  it("before 24 hours only half one's pass B is due, after it half two", () => {
    expect(HALF_TWO_AFTER_MS).toBe(86_400_000);
    const submitted = fixturePlan({
      counts_made_at: '2026-11-30T00:00:00.000Z',
      screen_submitted_at: '2026-11-30T00:00:00.000Z',
      half_one_submitted_at: '2026-11-30T00:00:00.000Z',
    });
    expect(dueSteps(submitted, NOW, { one: 3, two: 0 })).toEqual(['pass_b_one']);
    expect(dueSteps(submitted, NOW, none)).toEqual([]);
    expect(dueSteps(submitted, new Date('2026-12-01T00:00:00.000Z'), none)).toEqual(['half_two']);
    const both = { ...submitted, half_two_submitted_at: '2026-12-01T00:00:00.000Z' };
    expect(dueSteps(both, new Date('2026-12-02T00:00:00.000Z'), { one: 1, two: 2 })).toEqual([
      'pass_b_one',
      'pass_b_two',
    ]);
  });

  it('a reported plan takes only pass B queued again', () => {
    const reported = fixturePlan({
      status: 'reported',
      counts_made_at: '2026-11-30T00:00:00.000Z',
      screen_submitted_at: '2026-11-30T00:00:00.000Z',
      half_one_submitted_at: '2026-11-30T00:00:00.000Z',
      half_two_submitted_at: '2026-12-01T00:00:00.000Z',
    });
    const later = new Date('2026-12-03T00:00:00.000Z');
    expect(dueSteps(reported, later, none)).toEqual([]);
    expect(dueSteps(reported, later, { one: 2, two: 3 })).toEqual(['pass_b_one', 'pass_b_two']);
    expect(dueSteps({ ...reported, counts_made_at: null }, later, none)).toEqual([]);
  });
});
