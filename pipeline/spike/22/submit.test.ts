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
});
