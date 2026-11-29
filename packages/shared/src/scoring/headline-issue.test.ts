import { describe, expect, it } from 'vitest';
import { headlineIssue, headlinePower } from './headline-issue.ts';

const SORT: ReadonlyMap<string, number> = new Map([
  ['rent-housing', 1],
  ['climate', 4],
  ['schools', 11],
  ['transit', 13],
]);

describe('headlineIssue', () => {
  it('transit wins over a starred rent at 2.1 against 1.8', () => {
    expect(
      headlineIssue(
        [
          { issueId: 'rent-housing', starred: true },
          { issueId: 'transit', starred: false },
        ],
        new Map([
          ['rent-housing', 2],
          ['transit', 3],
        ]),
        SORT,
      ),
    ).toBe('transit');
  });

  it('a starred rent wins at 2.7 against 2.1', () => {
    expect(
      headlineIssue(
        [
          { issueId: 'rent-housing', starred: true },
          { issueId: 'transit', starred: false },
        ],
        new Map([
          ['rent-housing', 3],
          ['transit', 3],
        ]),
        SORT,
      ),
    ).toBe('rent-housing');
  });

  it('a tie of unstarred issues goes to the lower sort', () => {
    expect(
      headlineIssue(
        [
          { issueId: 'schools', starred: false },
          { issueId: 'climate', starred: false },
        ],
        new Map([
          ['climate', 2],
          ['schools', 2],
        ]),
        SORT,
      ),
    ).toBe('climate');
  });

  it('a tie of starred issues goes to the lower sort', () => {
    expect(
      headlineIssue(
        [
          { issueId: 'schools', starred: true },
          { issueId: 'climate', starred: true },
        ],
        new Map([
          ['schools', 1],
          ['climate', 1],
        ]),
        SORT,
      ),
    ).toBe('climate');
  });

  it('returns null when no issue has relevance', () => {
    expect(headlineIssue([{ issueId: 'schools', starred: false }], new Map(), SORT)).toBeNull();
    expect(headlineIssue([], new Map([['schools', 3]]), SORT)).toBeNull();
  });

  it('headline issue: transit over a starred rent, whatever order the issues come in', () => {
    const relevance = new Map<string, 1 | 2 | 3>([
      ['rent-housing', 2],
      ['transit', 3],
    ]);
    expect(
      headlineIssue(
        [
          { issueId: 'transit', starred: false },
          { issueId: 'rent-housing', starred: true },
        ],
        relevance,
        SORT,
      ),
    ).toBe('transit');
  });

  it('an issue missing from the sort map is refused', () => {
    expect(() =>
      headlineIssue(
        [
          { issueId: 'schools', starred: false },
          { issueId: 'unsorted', starred: false },
        ],
        new Map([['schools', 3]]),
        SORT,
      ),
    ).toThrow(RangeError);
  });
});

describe('headlinePower', () => {
  const issuePowers: ReadonlyMap<string, readonly string[]> = new Map([
    ['transit', ['transit-planning', 'roads', 'bus-service']],
    ['rent-housing', ['zoning']],
  ]);

  it('the highest relevance wins', () => {
    expect(
      headlinePower(
        'transit',
        [
          { powerId: 'roads', relevance: 2 },
          { powerId: 'transit-planning', relevance: 3 },
        ],
        issuePowers,
      ),
    ).toBe('transit-planning');
  });

  it('a relevance tie goes to the smaller power id', () => {
    expect(
      headlinePower(
        'transit',
        [
          { powerId: 'roads', relevance: 3 },
          { powerId: 'bus-service', relevance: 3 },
        ],
        issuePowers,
      ),
    ).toBe('bus-service');
  });

  it('a power of another issue is ignored', () => {
    expect(
      headlinePower(
        'transit',
        [
          { powerId: 'zoning', relevance: 3 },
          { powerId: 'roads', relevance: 1 },
        ],
        issuePowers,
      ),
    ).toBe('roads');
  });

  it('no matching power gives null', () => {
    expect(headlinePower('transit', [{ powerId: 'zoning', relevance: 3 }], issuePowers)).toBeNull();
    expect(headlinePower('climate', [{ powerId: 'roads', relevance: 3 }], issuePowers)).toBeNull();
    expect(headlinePower('transit', [], issuePowers)).toBeNull();
  });
});
