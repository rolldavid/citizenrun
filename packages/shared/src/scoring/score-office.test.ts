import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import { EaseInputsSchema, type EaseInputKey, type EaseInputRow } from './ease-inputs.ts';
import { EASE_WEIGHTS } from './ease-weights.ts';
import * as fixtures from './score-office.fixtures.ts';
import { scoreOffice, type OfficeScoringInput } from './score-office.ts';
import type { ScoringElection } from './target-election.ts';
import type { ScoringResult } from './votes.ts';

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
        const scores = scoreOffice(expected.input, EASE_WEIGHTS, expected.now);
        const rows = scores.easeInputs;
        expect(rows?.map((r) => r.key)).toEqual(KEYS);
        expected.rows.forEach((cell, i) => {
          const r = rows?.[i];
          expect(r?.known).toBe(cell !== null);
          if (cell === null) {
            expect(r?.value).toBeNull();
            expect(r?.contribution).toBe(0);
          } else {
            expectNear(r?.value, cell[0]);
            expectNear(r?.contribution, cell[1]);
          }
        });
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
        EASE_WEIGHTS,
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
          EASE_WEIGHTS,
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
        });
      }
      // The same input as any other office type is scored for Ease and votes to win.
      const other = scoreOffice(
        { ...president, officeTypeId: 'governor' },
        EASE_WEIGHTS,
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
        EASE_WEIGHTS,
        fixtures.fixtureNowE1,
      );
      expect(scores).toMatchObject({ nextElectionId: null, ease: null, votesToWin: null });
    });
  });

  it('a district with no adults gives no votes to win and a finite Ease', async () => {
    await eachZone(() => {
      const scores = scoreOffice(
        { ...fixtures.fixtureOfficeE4, results: [], population18: 0 },
        EASE_WEIGHTS,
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
          EASE_WEIGHTS,
          fixtures.fixtureNowE3,
        ),
      ).toEqual(scoreOffice(fixtures.fixtureOfficeE3, EASE_WEIGHTS, fixtures.fixtureNowE3));
    });
  });

  it('the primary decides a partisan office with lean 17', async () => {
    await eachZone(() => {
      const scores = scoreOffice(PARTISAN, EASE_WEIGHTS, fixtures.fixtureNowE3);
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
        EASE_WEIGHTS,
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
        EASE_WEIGHTS,
        fixtures.fixtureNowE3,
      );
      expect(scores.decidedIn).toBe('general');
      expect(scores.scoredElectionId).toBe('general');
      expect(rowOf(scores.easeInputs, 'lean').note).toBeUndefined();
    });
  });

  it('the deadline proof is the one given', async () => {
    await eachZone(() => {
      const scores = scoreOffice(fixtures.fixtureOfficeE3, EASE_WEIGHTS, fixtures.fixtureNowE3);
      const r = rowOf(scores.easeInputs, 'deadline_pressure');
      expect(r.source_url).toBe('https://example.test/fixture-deadline');
      expect(r.checked_at).toBe('2027-01-04T00:00:00.000Z');
    });
  });

  it('a vacancy carries its proof', async () => {
    await eachZone(() => {
      const e11 = rowOf(
        scoreOffice(fixtures.fixtureOfficeE11, EASE_WEIGHTS, fixtures.fixtureNowE11).easeInputs,
        'open_seat',
      );
      expect(e11.value).toBe(1);
      expect(e11.source_url).toBe('https://example.test/fixture-vacancy');
      expect(e11.checked_at).toBe('2027-01-04T00:00:00.000Z');
      const e4 = rowOf(
        scoreOffice(fixtures.fixtureOfficeE4, EASE_WEIGHTS, fixtures.fixtureNowE4).easeInputs,
        'open_seat',
      );
      expect(e4.value).toBe(1);
      expect(e4.source_url).toBeNull();
      expect(e4.checked_at).toBeNull();
      const e3 = rowOf(
        scoreOffice(fixtures.fixtureOfficeE3, EASE_WEIGHTS, fixtures.fixtureNowE3).easeInputs,
        'open_seat',
      );
      expect(e3.value).toBe(0);
      expect(e3.source_url).toBeNull();
      expect(e3.checked_at).toBeNull();
    });
  });

  it('a closed office reads filing closed on its coming election', async () => {
    await eachZone(() => {
      const scores = scoreOffice(fixtures.fixtureOfficeE5, EASE_WEIGHTS, fixtures.fixtureNowE5);
      const r = rowOf(scores.easeInputs, 'deadline_pressure');
      expect(r).toMatchObject({ known: true, value: 0, note: 'filing_closed' });
    });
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
        EASE_WEIGHTS,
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
      ...EASE_WEIGHTS,
      intercept: 0,
      weights: { ...EASE_WEIGHTS.weights, votes_to_win: 0 },
    };
    const scores = scoreOffice(fixtures.fixtureOfficeE7, flat, fixtures.fixtureNowE7);
    // z = -0.6 × 0.5 = -0.3: 100 / (1 + e^0.3) = 42.56
    expect(scores.ease).toBe(43);
  });
});
