import { describe, expect, it } from 'vitest';
import {
  bodyStageShown,
  fundingShown,
  ownWordsShown,
  personCoverage,
  recordShownForScope,
  replyShown,
  topicLinesShown,
} from './visibility.ts';
import type { RecordContext } from './visibility.ts';

type OnOff = 'on' | 'off';
type Stage = 'off' | 'listed' | 'directed';
type Rule = { lists: OnOff; directions: OnOff };

function ctxOf(p: {
  fundingOn?: boolean;
  recordsOn?: boolean;
  topicLinesOn?: boolean;
  rules?: Record<string, Rule>;
  federal?: { loadedCycles: readonly number[]; topicLinesLive: boolean } | null;
}): RecordContext {
  const moneyScopes = new Map<
    string,
    { loadedCycles: readonly number[]; topicLinesLive: boolean }
  >();
  const federal =
    p.federal === undefined ? { loadedCycles: [2024, 2026], topicLinesLive: true } : p.federal;
  if (federal !== null) {
    moneyScopes.set('federal', federal);
  }
  return {
    switches: {
      fundingOn: p.fundingOn ?? true,
      recordsOn: p.recordsOn ?? true,
      topicLinesOn: p.topicLinesOn ?? true,
    },
    scopeRules: new Map(Object.entries(p.rules ?? { US: { lists: 'on', directions: 'on' } })),
    moneyScopes,
  };
}

// recordsOn, lists, directions, stage, audit status, the stage shown (12c's table, by hand).
const STAGE_TABLE: ReadonlyArray<[boolean, OnOff, OnOff, Stage, 'passed' | 'failed', Stage]> = [
  [false, 'off', 'off', 'off', 'passed', 'off'],
  [false, 'off', 'off', 'off', 'failed', 'off'],
  [false, 'off', 'off', 'listed', 'passed', 'off'],
  [false, 'off', 'off', 'listed', 'failed', 'off'],
  [false, 'off', 'off', 'directed', 'passed', 'off'],
  [false, 'off', 'off', 'directed', 'failed', 'off'],
  [false, 'off', 'on', 'off', 'passed', 'off'],
  [false, 'off', 'on', 'off', 'failed', 'off'],
  [false, 'off', 'on', 'listed', 'passed', 'off'],
  [false, 'off', 'on', 'listed', 'failed', 'off'],
  [false, 'off', 'on', 'directed', 'passed', 'off'],
  [false, 'off', 'on', 'directed', 'failed', 'off'],
  [false, 'on', 'off', 'off', 'passed', 'off'],
  [false, 'on', 'off', 'off', 'failed', 'off'],
  [false, 'on', 'off', 'listed', 'passed', 'off'],
  [false, 'on', 'off', 'listed', 'failed', 'off'],
  [false, 'on', 'off', 'directed', 'passed', 'off'],
  [false, 'on', 'off', 'directed', 'failed', 'off'],
  [false, 'on', 'on', 'off', 'passed', 'off'],
  [false, 'on', 'on', 'off', 'failed', 'off'],
  [false, 'on', 'on', 'listed', 'passed', 'off'],
  [false, 'on', 'on', 'listed', 'failed', 'off'],
  [false, 'on', 'on', 'directed', 'passed', 'off'],
  [false, 'on', 'on', 'directed', 'failed', 'off'],
  [true, 'off', 'off', 'off', 'passed', 'off'],
  [true, 'off', 'off', 'off', 'failed', 'off'],
  [true, 'off', 'off', 'listed', 'passed', 'off'],
  [true, 'off', 'off', 'listed', 'failed', 'off'],
  [true, 'off', 'off', 'directed', 'passed', 'off'],
  [true, 'off', 'off', 'directed', 'failed', 'off'],
  [true, 'off', 'on', 'off', 'passed', 'off'],
  [true, 'off', 'on', 'off', 'failed', 'off'],
  [true, 'off', 'on', 'listed', 'passed', 'off'],
  [true, 'off', 'on', 'listed', 'failed', 'off'],
  [true, 'off', 'on', 'directed', 'passed', 'off'],
  [true, 'off', 'on', 'directed', 'failed', 'off'],
  [true, 'on', 'off', 'off', 'passed', 'off'],
  [true, 'on', 'off', 'off', 'failed', 'off'],
  [true, 'on', 'off', 'listed', 'passed', 'listed'],
  [true, 'on', 'off', 'listed', 'failed', 'listed'],
  [true, 'on', 'off', 'directed', 'passed', 'listed'],
  [true, 'on', 'off', 'directed', 'failed', 'listed'],
  [true, 'on', 'on', 'off', 'passed', 'off'],
  [true, 'on', 'on', 'off', 'failed', 'off'],
  [true, 'on', 'on', 'listed', 'passed', 'listed'],
  [true, 'on', 'on', 'listed', 'failed', 'listed'],
  [true, 'on', 'on', 'directed', 'passed', 'directed'],
  [true, 'on', 'on', 'directed', 'failed', 'listed'],
];

describe('bodyStageShown', () => {
  it('every combination', () => {
    let cases = 0;
    for (const [recordsOn, lists, directions, stage, auditStatus, expected] of STAGE_TABLE) {
      for (const fundingOn of [false, true]) {
        for (const topicLinesOn of [false, true]) {
          const ctx = ctxOf({
            fundingOn,
            recordsOn,
            topicLinesOn,
            rules: { NC: { lists, directions } },
          });
          expect(bodyStageShown(ctx, { scope: 'NC', stage, auditStatus })).toBe(expected);
          cases += 1;
        }
      }
    }
    expect(cases).toBe(192);
  });

  it('directed without a passed audit shows listed', () => {
    const ctx = ctxOf({ rules: { US: { lists: 'on', directions: 'on' } } });
    expect(bodyStageShown(ctx, { scope: 'US', stage: 'directed', auditStatus: 'passed' })).toBe(
      'directed',
    );
    for (const auditStatus of ['failed', 'pending', '']) {
      expect(bodyStageShown(ctx, { scope: 'US', stage: 'directed', auditStatus })).toBe('listed');
    }
  });
});

describe('the record section, own words, replies and topic lines', () => {
  it("a scope with lists off hides own words and topic lines for its legislator and leaves a federal candidacy's US scope untouched", () => {
    const ctx = ctxOf({
      rules: {
        US: { lists: 'on', directions: 'off' },
        NC: { lists: 'off', directions: 'off' },
      },
    });
    expect(recordShownForScope(ctx, 'NC')).toBe(false);
    expect(ownWordsShown(ctx, 'NC')).toBe(false);
    expect(topicLinesShown(ctx, 'NC', 'federal')).toBe(false);
    expect(replyShown(ctx, 'NC', true)).toBe(false);
    expect(recordShownForScope(ctx, 'US')).toBe(true);
    expect(ownWordsShown(ctx, 'US')).toBe(true);
    expect(topicLinesShown(ctx, 'US', 'federal')).toBe(true);
    expect(replyShown(ctx, 'US', true)).toBe(true);
  });

  it('topic lines need all four conditions', () => {
    expect(topicLinesShown(ctxOf({}), 'US', 'federal')).toBe(true);
    expect(topicLinesShown(ctxOf({ fundingOn: false }), 'US', 'federal')).toBe(false);
    expect(topicLinesShown(ctxOf({ topicLinesOn: false }), 'US', 'federal')).toBe(false);
    expect(
      topicLinesShown(
        ctxOf({ federal: { loadedCycles: [2026], topicLinesLive: false } }),
        'US',
        'federal',
      ),
    ).toBe(false);
    expect(topicLinesShown(ctxOf({ federal: null }), 'US', 'federal')).toBe(false);
    expect(topicLinesShown(ctxOf({ recordsOn: false }), 'US', 'federal')).toBe(false);
    expect(
      topicLinesShown(
        ctxOf({ rules: { US: { lists: 'off', directions: 'on' } } }),
        'US',
        'federal',
      ),
    ).toBe(false);
  });

  it('no rule for a scope shows nothing', () => {
    const ctx = ctxOf({ rules: { US: { lists: 'on', directions: 'on' } } });
    expect(bodyStageShown(ctx, { scope: 'ZZ', stage: 'directed', auditStatus: 'passed' })).toBe(
      'off',
    );
    expect(recordShownForScope(ctx, 'ZZ')).toBe(false);
    expect(ownWordsShown(ctx, 'ZZ')).toBe(false);
    expect(replyShown(ctx, 'ZZ', true)).toBe(false);
    expect(topicLinesShown(ctx, 'ZZ', 'federal')).toBe(false);
    expect(recordShownForScope(ctx, null)).toBe(false);
    expect(ownWordsShown(ctx, null)).toBe(false);
    expect(topicLinesShown(ctx, null, 'federal')).toBe(false);
  });

  it('records_on off hides the record section everywhere', () => {
    const ctx = ctxOf({ recordsOn: false });
    expect(recordShownForScope(ctx, 'US')).toBe(false);
    expect(ownWordsShown(ctx, 'US')).toBe(false);
    expect(replyShown(ctx, 'US', true)).toBe(false);
  });

  it('a reply needs candidate tools on', () => {
    const ctx = ctxOf({});
    expect(replyShown(ctx, 'US', true)).toBe(true);
    expect(replyShown(ctx, 'US', false)).toBe(false);
  });
});

describe('fundingShown', () => {
  it('funding_on off hides funding', () => {
    expect(fundingShown(ctxOf({ fundingOn: false }), 'federal')).toBe(false);
    expect(fundingShown(ctxOf({}), 'federal')).toBe(true);
  });

  it('funding shows only with the switch and a loaded scope', () => {
    expect(fundingShown(ctxOf({ federal: null }), 'federal')).toBe(false);
    expect(
      fundingShown(ctxOf({ federal: { loadedCycles: [], topicLinesLive: false } }), 'federal'),
    ).toBe(false);
    expect(fundingShown(ctxOf({}), 'NC')).toBe(false);
  });
});

describe('personCoverage', () => {
  it('covered', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'votes', memberCoverage: 'covered' }],
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('covered');
  });

  it('no_votes_yet (null member coverage)', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'votes', memberCoverage: null }],
        hasCandidacyInCoveredScope: true,
      }),
    ).toBe('no_votes_yet');
  });

  it('incomplete', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'votes', memberCoverage: 'incomplete' }],
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('incomplete');
  });

  it('no_vote_data, and a votes body wins over an earlier body of another coverage', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'no_vote_data', memberCoverage: null }],
        hasCandidacyInCoveredScope: true,
      }),
    ).toBe('no_vote_data');
    expect(
      personCoverage({
        currentBodies: [
          { coverage: 'no_vote_data', memberCoverage: null },
          { coverage: 'votes', memberCoverage: 'covered' },
        ],
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('covered');
  });

  it('no_covered_office', () => {
    expect(personCoverage({ currentBodies: [], hasCandidacyInCoveredScope: true })).toBe(
      'no_covered_office',
    );
  });

  it('null', () => {
    expect(personCoverage({ currentBodies: [], hasCandidacyInCoveredScope: false })).toBeNull();
  });
});
