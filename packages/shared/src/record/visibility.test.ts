import { describe, expect, it } from 'vitest';
import { FIXED_STATE_BY_OFFICE_TYPE } from './constants.ts';
import {
  castsNoRecordedVotes,
  bodyStageShown,
  fixedStateOf,
  fundingShown,
  lobbyingShown,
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

  it('state lobbying shows with its own switch, whatever money is loaded; absent reads as off', () => {
    const base = ctxOf({});
    const withSwitch = (lobbyingOn: boolean, fundingOn = true): RecordContext => ({
      ...base,
      switches: { ...base.switches, fundingOn, lobbyingOn },
    });
    expect(lobbyingShown(base)).toBe(false);
    expect(lobbyingShown(withSwitch(false))).toBe(false);
    expect(lobbyingShown(withSwitch(true))).toBe(true);
    expect(lobbyingShown({ ...withSwitch(true), moneyScopes: new Map() })).toBe(true);
    // The lines stand in the Funding section: they go with it.
    expect(lobbyingShown(withSwitch(true, false))).toBe(false);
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
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('covered');
  });

  it('no_votes_yet (null member coverage)', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'votes', memberCoverage: null }],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: true,
      }),
    ).toBe('no_votes_yet');
  });

  it('incomplete', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'votes', memberCoverage: 'incomplete' }],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('incomplete');
  });

  it('no_vote_data, and a votes body wins over an earlier body of another coverage', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'no_vote_data', memberCoverage: null }],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: true,
      }),
    ).toBe('no_vote_data');
    expect(
      personCoverage({
        currentBodies: [
          { coverage: 'no_vote_data', memberCoverage: null },
          { coverage: 'votes', memberCoverage: 'covered' },
        ],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('covered');
  });

  it('no_covered_office', () => {
    expect(
      personCoverage({
        currentBodies: [],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: true,
      }),
    ).toBe('no_covered_office');
  });

  it('prior_office_only comes after what is current and before a candidacy', () => {
    for (const hasCandidacyInCoveredScope of [true, false]) {
      expect(
        personCoverage({ currentBodies: [], hasShownPriorBody: true, hasCandidacyInCoveredScope }),
      ).toBe('prior_office_only');
    }
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'votes', memberCoverage: 'no_votes_yet' }],
        hasShownPriorBody: true,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('no_votes_yet');
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'no_recorded_votes', memberCoverage: null }],
        hasShownPriorBody: true,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('no_recorded_votes');
  });

  it('null', () => {
    expect(
      personCoverage({
        currentBodies: [],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBeNull();
  });

  it("a votes body's member coverage comes before a fixed office", () => {
    expect(
      personCoverage({
        currentBodies: [
          { coverage: 'no_recorded_votes', memberCoverage: null },
          { coverage: 'votes', memberCoverage: 'incomplete' },
        ],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('incomplete');
  });

  it('a fixed office comes before a candidacy', () => {
    expect(
      personCoverage({
        currentBodies: [{ coverage: 'documents_only', memberCoverage: null }],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: true,
      }),
    ).toBe('documents_only');
  });

  it('with two fixed offices the first passed wins', () => {
    // The service passes the fixed bodies by sort, then the fixed offices by office type id:
    // `school-board` sorts before `sheriff`, so the answer is the same on every request.
    expect(
      personCoverage({
        currentBodies: [
          { coverage: fixedOrThrow('school-board'), memberCoverage: null },
          { coverage: fixedOrThrow('sheriff'), memberCoverage: null },
        ],
        hasShownPriorBody: false,
        hasCandidacyInCoveredScope: false,
      }),
    ).toBe('documents_only');
  });
});

function fixedOrThrow(officeTypeId: string): 'no_recorded_votes' | 'documents_only' {
  const state = fixedStateOf(officeTypeId);
  if (state === null) {
    throw new Error(`${officeTypeId} has no fixed state`);
  }
  return state;
}

describe('fixedStateOf', () => {
  it.each([
    ['governor', 'no_recorded_votes'],
    ['sheriff', 'no_recorded_votes'],
    ['county-clerk', 'no_recorded_votes'],
    ['school-board', 'documents_only'],
    ['city-council', 'documents_only'],
    ['pension-board', 'documents_only'],
  ] as const)('each fixed type gives its state (%s)', (officeTypeId, state) => {
    expect(fixedStateOf(officeTypeId)).toBe(state);
  });

  it('a type with no fixed state gives null', () => {
    for (const officeTypeId of ['us-house', 'mayor', 'state-education-board']) {
      expect(fixedStateOf(officeTypeId)).toBeNull();
    }
  });

  it('only an office of the kind casts no recorded votes', () => {
    expect(castsNoRecordedVotes('county-treasurer')).toBe(true);
    for (const officeTypeId of ['city-council', 'us-house', 'no-such-office']) {
      expect(castsNoRecordedVotes(officeTypeId)).toBe(false);
    }
  });

  it('an unknown type gives null', () => {
    expect(fixedStateOf('no-such-office')).toBeNull();
    expect(fixedStateOf('toString')).toBeNull();
    expect(fixedStateOf('')).toBeNull();
  });

  it('the constant names 48 types, each once', () => {
    // The set is the reference list's, which the API's suite compares with `office_types`.
    const keys = Object.keys(FIXED_STATE_BY_OFFICE_TYPE);
    expect(keys).toHaveLength(48);
    expect(new Set(keys).size).toBe(keys.length);
    const counts = { no_recorded_votes: 0, documents_only: 0, none: 0 };
    for (const value of Object.values(FIXED_STATE_BY_OFFICE_TYPE)) {
      counts[value ?? 'none'] += 1;
    }
    expect(counts).toEqual({ no_recorded_votes: 19, documents_only: 15, none: 14 });
  });
});
