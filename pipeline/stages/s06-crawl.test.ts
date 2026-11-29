import { describe, expect, it } from 'vitest';
import { PIPELINE_STATES } from '../lib/states.ts';
import { dueStates, sortedStateCodes } from './s06-crawl.ts';

const ALL = PIPELINE_STATES.map((row) => row.code);

describe('the crawl rotation', () => {
  it('due states rotate by weekday and add every state with an open window', () => {
    const sorted = sortedStateCodes();
    expect(sorted).toHaveLength(51);
    expect(sorted[0]).toBe('AK');
    // 2026-11-18 is a Wednesday: weekday 2 with Monday 0.
    const wednesday = new Date('2026-11-18T06:11:00.000Z');
    const due = dueStates(ALL, new Set(), wednesday);
    expect(due).toEqual([2, 9, 16, 23, 30, 37, 44].map((i) => sorted[i]));
    const withWindow = dueStates(ALL, new Set(['WA', 'AK']), wednesday);
    expect(withWindow).toEqual([...new Set([...due, 'WA', 'AK'])].sort());
    // A selection narrows the result.
    expect(dueStates(['WA', sorted[2] ?? ''], new Set(), wednesday)).toEqual([sorted[2]]);
    // A Monday is weekday 0; a Sunday is 6.
    expect(dueStates(ALL, new Set(), new Date('2026-11-16T23:59:59.000Z'))[0]).toBe(sorted[0]);
    expect(dueStates(ALL, new Set(), new Date('2026-11-22T00:00:00.000Z'))[0]).toBe(sorted[6]);
  });

  it('every state is due once in seven days', () => {
    const seen: string[] = [];
    for (let day = 0; day < 7; day += 1) {
      seen.push(...dueStates(ALL, new Set(), new Date(Date.UTC(2026, 10, 16 + day, 6, 11))));
    }
    expect(seen).toHaveLength(51);
    expect(new Set(seen)).toEqual(new Set(ALL));
  });
});
