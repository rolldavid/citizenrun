import { describe, expect, it } from 'vitest';
import type { OfficeSummary } from '../schemas/civic.ts';
import { featuredFirst } from './landing-promise.ts';

type Known = Pick<
  OfficeSummary,
  'id' | 'hoursPerWeek' | 'headlineIssueId' | 'impactIssueId' | 'impact' | 'votesToWin'
>;

/** What the choice reads of an office. */
function office(id: string, known: Partial<Known> = {}): OfficeSummary {
  const read: Known = {
    id,
    hoursPerWeek: null,
    headlineIssueId: null,
    impactIssueId: null,
    impact: null,
    votesToWin: null,
    ...known,
  };
  return read as OfficeSummary;
}

function order(offices: readonly OfficeSummary[]): string[] {
  return featuredFirst(offices).map(({ id }) => id);
}

describe('featuredFirst', () => {
  it('puts the office with the most of its sentence known first and keeps the others in order', () => {
    const some = office('b', { hoursPerWeek: 12 });
    const most = office('c', { hoursPerWeek: 12, votesToWin: 2100 });
    expect(order([office('a'), some, most, office('d')])).toEqual(['c', 'a', 'b', 'd']);
  });

  it('keeps the order between equals', () => {
    const votes = { votesToWin: 2100 };
    expect(order([office('a', votes), office('b', votes)])).toEqual(['a', 'b']);
    expect(order([])).toEqual([]);
  });

  it('counts a score on the main issue only, as the sentence says no other', () => {
    const issue = { headlineIssueId: 'zoning', impact: 0.9 };
    const other = office('b', { ...issue, impactIssueId: 'schools' });
    expect(order([office('a'), other])).toEqual(['a', 'b']);
    expect(order([office('a'), office('c', { ...issue, impactIssueId: 'zoning' })])).toEqual([
      'c',
      'a',
    ]);
  });
});
