import { describe, expect, it } from 'vitest';
import {
  extractTxContestedStateRaces,
  normalizeTxCountyContestKey,
  parseAzSchoolContestTerm,
  reconcileAzSchoolCanvassWithCopy,
  reconcileTxContestedCountyCanvass,
  txCandidateNamesMatch,
} from './tx-az-2024-county-canvass.ts';
import type { TxQualifiedCandidate } from './tx-sos-unopposed.ts';
import type { ContestTally } from './types.ts';

function txCandidate(
  county: string,
  office: string,
  name: string,
  overrides: Partial<TxQualifiedCandidate> = {},
): TxQualifiedCandidate {
  return {
    county,
    office,
    name,
    party: 'Republican',
    writeIn: false,
    active: true,
    ...overrides,
  };
}

function makeTally(
  contestName: string,
  candidates: readonly {
    readonly name: string;
    readonly votes: number;
    readonly partyText?: string | null;
  }[],
  overrides: Partial<ContestTally> = {},
): ContestTally {
  return {
    contestName,
    jurisdictionText: null,
    districtText: null,
    partyText: null,
    electionLabel: '2024 General Election',
    magnitude: 1,
    candidates: candidates.map((c) => ({
      name: c.name,
      partyText: c.partyText ?? null,
      votes: c.votes,
      writeIn: false,
    })),
    writeInTotal: 0,
    ...overrides,
  };
}

describe('Texas and Arizona 2024 contested county canvass reconciliation', () => {
  describe('Texas 2024 contested county posts reconciliation', () => {
    it('normalizes county commissioner and local office titles across canvass formats', () => {
      expect(normalizeTxCountyContestKey('County Commissioner, Precinct 1')).toEqual({
        key: 'COUNTY COMMISSIONER PRECINCT 1|regular',
        unexpired: false,
      });
      expect(normalizeTxCountyContestKey('Precinct 3 County Commissioner - 4 Year Term')).toEqual({
        key: 'COUNTY COMMISSIONER PRECINCT 3|regular',
        unexpired: false,
      });
      expect(normalizeTxCountyContestKey('County Commissioner', 'Pct. 1')).toEqual({
        key: 'COUNTY COMMISSIONER PRECINCT 1|regular',
        unexpired: false,
      });
      expect(normalizeTxCountyContestKey('Commissioner, Prec. 3 (Unexpired Term)')).toEqual({
        key: 'COUNTY COMMISSIONER PRECINCT 3|unexpired',
        unexpired: true,
      });
    });

    it('matches state and county candidate names across OCR formatting differences without guessing', () => {
      expect(txCandidateNamesMatch('Jordan A. Rivera', 'RIVERA, JORDAN A')).toBe(true);
      expect(txCandidateNamesMatch('Morgan "Mo" Ellis', 'Morgan Ellis')).toBe(true);
      expect(txCandidateNamesMatch('Casey Nguyen Jr.', 'CASEY NGUYEN')).toBe(true);
      expect(txCandidateNamesMatch('Jordan A. Rivera', 'Jordan B. Rivera')).toBe(false);
      expect(txCandidateNamesMatch('Jordan Rivera', 'Rivera')).toBe(false);
      expect(txCandidateNamesMatch('Jordan Rivera', 'Devon Brooks')).toBe(false);
    });

    it('reconciles contested 2024 commissioner posts when state list and official county canvass agree and skips single-name races', () => {
      const stateCandidates: readonly TxQualifiedCandidate[] = [
        // Contested Precinct 1 (2 ballot candidates)
        txCandidate('Cedar County', 'County Commissioner, Precinct 1', 'Jordan A. Rivera', {
          party: 'Republican',
        }),
        txCandidate('Cedar County', 'County Commissioner, Precinct 1', 'Devon Brooks', {
          party: 'Democratic',
        }),
        // Single-name unopposed Precinct 3 (must be excluded so single-name winners are never duplicated)
        txCandidate('Cedar County', 'County Commissioner, Precinct 3', 'Avery Morales', {
          party: 'Republican',
        }),
        // Contested Sheriff (1 ballot + 1 declared write-in)
        txCandidate('Cedar County', 'Sheriff', 'Taylor Grant', { party: 'Republican' }),
        txCandidate('Cedar County', 'Sheriff', 'Quinn Mercer', { party: null, writeIn: true }),
        // Withdrawn opponent in Tax Assessor-Collector -> single active candidate -> excluded
        txCandidate('Cedar County', 'Tax Assessor-Collector', 'Riley Alvarez', {
          party: 'Republican',
        }),
        txCandidate('Cedar County', 'Tax Assessor-Collector', 'Samira Ortiz', {
          party: 'Democratic',
          active: false,
        }),
      ];

      const extracted = extractTxContestedStateRaces(stateCandidates);
      expect(extracted.skippedSingleNameUnopposed).toBe(2);
      expect(extracted.contested.map((r) => r.office)).toEqual([
        'County Commissioner, Precinct 1',
        'Sheriff',
      ]);

      const countyTallies: readonly ContestTally[] = [
        makeTally(
          'Precinct 1 County Commissioner (4-Year Term)',
          [
            { name: 'RIVERA, JORDAN', votes: 4120 },
            { name: 'BROOKS, DEVON', votes: 3015 },
          ],
          { jurisdictionText: 'Cedar County' },
        ),
        makeTally('County Commissioner, Pct. 3', [{ name: 'AVERY MORALES', votes: 5400 }], {
          jurisdictionText: 'Cedar County',
        }),
        makeTally(
          'County Sheriff',
          [
            { name: 'Taylor Grant', votes: 6100 },
            { name: 'Quinn Mercer', votes: 420 },
          ],
          { jurisdictionText: 'Cedar County' },
        ),
      ];

      const result = reconcileTxContestedCountyCanvass({
        stateCandidates,
        countyTallies,
        certified: true,
      });

      expect(result.skippedSingleNameUnopposed).toBe(2);
      expect(result.tallies).toHaveLength(2);
      expect(result.tallies[0]).toMatchObject({
        contestName: 'County Commissioner, Precinct 1',
        jurisdictionText: 'Cedar County',
        magnitude: 1,
        certifiedWinners: ['Jordan A. Rivera'],
        candidates: [
          { name: 'Jordan A. Rivera', partyText: 'Republican', votes: 4120, isWinner: true },
          { name: 'Devon Brooks', partyText: 'Democratic', votes: 3015, isWinner: false },
        ],
      });
      expect(result.tallies[1]).toMatchObject({
        contestName: 'Sheriff',
        certifiedWinners: ['Taylor Grant'],
      });
      expect(result.rejected).toEqual([
        {
          county: 'Cedar County',
          contestName: 'County Commissioner, Pct. 3',
          reason: 'single_name_unopposed_excluded',
        },
      ]);
    });

    it('rejects scanned county winners not on the state list, ties, write-in upsets, and unofficial files', () => {
      const stateCandidates: readonly TxQualifiedCandidate[] = [
        txCandidate('Cedar County', 'County Commissioner, Precinct 1', 'Jordan Rivera'),
        txCandidate('Cedar County', 'County Commissioner, Precinct 1', 'Devon Brooks', {
          party: 'Democratic',
        }),
        txCandidate('Cedar County', 'County Commissioner, Precinct 3', 'Casey Nguyen'),
        txCandidate('Cedar County', 'County Commissioner, Precinct 3', 'Morgan Ellis', {
          party: 'Democratic',
        }),
      ];

      // OCR garbled winner not on state list + exact tie in Precinct 3
      const badCanvass = reconcileTxContestedCountyCanvass({
        stateCandidates,
        countyTallies: [
          makeTally(
            'County Commissioner, Precinct 1',
            [
              { name: 'Garbled Ocr Name', votes: 2100 },
              { name: 'Devon Brooks', votes: 1900 },
            ],
            { jurisdictionText: 'Cedar County' },
          ),
          makeTally(
            'County Commissioner, Precinct 3',
            [
              { name: 'Casey Nguyen', votes: 1500 },
              { name: 'Morgan Ellis', votes: 1500 },
            ],
            { jurisdictionText: 'Cedar County' },
          ),
        ],
        certified: true,
      });
      expect(badCanvass.tallies).toEqual([]);
      expect(badCanvass.rejected.map((r) => r.reason)).toEqual([
        'winner_not_on_state_list',
        'tie_or_zero_votes',
      ]);

      // Unofficial county file rejected wholesale
      const unofficial = reconcileTxContestedCountyCanvass({
        stateCandidates,
        countyTallies: [
          makeTally(
            'County Commissioner, Precinct 1',
            [
              { name: 'Jordan Rivera', votes: 2100 },
              { name: 'Devon Brooks', votes: 1900 },
            ],
            { jurisdictionText: 'Cedar County' },
          ),
        ],
        certified: false,
      });
      expect(unofficial.tallies).toEqual([]);
      expect(unofficial.rejected).toEqual([
        {
          county: 'Cedar County',
          contestName: 'County Commissioner, Precinct 1',
          reason: 'unofficial_canvass',
        },
      ]);
    });
  });

  describe('Arizona 2024 school board county canvass and OpenElections copy corroboration', () => {
    it('extracts district numbers and separates side-by-side 4-year and 2-year school board contests', () => {
      const fullTerm = parseAzSchoolContestTerm(
        'Board Member - Canyon Unified School District No. 27 (4-Year Term) (Vote for 3)',
        2024,
      );
      expect(fullTerm).toMatchObject({
        districtKey: 'canyon 27',
        districtNumber: '27',
        termKind: 'full_4yr',
        termYears: 4,
        endedBy2026: false,
      });

      const shortTerm = parseAzSchoolContestTerm(
        'Governing Board Member - Canyon USD #27 (2 Year Term)',
        2024,
      );
      expect(shortTerm).toMatchObject({
        districtKey: 'canyon 27',
        districtNumber: '27',
        termKind: 'short_2yr',
        termYears: 2,
        endedBy2026: true,
      });
    });

    it('uses official county canvass as primary, corroborates with OpenElections copy, and rejects copy-only contests', () => {
      // Multi-seat school board (5 candidates for 3 seats, 4-year term) plus side-by-side 2-year seat
      const officialCanvass: readonly ContestTally[] = [
        makeTally(
          'Board Member - Canyon Unified School District No. 27 (4-Year Term)',
          [
            { name: 'Morgan Ellis', votes: 1480 },
            { name: 'Casey Nguyen', votes: 1320 },
            { name: 'Avery Morales', votes: 1190 },
            { name: 'Devon Brooks', votes: 890 },
            { name: 'Taylor Grant', votes: 610 },
          ],
          { jurisdictionText: 'Navajo County', magnitude: 3 },
        ),
        makeTally(
          'Board Member - Canyon Unified School District No. 27 (2-Year Term)',
          [
            { name: 'Quinn Mercer', votes: 1100 },
            { name: 'Riley Alvarez', votes: 950 },
          ],
          { jurisdictionText: 'Navajo County', magnitude: 1 },
        ),
      ];

      // OpenElections copy corroborates the 4-year race AND includes an extra contest not in official canvass
      const openElectionsCopy: readonly ContestTally[] = [
        makeTally(
          'Canyon USD #27 Governing Board - 4 Year Term',
          [
            { name: 'Morgan Ellis', votes: 1480 },
            { name: 'Casey Nguyen', votes: 1320 },
            { name: 'Avery Morales', votes: 1190 },
            { name: 'Devon Brooks', votes: 890 },
            { name: 'Taylor Grant', votes: 610 },
          ],
          { jurisdictionText: 'Navajo County', magnitude: 3 },
        ),
        makeTally(
          'Red Mesa SD #10 Governing Board (4-Year Term)',
          [
            { name: 'Copy Only Candidate', votes: 420 },
            { name: 'Other Copy Candidate', votes: 310 },
          ],
          { jurisdictionText: 'Navajo County', magnitude: 1 },
        ),
      ];

      // Navajo-style packet printing UNOFFICIAL is accepted ONLY with explicit Board of Supervisors adoption proof.
      const reconciled = reconcileAzSchoolCanvassWithCopy({
        officialCanvassTallies: officialCanvass,
        authorityProof: {
          kind: 'board_of_supervisors_adoption',
          adoptedOn: '2024-11-21',
          minutesOrResolutionUrl:
            'https://county.example.invalid/bos/2024-11-21-canvass-minutes.pdf',
        },
        openElectionsCopyTallies: openElectionsCopy,
        electionYear: 2024,
      });

      expect(reconciled.rejectedUnofficialPrimary).toBe(false);
      expect(reconciled.contests).toHaveLength(2);
      expect(reconciled.contests[0]).toMatchObject({
        certified: true,
        corroboration: 'corroborated',
        winners: ['Morgan Ellis', 'Casey Nguyen', 'Avery Morales'],
        metadata: { districtNumber: '27', termKind: 'full_4yr', endedBy2026: false },
      });
      expect(reconciled.contests[1]).toMatchObject({
        certified: true,
        corroboration: 'primary_only',
        winners: ['Quinn Mercer'],
        metadata: { districtNumber: '27', termKind: 'short_2yr', endedBy2026: true },
      });
      // Copy-only contest is strictly rejected and never promoted!
      expect(reconciled.rejectedCopyOnly).toEqual([
        {
          contestName: 'Red Mesa SD #10 Governing Board (4-Year Term)',
          reason: 'copy_only_not_primary',
        },
      ]);

      // Without Board of Supervisors adoption proof, an unofficial_only packet is strictly refused!
      const refusedUnofficial = reconcileAzSchoolCanvassWithCopy({
        officialCanvassTallies: officialCanvass,
        authorityProof: { kind: 'unofficial_only' },
        openElectionsCopyTallies: openElectionsCopy,
      });
      expect(refusedUnofficial.rejectedUnofficialPrimary).toBe(true);
      expect(refusedUnofficial.contests).toEqual([]);
      expect(refusedUnofficial.rejectedCopyOnly).toHaveLength(2);
    });

    it('flags discrepancies when OpenElections copy disagrees with official canvass while keeping official winners primary', () => {
      const reconciled = reconcileAzSchoolCanvassWithCopy({
        officialCanvassTallies: [
          makeTally(
            'Pine Elementary School District No. 12 Governing Board (4-Year Term)',
            [
              { name: 'Jordan Rivera', votes: 540 },
              { name: 'Devon Brooks', votes: 510 },
            ],
            { magnitude: 1 },
          ),
        ],
        authorityProof: { kind: 'official_canvass' },
        openElectionsCopyTallies: [
          makeTally(
            'Pine ESD #12 Governing Board - 4 Year Term',
            [
              { name: 'Devon Brooks', votes: 550 },
              { name: 'Jordan Rivera', votes: 540 },
            ],
            { magnitude: 1 },
          ),
        ],
      });

      expect(reconciled.contests).toHaveLength(1);
      expect(reconciled.contests[0]).toMatchObject({
        certified: true,
        corroboration: 'discrepancy',
        winners: ['Jordan Rivera'],
      });
      expect(reconciled.contests[0]?.discrepancyDetail).toContain('Jordan Rivera');
    });
  });
});
