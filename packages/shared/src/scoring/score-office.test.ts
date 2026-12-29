import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import {
  EASE_INPUT_KEYS,
  EaseInputsSchema,
  type EaseInputKey,
  type EaseInputRow,
} from './ease-inputs.ts';
import { LAUNCH_EASE_WEIGHTS } from '../testing/launch-ease-weights.ts';
import * as fixtures from './score-office.fixtures.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { impact } from './impact.ts';
import { opportunity } from './opportunity.ts';
import { overall } from './overall.ts';
import { scoreOffice, type OfficeScoringInput } from './score-office.ts';
import type { ScoringElection } from './target-election.ts';
import type { ScoringResult } from './votes.ts';
import { VOTES_MODEL_CODES, votesModelEstimate } from './votes-model.ts';
import { compileVotesModels } from './votes-model-compile.ts';
import { leafVotesModels, votesModelFile } from './votes-model.fixtures.ts';

function expectNear(actual: number | null | undefined, expected: number): void {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(1e-9);
}

const KEYS: readonly EaseInputKey[] = [
  'votes_to_win',
  'uncontested',
  'open_seat',
  'margin_pct',
  'incumbent_cash',
  'ballot_cost',
  'deadline_pressure',
  'lean',
];

/** A row's value and contribution, or null when the row is not known. */
type Cell = [value: number, contribution: number] | null;

type Expected = {
  input: OfficeScoringInput;
  now: Date;
  /** The eight rows in key order. */
  rows: readonly [Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell];
  z: number;
  ease: number;
  confidence: 'high' | 'medium' | 'low';
  votes: [number, number | null, number | null, boolean] | null;
  nextElectionId: string | null;
  nextFilingDeadline: string | null;
  effort: [hours: number, cents: number] | null;
  entrenched: boolean | null;
};

// Values and contributions are the hand-worked Ease fixtures (L-score-office).
const CASES: Readonly<Record<string, Expected>> = {
  E1: {
    input: fixtures.fixtureOfficeE1,
    now: fixtures.fixtureNowE1,
    rows: [null, null, null, null, null, null, null, null],
    z: 1.2,
    ease: 77,
    confidence: 'low',
    votes: null,
    nextElectionId: 'g',
    nextFilingDeadline: null,
    effort: null,
    entrenched: null,
  },
  E2: {
    input: fixtures.fixtureOfficeE2,
    now: fixtures.fixtureNowE2,
    rows: [[2_101, -0.3546686576], [1, 0.8], null, null, null, null, null, null],
    z: 1.6453313423534521,
    ease: 84,
    confidence: 'low',
    votes: [2_101, 1_051, 3_152, true],
    nextElectionId: 'g',
    nextFilingDeadline: null,
    effort: [546, 252_120],
    entrenched: null,
  },
  E3: {
    input: fixtures.fixtureOfficeE3,
    now: fixtures.fixtureNowE3,
    rows: [
      [4_523, -0.7209692465],
      [0, 0],
      [0, 0],
      [8, 0.3666666667],
      [12_500_000, -0.3397942325],
      [0.75, -0.375],
      [0.5, -0.3],
      null,
    ],
    z: -0.16909681234384455,
    ease: 46,
    confidence: 'high',
    votes: [4_523, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-12-05',
    effort: [1_151, 692_760],
    entrenched: false,
  },
  E4: {
    input: fixtures.fixtureOfficeE4,
    now: fixtures.fixtureNowE4,
    rows: [
      [212, 0.741030553],
      [0.5, 0.4],
      [1, 0.7],
      [40, 0],
      [0, 0],
      [0.0125, -0.00625],
      [1, -0.6],
      null,
    ],
    z: 2.4347805529783737,
    ease: 92,
    confidence: 'high',
    votes: [212, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-07-10',
    effort: [73, 27_940],
    entrenched: false,
  },
  E5: {
    input: fixtures.fixtureOfficeE5,
    now: fixtures.fixtureNowE5,
    rows: [[1_320, -0.1326313243], [1, 0.8], [0, 0], null, null, [0.025, -0.0125], [0, 0], null],
    z: 1.8548686756735648,
    ease: 86,
    confidence: 'low',
    votes: [1_320, 660, 1_980, true],
    nextElectionId: null,
    nextFilingDeadline: null,
    effort: [350, 163_400],
    entrenched: null,
  },
  E6: {
    input: fixtures.fixtureOfficeE6,
    now: fixtures.fixtureNowE6,
    rows: [
      [1_185_800, -3.3814125906],
      [0, 0],
      [0, 0],
      [2.5, 0.4583333333],
      [800_000_000, -0.4],
      [1, -0.5],
      [0, 0],
      null,
    ],
    z: -2.6230792572765065,
    ease: 7,
    confidence: 'high',
    votes: [1_185_800, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-11-07',
    effort: [296_470, 143_340_000],
    entrenched: false,
  },
  E7: {
    input: fixtures.fixtureOfficeE7,
    now: fixtures.fixtureNowE7,
    rows: [[1_000, 0], null, null, null, null, null, [0.5, -0.3], null],
    z: 0.9,
    ease: 71,
    confidence: 'medium',
    votes: [1_000, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-11-29',
    effort: [270, 120_000],
    entrenched: null,
  },
  E8: {
    input: fixtures.fixtureOfficeE8,
    now: fixtures.fixtureNowE8,
    rows: [[1_000, 0], null, null, null, null, null, [0.5, -0.3], null],
    z: 0.9,
    ease: 71,
    confidence: 'medium',
    votes: [1_000, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-12-14',
    effort: [270, 120_000],
    entrenched: null,
  },
  E9: {
    input: fixtures.fixtureOfficeE9,
    now: fixtures.fixtureNowE9,
    rows: [[1_000, 0], null, null, null, null, null, [0, 0], null],
    z: 1.2,
    ease: 77,
    confidence: 'medium',
    votes: [1_000, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-12-15',
    effort: [270, 120_000],
    entrenched: null,
  },
  E10: {
    input: fixtures.fixtureOfficeE10,
    now: fixtures.fixtureNowE10,
    rows: [[4_125, -0.6769663482], null, null, null, null, [0.125, -0.0625], null, null],
    z: 0.4605336518254618,
    ease: 61,
    confidence: 'low',
    votes: [4_125, 2_063, 6_188, true],
    nextElectionId: 'g',
    nextFilingDeadline: null,
    effort: [1_052, 495_000],
    entrenched: null,
  },
  E11: {
    input: fixtures.fixtureOfficeE11,
    now: fixtures.fixtureNowE11,
    rows: [[660, 0.1985016709], [1, 0.8], [1, 0.7], null, null, null, [1, -0.6], null],
    z: 2.2985016709039443,
    ease: 91,
    confidence: 'medium',
    votes: [660, null, null, false],
    nextElectionId: 'g',
    nextFilingDeadline: '2027-11-15',
    effort: [185, 79_200],
    entrenched: null,
  },
};

function rowOf(rows: readonly EaseInputRow[] | null, key: EaseInputKey): EaseInputRow {
  const found = rows?.find((r) => r.key === key);
  if (found === undefined) {
    throw new Error(`no ${key} row`);
  }
  return found;
}

describe('scoreOffice, the Ease fixtures', () => {
  for (const [id, expected] of Object.entries(CASES)) {
    it(`fixture ${id}`, async () => {
      await eachZone(() => {
        const scores = scoreOffice(expected.input, LAUNCH_EASE_WEIGHTS, expected.now);
        const rows = scores.easeInputs;
        expect(rows?.map((r) => r.key)).toEqual([...EASE_INPUT_KEYS]);
        expected.rows.forEach((cell, i) => {
          const key = KEYS[i];
          const r = key === undefined ? undefined : rows?.find((found) => found.key === key);
          expect(r?.known).toBe(cell !== null);
          if (cell === null) {
            expect(r?.value).toBeNull();
            expect(r?.contribution).toBe(0);
          } else {
            expectNear(r?.value, cell[0]);
            expectNear(r?.contribution, cell[1]);
          }
        });
        // No benchmark: cash_advantage is not known, and the turnout row adds nothing (D-943, D-949).
        expect(rowOf(rows, 'cash_advantage')).toMatchObject({ known: false, contribution: 0 });
        const turnout = rowOf(rows, 'turnout');
        expect(turnout.contribution).toBe(0);
        expect(turnout.known).toBe(scores.votesEstimated === true);
        if (turnout.known) {
          expect(turnout.note).toBe('turnout_table');
          expect(turnout.source_url).toBeNull();
        }
        const z = 1.2 + (rows ?? []).reduce((sum, r) => sum + r.contribution, 0);
        expectNear(z, expected.z);
        expect(scores.ease).toBe(expected.ease);
        expect(scores.easeConfidence).toBe(expected.confidence);
        if (expected.votes === null) {
          expect(scores.votesToWin).toBeNull();
          expect(scores.votesLow).toBeNull();
          expect(scores.votesHigh).toBeNull();
          expect(scores.votesEstimated).toBeNull();
        } else {
          expect([
            scores.votesToWin,
            scores.votesLow,
            scores.votesHigh,
            scores.votesEstimated,
          ]).toEqual(expected.votes);
        }
        expect(scores.nextElectionId).toBe(expected.nextElectionId);
        expect(scores.nextFilingDeadline).toBe(expected.nextFilingDeadline);
        expect(scores.scoredElectionId).toBe('g');
        expectNear(scores.scale, 0.75);
        expect(scores.pivot).toBe(1);
        expect(scores.termFactor).toBe(1);
        expectNear(scores.rankBase, (0.75 * expected.ease) / 100);
        expect(
          scores.effort === null ? null : [scores.effort.hours, scores.effort.dollars],
        ).toEqual(expected.effort);
        expect(scores.entrenched).toBe(expected.entrenched);
        expect(scores.decidedIn).toBe('general');
      });
    });
  }
});

const DEM_PRIMARY: ScoringElection = {
  id: 'p-dem',
  electionDate: '2028-03-07',
  kind: 'primary',
  party: 'democratic',
  filingOpens: '2027-11-01',
  filingDeadline: '2027-12-13',
  filingDeadlineTime: null,
  turnoutClass: 'primary',
};
const REP_PRIMARY: ScoringElection = { ...DEM_PRIMARY, id: 'p-rep', party: 'republican' };
const GENERAL: ScoringElection = {
  ...DEM_PRIMARY,
  id: 'general',
  electionDate: '2028-11-07',
  kind: 'general',
  party: null,
  filingDeadline: '2028-06-30',
  turnoutClass: 'presidential_general',
};

function stageResult(
  id: string,
  kind: 'primary' | 'general',
  party: string | null,
  winnerVotes: number,
): ScoringResult {
  return {
    id,
    electionDate: kind === 'primary' ? '2024-03-05' : '2024-11-05',
    kind,
    party,
    turnoutClass: kind === 'primary' ? 'primary' : 'presidential_general',
    totalVotes: winnerVotes * 2,
    winnerVotes,
    marginVotes: winnerVotes / 10,
    contested: true,
    hadOpponent: true,
    certified: true,
    sourceUrl: `https://example.test/fixture-result-${id}`,
    checkedAt: '2027-01-04T00:00:00.000Z',
  };
}

const PARTISAN: OfficeScoringInput = {
  ...fixtures.fixtureOfficeE3,
  partisan: true,
  leanPoints: 17.0,
  leanBasis: 'precinct',
  elections: [DEM_PRIMARY, REP_PRIMARY, GENERAL],
  results: [
    stageResult('dem-2024', 'primary', 'democratic', 3_000),
    stageResult('rep-2024', 'primary', 'republican', 5_000),
    stageResult('general-2024', 'general', null, 20_000),
  ],
};

describe('scoreOffice', () => {
  it('no election to score leaves Ease not known', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        { ...fixtures.fixtureOfficeE3, elections: [] },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      expect(scores).toMatchObject({
        ease: null,
        easeInputs: null,
        easeConfidence: null,
        entrenched: null,
        effort: null,
        rankBase: null,
        votesToWin: null,
        votesLow: null,
        votesHigh: null,
        votesEstimated: null,
        nextElectionId: null,
        nextFilingDeadline: null,
        scoredElectionId: null,
      });
      expectNear(scores.scale, 0.75);
      expect(scores.pivot).toBe(1);
      expect(scores.termFactor).toBe(1);
    });
  });

  it('an office of one person takes the full pivot only when its seats are known', () => {
    const court: OfficeScoringInput = {
      ...fixtures.fixtureOfficeE1,
      officeTypeId: 'justice-of-the-peace',
      bodySize: null,
      seatsUpNext: null,
      seats: 1,
    };
    const pivotOf = (input: OfficeScoringInput) =>
      scoreOffice(input, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE1).pivot;
    expect(pivotOf(court)).toBe(1);
    expect(pivotOf({ ...court, seats: 3 })).toBe(1);
    // A number an admin stated on a placeholder is known.
    expect(pivotOf({ ...court, placeholder: true })).toBe(1);
    expect(pivotOf({ ...court, placeholder: true, seatsKnown: false })).toBe(0.75);
    expect(pivotOf({ ...court, seatsKnown: false })).toBe(0.75);
    const officer = { ...court, officeTypeId: 'township-officer' };
    expect(pivotOf(officer)).toBe(1);
    expect(pivotOf({ ...officer, seats: 3 })).toBe(0.75);
  });

  it('a us-president office gets Impact and null votes to win, Ease and rank', async () => {
    // Fixture E3 has every Ease input known; the national branch must still drop them all.
    const president: OfficeScoringInput = {
      ...fixtures.fixtureOfficeE3,
      officeTypeId: 'us-president',
      partisan: null,
      bodySize: 1,
      districtPopulation: 331_449_281,
      zone: null,
      elections: [
        {
          id: 'general-2028',
          electionDate: '2028-11-07',
          kind: 'general',
          party: null,
          filingOpens: null,
          filingDeadline: null,
          filingDeadlineTime: null,
          turnoutClass: 'presidential_general',
        },
      ],
    };
    await eachZone(() => {
      for (const officeTypeId of ['us-president', 'us-vice-president']) {
        const scores = scoreOffice(
          { ...president, officeTypeId },
          LAUNCH_EASE_WEIGHTS,
          fixtures.fixtureNowE3,
        );
        expect(scores).toEqual({
          scale: 1,
          pivot: 1,
          termFactor: 1,
          ease: null,
          easeInputs: null,
          easeConfidence: null,
          entrenched: null,
          decidedIn: null,
          votesToWin: null,
          votesLow: null,
          votesHigh: null,
          votesEstimated: null,
          effort: null,
          rankBase: null,
          nextElectionId: 'general-2028',
          nextFilingDeadline: null,
          scoredElectionId: null,
          retentionOnly: false,
          paySortCents: null,
          paySortBasis: null,
          termPayCents: null,
          effectiveHourlyCents: null,
          payFactor: 0.6,
          relevanceBasis: 'default',
          confidenceFactor: 0.85,
          overallBase: null,
        });
      }
      // The same input as any other office type is scored for Ease and votes to win.
      const other = scoreOffice(
        { ...president, officeTypeId: 'governor' },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      expect(other.ease).not.toBeNull();
      expect(other.votesToWin).not.toBeNull();
      expect(other.rankBase).not.toBeNull();
    });
  });

  it('a national office past its election has no next election', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        {
          ...fixtures.fixtureOfficeE1,
          officeTypeId: 'us-vice-president',
          elections: [
            {
              id: 'general-2024',
              electionDate: '2024-11-05',
              kind: 'general',
              party: null,
              filingOpens: null,
              filingDeadline: null,
              filingDeadlineTime: null,
              turnoutClass: 'presidential_general',
            },
          ],
        },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE1,
      );
      expect(scores).toMatchObject({ nextElectionId: null, ease: null, votesToWin: null });
    });
  });

  it('a district with no adults gives no votes to win and a finite Ease', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        { ...fixtures.fixtureOfficeE4, results: [], population18: 0 },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE4,
      );
      expect(scores).toMatchObject({ votesToWin: null, votesLow: null, votesHigh: null });
      expect(scores.ease).not.toBeNull();
      expect(scores.ease).toBeLessThan(100);
      expect(EaseInputsSchema.safeParse(scores.easeInputs).success).toBe(true);
      const votes = (scores.easeInputs ?? []).find((r) => r.key === 'votes_to_win');
      expect(votes).toMatchObject({ known: false, contribution: 0 });
    });
  });

  it('a placeholder is scored like any office', async () => {
    await eachZone(() => {
      expect(
        scoreOffice(
          { ...fixtures.fixtureOfficeE3, placeholder: true },
          LAUNCH_EASE_WEIGHTS,
          fixtures.fixtureNowE3,
        ),
      ).toEqual(scoreOffice(fixtures.fixtureOfficeE3, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE3));
    });
  });

  it('the primary decides a partisan office with lean 17', async () => {
    await eachZone(() => {
      const scores = scoreOffice(PARTISAN, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE3);
      expect(scores.decidedIn).toBe('primary');
      expect(scores.scoredElectionId).toBe('p-dem');
      // ceil(3,000 × 35 × 110 / (35 × 100)): the Democratic primary's result only.
      expect(scores.votesToWin).toBe(3_300);
      expect(rowOf(scores.easeInputs, 'votes_to_win').source_url).toBe(
        'https://example.test/fixture-result-dem-2024',
      );
      expect(rowOf(scores.easeInputs, 'margin_pct').source_url).toBe(
        'https://example.test/fixture-result-dem-2024',
      );
      const lean = rowOf(scores.easeInputs, 'lean');
      expect(lean.value).toBe(17);
      expect(lean.contribution).toBe(0);
      expect(lean.note).toBe('primary_decides');
    });
  });

  it('a county lean keeps the approximate note', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        { ...PARTISAN, leanBasis: 'county' },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      expect(scores.decidedIn).toBe('primary');
      expect(rowOf(scores.easeInputs, 'lean').note).toBe('lean_approximate');
    });
  });

  it('a lean below 15 points is decided in the general', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        { ...PARTISAN, leanPoints: 14.49 },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      expect(scores.decidedIn).toBe('general');
      expect(scores.scoredElectionId).toBe('general');
      expect(rowOf(scores.easeInputs, 'lean').note).toBeUndefined();
    });
  });

  it('the deadline proof is the one given', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        fixtures.fixtureOfficeE3,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      const r = rowOf(scores.easeInputs, 'deadline_pressure');
      expect(r.source_url).toBe('https://example.test/fixture-deadline');
      expect(r.checked_at).toBe('2027-01-04T00:00:00.000Z');
    });
  });

  it('a vacancy carries its proof', async () => {
    await eachZone(() => {
      const e11 = rowOf(
        scoreOffice(fixtures.fixtureOfficeE11, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE11)
          .easeInputs,
        'open_seat',
      );
      expect(e11.value).toBe(1);
      expect(e11.source_url).toBe('https://example.test/fixture-vacancy');
      expect(e11.checked_at).toBe('2027-01-04T00:00:00.000Z');
      const e4 = rowOf(
        scoreOffice(fixtures.fixtureOfficeE4, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE4)
          .easeInputs,
        'open_seat',
      );
      expect(e4.value).toBe(1);
      expect(e4.source_url).toBeNull();
      expect(e4.checked_at).toBeNull();
      const e3 = rowOf(
        scoreOffice(fixtures.fixtureOfficeE3, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE3)
          .easeInputs,
        'open_seat',
      );
      expect(e3.value).toBe(0);
      expect(e3.source_url).toBeNull();
      expect(e3.checked_at).toBeNull();
    });
  });

  it('a holder of an office whose number of seats is not known is not taken to be up next', async () => {
    await eachZone(() => {
      const score = (seatsKnown: boolean) =>
        scoreOffice(
          { ...fixtures.fixtureOfficeE3, seats: 1, bodySize: null, seatsKnown },
          LAUNCH_EASE_WEIGHTS,
          fixtures.fixtureNowE3,
        );
      const known = score(true);
      expect(rowOf(known.easeInputs, 'open_seat').value).toBe(0);
      expect(rowOf(known.easeInputs, 'incumbent_cash').value).not.toBeNull();
      const unknown = score(false);
      expect(rowOf(unknown.easeInputs, 'open_seat').value).toBeNull();
      expect(rowOf(unknown.easeInputs, 'incumbent_cash').value).toBeNull();
    });
  });

  it('a closed office reads filing closed on its coming election', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        fixtures.fixtureOfficeE5,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE5,
      );
      const r = rowOf(scores.easeInputs, 'deadline_pressure');
      expect(r).toMatchObject({ known: true, value: 0, note: 'filing_closed' });
    });
  });

  it('a closing day two sources differ on is not stored as next, and moves no other value', () => {
    const score = (closingDisputed: boolean) =>
      scoreOffice(
        { ...fixtures.fixtureOfficeE1, elections: [{ ...GENERAL, closingDisputed }] },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE1,
      );
    const sure = score(false);
    expect(sure).toMatchObject({ nextElectionId: 'general', nextFilingDeadline: '2028-06-30' });
    expect(score(true)).toEqual({ ...sure, nextFilingDeadline: null });
  });

  it('a closed office whose coming election has no deadline still reads filing closed', async () => {
    await eachZone(() => {
      const passed: ScoringElection = {
        ...GENERAL,
        id: 'passed',
        electionDate: '2027-11-02',
        filingDeadline: '2027-08-16',
      };
      const runoff: ScoringElection = {
        ...GENERAL,
        id: 'runoff',
        electionDate: '2027-12-14',
        kind: 'general_runoff',
        filingOpens: null,
        filingDeadline: null,
        turnoutClass: 'runoff',
      };
      const scores = scoreOffice(
        { ...fixtures.fixtureOfficeE1, elections: [passed, runoff] },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE1,
      );
      expect(scores.nextElectionId).toBeNull();
      expect(scores.scoredElectionId).toBe('runoff');
      expect(rowOf(scores.easeInputs, 'deadline_pressure')).toMatchObject({
        known: true,
        value: 0,
        note: 'filing_closed',
      });
    });
  });

  it('the result does not depend on the weights module when others are passed', () => {
    const flat = {
      ...LAUNCH_EASE_WEIGHTS,
      intercept: 0,
      weights: { ...LAUNCH_EASE_WEIGHTS.weights, votes_to_win: 0 },
    };
    const scores = scoreOffice(fixtures.fixtureOfficeE7, flat, fixtures.fixtureNowE7);
    // z = -0.6 × 0.5 = -0.3: 100 / (1 + e^0.3) = 42.56
    expect(scores.ease).toBe(43);
  });
});

type VRow = {
  input: OfficeScoringInput;
  votes: [number, number | null, number | null, boolean];
  /** The turnout row: value and note, or null when not known. */
  turnout: [number, 'turnout_registered' | 'turnout_adults' | 'turnout_table'] | null;
};

const V_ROWS: Readonly<Record<string, VRow>> = {
  'V16 a measured rate over registered voters': {
    input: fixtures.fixtureOfficeV16,
    votes: [3036, 1518, 4554, true],
    turnout: [1_840, 'turnout_registered'],
  },
  'V17 no registered count falls to the table share': {
    input: fixtures.fixtureOfficeV17,
    votes: [2200, 1100, 3300, true],
    turnout: [1_000, 'turnout_table'],
  },
  'V18 a measured rate over adults': {
    input: fixtures.fixtureOfficeV18,
    votes: [1716, 858, 2574, true],
    turnout: [2_600, 'turnout_adults'],
  },
  'V19 a measured rate of another class is not used': {
    input: fixtures.fixtureOfficeV19,
    votes: [1320, 660, 1980, true],
    turnout: [2_000, 'turnout_table'],
  },
  'V20 a past result wins over a measured rate': {
    input: fixtures.fixtureOfficeV20,
    votes: [4523, null, null, false],
    turnout: null,
  },
  'V21 registered voters on approximate geometry': {
    input: fixtures.fixtureOfficeV21,
    votes: [880, 440, 1320, true],
    turnout: [2_000, 'turnout_registered'],
  },
};

describe('scoreOffice, votes to win from a measured turnout', () => {
  for (const [name, row] of Object.entries(V_ROWS)) {
    it(name, async () => {
      await eachZone(() => {
        const scores = scoreOffice(row.input, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowV);
        expect([
          scores.votesToWin,
          scores.votesLow,
          scores.votesHigh,
          scores.votesEstimated,
        ]).toEqual(row.votes);
        const turnout = rowOf(scores.easeInputs, 'turnout');
        expect(turnout.contribution).toBe(0);
        if (row.turnout === null) {
          expect(turnout.known).toBe(false);
          return;
        }
        expect(turnout).toMatchObject({ known: true, value: row.turnout[0], note: row.turnout[1] });
        const measured = row.turnout[1] !== 'turnout_table';
        expect(turnout.source_url).toBe(measured ? 'https://example.test/fixture-turnout' : null);
        expect(turnout.checked_at).toBe(measured ? '2027-01-04T00:00:00.000Z' : null);
        expect(rowOf(scores.easeInputs, 'votes_to_win').note).toBe('votes_estimated');
      });
    });
  }
});

describe('scoreOffice, retention elections', () => {
  it('row 9: a retention-only office has no target and retention_only', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        fixtures.fixtureOfficeRetention9,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowRetention,
      );
      expect(scores).toMatchObject({
        retentionOnly: true,
        nextElectionId: null,
        scoredElectionId: null,
        ease: null,
        easeConfidence: null,
        votesToWin: null,
        rankBase: null,
        overallBase: null,
      });
      expect(scores.easeInputs?.map((r) => r.key)).toEqual([...EASE_INPUT_KEYS]);
      expect(scores.easeInputs?.every((r) => !r.known)).toBe(true);
      expect(rowOf(scores.easeInputs, 'votes_to_win').note).toBe('retention_only');
      expect(EaseInputsSchema.safeParse(scores.easeInputs).success).toBe(true);
    });
  });

  it('row 10: a later general is scored', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        fixtures.fixtureOfficeRetention10,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowRetention,
      );
      expect(scores).toMatchObject({
        retentionOnly: false,
        nextElectionId: 'e13',
        nextFilingDeadline: '2028-08-01',
        scoredElectionId: 'e13',
      });
      expect(scores.ease).not.toBeNull();
      // 30,000 adults at the presidential share: 30000 × 55 × 5500 / 10^6 = 9075.
      expect(scores.votesToWin).toBe(9_075);
    });
  });
});

type RRow = {
  input: OfficeScoringInput;
  now: Date;
  /** The Opportunity row's Impact; null for no Impact. */
  impact: number | null;
  ease: number | null;
  payFactor: number;
  paySort: [number | null, 'annual' | 'up_to' | null];
  basis: 'quoted' | 'record_activity' | 'default';
  overall: number | null;
  shown: number | null;
};

const R_ROWS: Readonly<Record<string, RRow>> = {
  'R1 a high Opportunity, well paid, quoted': {
    input: fixtures.fixtureOfficeR1,
    now: fixtures.fixtureNowR1,
    impact: 72.0,
    ease: 84,
    payFactor: 0.9942954106857487,
    paySort: [17_400_000, 'annual'],
    basis: 'quoted',
    overall: 60.134986438274076,
    shown: 60,
  },
  'R2 well paid on the default map': {
    input: fixtures.fixtureOfficeR2,
    now: fixtures.fixtureNowR2,
    impact: 75.73333333333333,
    ease: 46,
    payFactor: 0.9455547707284595,
    paySort: [5_294_100, 'annual'],
    basis: 'default',
    overall: 27.999515722872278,
    shown: 28,
  },
  'R3 pay not known on the default map': {
    input: fixtures.fixtureOfficeR3,
    now: fixtures.fixtureNowR3,
    impact: 26.249999999999993,
    ease: 77,
    payFactor: 0.6,
    paySort: [null, null],
    basis: 'default',
    overall: 10.308374999999996,
    shown: 10,
  },
  'R4 a stipend, quoted': {
    input: fixtures.fixtureOfficeR4,
    now: fixtures.fixtureNowR4,
    impact: 68.67129629629629,
    ease: 61,
    payFactor: 0.8909273078257571,
    paySort: [1_395_100, 'annual'],
    basis: 'quoted',
    overall: 37.32049121184013,
    shown: 37,
  },
  'R5 an unpaid seat, quoted': {
    input: fixtures.fixtureOfficeR5,
    now: fixtures.fixtureNowR5,
    impact: 50.50139045771098,
    ease: 50,
    payFactor: 0.5,
    paySort: [0, 'annual'],
    basis: 'quoted',
    overall: 12.625347614427746,
    shown: 13,
  },
  'R6 the reference pay on the default map': {
    input: fixtures.fixtureOfficeR6,
    now: fixtures.fixtureNowR6,
    impact: 100,
    ease: 7,
    payFactor: 1,
    paySort: [25_000_000, 'annual'],
    basis: 'default',
    overall: 5.95,
    shown: 6,
  },
  'R7 a stipend, the body voting on the issues': {
    input: fixtures.fixtureOfficeR7,
    now: fixtures.fixtureNowR7,
    impact: 50.03688977758865,
    ease: 71,
    payFactor: 0.8638341260065028,
    paySort: [720_000, 'annual'],
    basis: 'record_activity',
    overall: 29.15429995417267,
    shown: 29,
  },
  'R8 no opportunity, no overall': {
    input: fixtures.fixtureOfficeR8,
    now: fixtures.fixtureNowR8,
    impact: null,
    ease: null,
    payFactor: 0.9455547707284595,
    paySort: [5_294_100, 'annual'],
    basis: 'quoted',
    overall: null,
    shown: null,
  },
};

const CONFIDENCE = { quoted: 1.0, record_activity: 0.95, default: 0.85 } as const;

describe('scoreOffice, pay, relevance and the combined rank', () => {
  for (const [name, row] of Object.entries(R_ROWS)) {
    it(name, async () => {
      await eachZone(() => {
        const scores = scoreOffice(row.input, LAUNCH_EASE_WEIGHTS, row.now);
        expect(scores.ease).toBe(row.ease);
        expect(scores.payFactor).toBeCloseTo(row.payFactor, 12);
        expect([scores.paySortCents, scores.paySortBasis]).toEqual(row.paySort);
        expect(scores.relevanceBasis).toBe(row.basis);
        expect(scores.confidenceFactor).toBe(CONFIDENCE[row.basis]);
        const opp = opportunity(row.impact, scores.ease);
        const value = overall(opp, scores.payFactor, scores.confidenceFactor);
        if (row.overall === null) {
          expect(value).toBeNull();
          expect(scores.overallBase).toBeNull();
          return;
        }
        expect(value).toBeCloseTo(row.overall, 12);
        expect(roundHalfAwayFromZero(value ?? Number.NaN)).toBe(row.shown);
        expect(scores.overallBase).toBeCloseTo(
          (scores.rankBase ?? Number.NaN) * scores.payFactor * scores.confidenceFactor,
          15,
        );
      });
    });
  }

  it('overall never exceeds 100 × overall_base for any Impact the office can reach', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        fixtures.fixtureOfficeR1,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowR1,
      );
      const relevance = new Map<string, 1 | 2 | 3>([['public-money', 3]]);
      const best = impact(
        [{ issueId: 'public-money', starred: true }],
        relevance,
        scores.scale,
        scores.pivot,
        scores.termFactor,
      );
      const value = overall(
        opportunity(best, scores.ease),
        scores.payFactor,
        scores.confidenceFactor,
      );
      expect(value).not.toBeNull();
      expect(value ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
        100 * (scores.overallBase ?? 0),
      );
    });
  });

  it('term and hourly pay are of the annual pay, never of an up-to figure', async () => {
    await eachZone(() => {
      const paid = scoreOffice(
        fixtures.fixtureOfficeR2,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowR2,
      );
      // $52,941 a year over a 4-year term and at 20 hours a week (L-pay-derived).
      expect(paid.termPayCents).toBe(21_176_400);
      expect(paid.effectiveHourlyCents).toBe(5_090);
      const upTo = scoreOffice(
        {
          ...fixtures.fixtureOfficeR2,
          payAnnualCents: null,
          payKind: null,
          payMaxAnnualCents: 180_000,
        },
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowR2,
      );
      expect([upTo.paySortCents, upTo.paySortBasis]).toEqual([180_000, 'up_to']);
      expect(upTo.payFactor).toBeCloseTo(0.8070641348872903, 12);
      expect(upTo.termPayCents).toBeNull();
      expect(upTo.effectiveHourlyCents).toBeNull();
    });
  });

  it('pay, relevance and the combined rank never move Ease or the Impact factors', async () => {
    await eachZone(() => {
      const plain = scoreOffice(
        fixtures.fixtureOfficeE2,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE2,
      );
      const ranked = scoreOffice(
        fixtures.fixtureOfficeR1,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowR1,
      );
      expect(ranked.ease).toBe(plain.ease);
      expect(ranked.easeInputs).toEqual(plain.easeInputs);
      expect([ranked.scale, ranked.pivot, ranked.termFactor, ranked.rankBase]).toEqual([
        plain.scale,
        plain.pivot,
        plain.termFactor,
        plain.rankBase,
      ]);
    });
  });

  it('an office with none of the new inputs scores as before, with pay and basis unknown', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        fixtures.fixtureOfficeE3,
        LAUNCH_EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      expect(scores).toMatchObject({
        retentionOnly: false,
        paySortCents: null,
        paySortBasis: null,
        termPayCents: null,
        effectiveHourlyCents: null,
        payFactor: 0.6,
        relevanceBasis: 'default',
        confidenceFactor: 0.85,
      });
      expect(scores.overallBase).toBeCloseTo((scores.rankBase ?? Number.NaN) * 0.6 * 0.85, 15);
    });
  });
});

describe('scoreOffice with the votes models', () => {
  const STATE_A = VOTES_MODEL_CODES.state[3] ?? '';
  const LEAVES = leafVotesModels(0.23, 0.11, 0.41);
  // Fixture Office E2's votes come from an estimate on its population_18 of 38,200.
  const ESTIMATE_OFFICE = fixtures.fixtureOfficeE2;
  const ESTIMATE_NOW = fixtures.fixtureNowE2;

  it('scores an estimate office with the models', async () => {
    await eachZone(() => {
      const table = scoreOffice(ESTIMATE_OFFICE, LAUNCH_EASE_WEIGHTS, ESTIMATE_NOW);
      const scores = scoreOffice(
        { ...ESTIMATE_OFFICE, votesModels: LEAVES },
        LAUNCH_EASE_WEIGHTS,
        ESTIMATE_NOW,
      );
      const expected = votesModelEstimate(LEAVES, 38_200, {});
      expect(table.votesToWin).not.toBe(expected.votesToWin);
      expect([scores.votesToWin, scores.votesLow, scores.votesHigh, scores.votesEstimated]).toEqual(
        [expected.votesToWin, expected.votesLow, expected.votesHigh, true],
      );
      const votesRow = rowOf(scores.easeInputs, 'votes_to_win');
      expect(votesRow.value).toBe(expected.votesToWin);
      expect(votesRow.note).toBe('votes_estimated');
      expect(scores.easeConfidence).toBe('low');
      // No model changes Impact.
      expect(scores.scale).toBe(table.scale);
      expect(scores.pivot).toBe(table.pivot);
      expect(scores.termFactor).toBe(table.termFactor);
    });
  });

  it('the state reaches the model', async () => {
    const stateCode = VOTES_MODEL_CODES.state.indexOf(STATE_A);
    expect(stateCode).toBe(3);
    const models = compileVotesModels({
      point: votesModelFile('point', [
        {
          split_feature: 1,
          decision_type: '==',
          threshold: [stateCode],
          default_left: false,
          missing_type: 'None',
          left_child: { leaf_value: 0.3 },
          right_child: { leaf_value: 0.1 },
        },
      ]),
      q10: votesModelFile('q10', [{ leaf_value: 0.11 }]),
      q90: votesModelFile('q90', [{ leaf_value: 0.41 }]),
    });
    const office: OfficeScoringInput = {
      ...ESTIMATE_OFFICE,
      population18: 12_000,
      electorateCount: null,
      geometryQuality: 'exact',
      votesModels: models,
    };
    await eachZone(() => {
      const listed = scoreOffice({ ...office, state: STATE_A }, LAUNCH_EASE_WEIGHTS, ESTIMATE_NOW);
      expect([listed.votesToWin, listed.votesLow, listed.votesHigh]).toEqual([1980, 726, 2706]);
      const unlisted = scoreOffice({ ...office, state: 'ZZ' }, LAUNCH_EASE_WEIGHTS, ESTIMATE_NOW);
      expect([unlisted.votesToWin, unlisted.votesLow, unlisted.votesHigh]).toEqual([
        660, 660, 2706,
      ]);
    });
  });

  it('a results office ignores the models', async () => {
    await eachZone(() => {
      expect(
        scoreOffice(
          { ...fixtures.fixtureOfficeE3, votesModels: LEAVES },
          LAUNCH_EASE_WEIGHTS,
          fixtures.fixtureNowE3,
        ),
      ).toEqual(scoreOffice(fixtures.fixtureOfficeE3, LAUNCH_EASE_WEIGHTS, fixtures.fixtureNowE3));
    });
  });
});
