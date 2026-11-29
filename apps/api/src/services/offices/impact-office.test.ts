import { describe, expect, it } from 'vitest';
import { buildImpactBlock } from './impact-office.ts';
import type { ImpactBlockInput } from './impact-office.ts';

// L-impact-office on hand-worked fixtures: issue and power ids are fixture names.
const ISSUE_SORT = new Map([
  ['fixture-issue-a', 1],
  ['fixture-issue-b', 2],
  ['fixture-issue-c', 3],
]);

function input(overrides: Partial<ImpactBlockInput> = {}): ImpactBlockInput {
  return {
    mode: 'personal',
    viewerIssues: [],
    impactIssueId: null,
    headlineIssueId: null,
    impactExact: null,
    officeIssues: [],
    issueSort: ISSUE_SORT,
    officePowers: [],
    scale: 0.8,
    pivot: 1,
    termFactor: 1,
    districtPopulation: null,
    districtPopulationSource: null,
    jurisdictionPopulation: null,
    jurisdictionPopulationSource: null,
    ...overrides,
  };
}

describe('buildImpactBlock', () => {
  it('headline issue with its own weight', () => {
    const starred = buildImpactBlock(
      input({
        viewerIssues: [
          { issueId: 'fixture-issue-a', starred: true },
          { issueId: 'fixture-issue-b', starred: false },
        ],
        headlineIssueId: 'fixture-issue-a',
        officeIssues: [{ issueId: 'fixture-issue-a', relevance: 2 }],
      }),
    );
    // 100 × 0.9 × 2 ÷ 3 × 0.8 = 48.
    expect(starred.headlineIssue).toMatchObject({
      issueId: 'fixture-issue-a',
      a: 0.9,
      relevance: 2,
      impact: 48,
      impactLabel: 'medium',
    });
    const other = buildImpactBlock(
      input({
        viewerIssues: [
          { issueId: 'fixture-issue-a', starred: true },
          { issueId: 'fixture-issue-b', starred: false },
        ],
        headlineIssueId: 'fixture-issue-b',
        officeIssues: [{ issueId: 'fixture-issue-b', relevance: 3 }],
      }),
    );
    // 100 × 0.7 × 3 ÷ 3 × 0.8 = 56.
    expect(other.headlineIssue).toMatchObject({
      issueId: 'fixture-issue-b',
      a: 0.7,
      relevance: 3,
      impact: 56,
      impactLabel: 'high',
    });
  });

  it('the headline power is the strongest, ties by id', () => {
    const block = buildImpactBlock(
      input({
        viewerIssues: [{ issueId: 'fixture-issue-a', starred: false }],
        headlineIssueId: 'fixture-issue-a',
        officeIssues: [{ issueId: 'fixture-issue-a', relevance: 3 }],
        officePowers: [
          {
            powerId: 'fixture-power-z',
            name: 'Fixture power Z',
            relevance: 3,
            issueIds: ['fixture-issue-b'],
          },
          {
            powerId: 'fixture-power-c',
            name: 'Fixture power C',
            relevance: 2,
            issueIds: ['fixture-issue-a'],
          },
          {
            powerId: 'fixture-power-b',
            name: 'Fixture power B',
            relevance: 2,
            issueIds: ['fixture-issue-a', 'fixture-issue-c'],
          },
          {
            powerId: 'fixture-power-a',
            name: 'Fixture power A',
            relevance: 1,
            issueIds: ['fixture-issue-a'],
          },
        ],
      }),
    );
    expect(block.headlineIssue).toMatchObject({
      powerId: 'fixture-power-b',
      powerName: 'Fixture power B',
    });
    const none = buildImpactBlock(
      input({
        viewerIssues: [{ issueId: 'fixture-issue-a', starred: false }],
        headlineIssueId: 'fixture-issue-a',
        officeIssues: [{ issueId: 'fixture-issue-a', relevance: 3 }],
      }),
    );
    expect(none.headlineIssue).toMatchObject({ powerId: null, powerName: null });
  });

  it('single-issue mode uses a = 0.9', () => {
    const block = buildImpactBlock(
      input({
        mode: 'single_issue',
        impactIssueId: 'fixture-issue-c',
        headlineIssueId: 'fixture-issue-c',
        impactExact: 24,
        officeIssues: [{ issueId: 'fixture-issue-c', relevance: 1 }],
      }),
    );
    // 100 × 0.9 × 1 ÷ 3 × 0.8 = 24.
    expect(block.headlineIssue).toMatchObject({ a: 0.9, impact: 24, impactLabel: 'low' });
    expect(block.impactInputs.issues).toEqual([
      { issueId: 'fixture-issue-c', starred: false, a: 0.9, relevance: 1 },
    ]);
    expect(block.impactInputs.label).toBe('low');
    const noIssue = buildImpactBlock(input({ mode: 'single_issue', impactExact: 0 }));
    expect(noIssue.impactInputs.issues).toEqual([]);
    expect(noIssue.headlineIssue).toBeNull();
    // A chosen issue the office has no row for has relevance 0.
    const absent = buildImpactBlock(
      input({ mode: 'single_issue', impactIssueId: 'fixture-issue-b' }),
    );
    expect(absent.impactInputs.issues).toEqual([
      { issueId: 'fixture-issue-b', starred: false, a: 0.9, relevance: 0 },
    ]);
  });

  it('impact inputs list every viewer issue with relevance 0 when absent', () => {
    const block = buildImpactBlock(
      input({
        viewerIssues: [
          { issueId: 'fixture-issue-c', starred: false },
          { issueId: 'fixture-issue-a', starred: true },
          { issueId: 'fixture-issue-b', starred: false },
        ],
        headlineIssueId: 'fixture-issue-a',
        impactExact: 75.73,
        officeIssues: [
          { issueId: 'fixture-issue-a', relevance: 3 },
          { issueId: 'fixture-issue-b', relevance: 2 },
        ],
      }),
    );
    expect(block.impactInputs).toEqual({
      issues: [
        { issueId: 'fixture-issue-a', starred: true, a: 0.9, relevance: 3 },
        { issueId: 'fixture-issue-b', starred: false, a: 0.7, relevance: 2 },
        { issueId: 'fixture-issue-c', starred: false, a: 0.7, relevance: 0 },
      ],
      scale: 0.8,
      pivot: 1,
      termFactor: 1,
      population: null,
      populationSource: null,
      label: 'high',
    });
  });

  it('population falls back to the jurisdiction with its source', () => {
    const district = buildImpactBlock(
      input({
        districtPopulation: 52_000,
        districtPopulationSource: 'acs5',
        jurisdictionPopulation: 2_700_000,
        jurisdictionPopulationSource: 'census-gus',
      }),
    );
    expect(district.impactInputs).toMatchObject({ population: 52_000, populationSource: 'acs5' });
    const jurisdiction = buildImpactBlock(
      input({
        districtPopulationSource: 'acs5',
        jurisdictionPopulation: 2_700_000,
        jurisdictionPopulationSource: 'census-gus',
      }),
    );
    expect(jurisdiction.impactInputs).toMatchObject({
      population: 2_700_000,
      populationSource: 'census-gus',
    });
    const neither = buildImpactBlock(input({ jurisdictionPopulationSource: 'census-gus' }));
    expect(neither.impactInputs).toMatchObject({ population: null, populationSource: null });
  });

  it('an unscored office has a null headline issue', () => {
    const block = buildImpactBlock(
      input({
        viewerIssues: [{ issueId: 'fixture-issue-a', starred: true }],
        headlineIssueId: 'fixture-issue-a',
        officeIssues: [{ issueId: 'fixture-issue-a', relevance: 3 }],
        scale: null,
        pivot: null,
        termFactor: null,
      }),
    );
    expect(block.headlineIssue).toBeNull();
    expect(block.impactInputs).toMatchObject({
      issues: [{ issueId: 'fixture-issue-a', starred: true, a: 0.9, relevance: 3 }],
      scale: null,
      pivot: null,
      termFactor: null,
      label: null,
    });
    for (const missing of ['scale', 'pivot', 'termFactor'] as const) {
      const partial = buildImpactBlock(
        input({
          headlineIssueId: 'fixture-issue-a',
          officeIssues: [{ issueId: 'fixture-issue-a', relevance: 3 }],
          [missing]: null,
        }),
      );
      expect(partial.headlineIssue, missing).toBeNull();
    }
  });
});
