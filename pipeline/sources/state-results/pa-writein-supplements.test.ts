import { describe, expect, it } from 'vitest';
import { tallyToResult } from './aggregate.ts';
import {
  applyPaWriteInAwardsToTallies,
  applyTieLotGuard,
  diffBucksWriteInEditions,
  hasUnresolvedVoteTie,
  mergePaContestSupplement,
  normalizeBucksPrecinct,
  normalizeDauphinPrecinct,
  parseBeaverTieLotNotice,
  parseBucksWriteInAwards,
  parseDauphinWriteInAwards,
  parseNorthumberlandWriteInAwards,
  reconcilePaWriteInAwards,
} from './pa-writein-supplements.ts';
import type { ContestTally } from './types.ts';

function sampleTally(overrides: Partial<ContestTally> = {}): ContestTally {
  return {
    contestName: 'NORTHAMPTON TOWNSHIP DISTRICT 17 JUDGE OF ELECTION (Vote for 1)',
    jurisdictionText: 'Bucks',
    districtText: null,
    partyText: null,
    electionLabel: '2025 Municipal Election',
    magnitude: 1,
    candidates: [],
    writeInTotal: 0,
    ...overrides,
  };
}

describe('Pennsylvania partial-supplement overwrite guard (Bucks District 17 pattern)', () => {
  it('updates only the two target contests and never overwrites or erases the full county canvass with zero-vote shells', () => {
    const baseTallies: ContestTally[] = [
      sampleTally({
        contestName: 'NEWTOWN BOROUGH WARD 1 JUDGE OF ELECTION (Vote for 1)',
        candidates: [{ name: 'Alice Mercer', partyText: 'Democratic', votes: 312, writeIn: false }],
        writeInTotal: 4,
      }),
      sampleTally({
        contestName: 'NEWTOWN BOROUGH WARD 1 INSPECTOR OF ELECTION (Vote for 1)',
        candidates: [{ name: 'David Okafor', partyText: 'Republican', votes: 298, writeIn: false }],
        writeInTotal: 3,
      }),
      sampleTally({
        contestName: 'NORTHAMPTON TOWNSHIP DISTRICT 17 JUDGE OF ELECTION (Vote for 1)',
        candidates: [],
        writeInTotal: 0,
      }),
      sampleTally({
        contestName: 'NORTHAMPTON TOWNSHIP DISTRICT 17 INSPECTOR OF ELECTION (Vote for 1)',
        candidates: [],
        writeInTotal: 0,
      }),
      sampleTally({
        contestName: 'HILLTOWN FAIRHILL 2A JUDGE OF ELECTION (Vote for 1)',
        candidates: [
          { name: 'Grace Navarro', partyText: 'Democratic', votes: 410, writeIn: false },
        ],
        writeInTotal: 1,
      }),
    ];

    // Supplement PDF repeats all countywide headings with 0 votes for untouched precincts and
    // populates only the two Northampton Township District 17 contests.
    const supplementTallies: ContestTally[] = [
      sampleTally({
        contestName: 'NEWTOWN BOROUGH WARD 1 JUDGE OF ELECTION (Vote for 1)',
        candidates: [{ name: 'Alice Mercer', partyText: 'Democratic', votes: 0, writeIn: false }],
        writeInTotal: 0,
      }),
      sampleTally({
        contestName: 'NEWTOWN BOROUGH WARD 1 INSPECTOR OF ELECTION (Vote for 1)',
        candidates: [{ name: 'David Okafor', partyText: 'Republican', votes: 0, writeIn: false }],
        writeInTotal: 0,
      }),
      sampleTally({
        contestName: 'NORTHAMPTON TOWNSHIP DISTRICT 17 JUDGE OF ELECTION (Vote for 1)',
        candidates: [
          { name: 'Hannah Sterling', partyText: 'Republican', votes: 187, writeIn: false },
        ],
        writeInTotal: 6,
      }),
      sampleTally({
        contestName: 'NORTHAMPTON TOWNSHIP DISTRICT 17 INSPECTOR OF ELECTION (Vote for 1)',
        candidates: [],
        writeInTotal: 25,
      }),
      sampleTally({
        contestName: 'HILLTOWN FAIRHILL 2A JUDGE OF ELECTION (Vote for 1)',
        candidates: [],
        writeInTotal: 0,
      }),
    ];

    const merged = mergePaContestSupplement(baseTallies, supplementTallies, {
      declaredScope: ['NORTHAMPTON TOWNSHIP DISTRICT 17'],
    });

    expect(merged.tallies).toHaveLength(5);
    expect(merged.updatedKeys).toHaveLength(2);
    expect(merged.preservedBaseCount).toBe(3);
    expect(merged.skippedOutOfScope).toBe(3);
    expect(merged.skippedZeroVoteShells).toBe(0);

    // Unaffected county contests keep their full base votes intact.
    const newtownJudge = merged.tallies.find((t) =>
      t.contestName.includes('NEWTOWN BOROUGH WARD 1 JUDGE'),
    );
    expect(newtownJudge?.candidates[0]?.votes).toBe(312);
    const hilltown = merged.tallies.find((t) => t.contestName.includes('HILLTOWN FAIRHILL 2A'));
    expect(hilltown?.candidates[0]?.votes).toBe(410);

    // Only the two District 17 contests were updated from the supplement.
    const d17Judge = merged.tallies.find((t) =>
      t.contestName.includes('NORTHAMPTON TOWNSHIP DISTRICT 17 JUDGE'),
    );
    expect(d17Judge?.candidates[0]?.name).toBe('Hannah Sterling');
    expect(d17Judge?.candidates[0]?.votes).toBe(187);
    const d17Inspector = merged.tallies.find((t) =>
      t.contestName.includes('NORTHAMPTON TOWNSHIP DISTRICT 17 INSPECTOR'),
    );
    expect(d17Inspector?.writeInTotal).toBe(25);

    // Even WITHOUT an explicit declaredScope, zero-vote template shells still never overwrite base contests.
    const mergedWithoutScope = mergePaContestSupplement(baseTallies, supplementTallies);
    expect(mergedWithoutScope.updatedKeys).toHaveLength(2);
    expect(mergedWithoutScope.skippedZeroVoteShells).toBe(3);
    expect(
      mergedWithoutScope.tallies.find((t) => t.contestName.includes('NEWTOWN BOROUGH WARD 1 JUDGE'))
        ?.candidates[0]?.votes,
    ).toBe(312);
  });
});

describe('Dauphin, Bucks, and Northumberland certified write-in awards', () => {
  it('parses Dauphin off-ballot winners, leaves explicit NO WINNER seats open, and holds same-precinct duplicate awards', () => {
    const dauphinText = [
      'Judge of Election\tHarrisburg 1st Ward 2nd Precinct\tClara Lindholm',
      'Majority Inspector\tHarrisburg 1st Ward 2nd Precinct\tNO WINNER',
      'Minority Inspector\tHarrisburg 1st Ward 2nd Precinct\tInsufficient Votes',
      'Judge of Election\tSwatara Township 9th Precinct\tMarcus Bell',
      'Majority Inspector\tSwatara Township 9th Precinct\tMarcus Bell',
      'Judge of Election\tWest Hanover 4th Precinct\tNadia Kowalski',
    ].join('\n');

    expect(normalizeDauphinPrecinct('Harrisburg 1st Ward 2nd Precinct')).toBe('HARRISBURG 1 2');

    const parsed = parseDauphinWriteInAwards(dauphinText);
    expect(parsed).toHaveLength(6);

    const reconciled = reconcilePaWriteInAwards(parsed, [
      {
        county: 'Dauphin',
        precinctKey: 'HARRISBURG 1 2',
        contestBucket: 'judge',
        ballotNames: [],
        genericWriteInVotes: 14,
      },
      {
        county: 'Dauphin',
        precinctKey: 'HARRISBURG 1 2',
        contestBucket: 'inspector',
        ballotNames: [],
        genericWriteInVotes: 2,
      },
      {
        county: 'Dauphin',
        precinctKey: 'SWATARA 9',
        contestBucket: 'judge',
        ballotNames: [],
        genericWriteInVotes: 9,
      },
      {
        county: 'Dauphin',
        precinctKey: 'SWATARA 9',
        contestBucket: 'inspector',
        ballotNames: [],
        genericWriteInVotes: 7,
      },
      {
        county: 'Dauphin',
        precinctKey: 'WEST HANOVER 4',
        contestBucket: 'judge',
        ballotNames: ['Nadia Kowalski'],
        genericWriteInVotes: 0,
      },
    ]);

    expect(reconciled[0]).toMatchObject({
      precinctKey: 'HARRISBURG 1 2',
      role: 'judge',
      winnerName: 'Clara Lindholm',
      status: 'certified_writein_winner',
    });
    // Explicit NO WINNER and Insufficient Votes stay open with winnerName null.
    expect(reconciled[1]).toMatchObject({
      role: 'majority_inspector',
      winnerName: null,
      status: 'no_winner',
    });
    expect(reconciled[2]).toMatchObject({
      role: 'minority_inspector',
      winnerName: null,
      status: 'no_winner',
    });
    // Same person winning two roles in Swatara 9 is held for conflict review.
    expect(reconciled[3]).toMatchObject({
      status: 'hold_conflict',
      conflictReasons: expect.arrayContaining(['multiple_awards_same_precinct']),
    });
    expect(reconciled[4]).toMatchObject({
      status: 'hold_conflict',
      conflictReasons: expect.arrayContaining(['multiple_awards_same_precinct']),
    });
    // On-ballot match in Dauphin is classified as prior_on_ballot rather than a false off-ballot add.
    expect(reconciled[5]).toMatchObject({
      winnerName: 'Nadia Kowalski',
      status: 'prior_on_ballot',
    });

    // Applying awards onto ContestTallies marks qualified write-in winners and leaves no-winner contests open.
    const tallies: ContestTally[] = [
      sampleTally({
        jurisdictionText: 'Dauphin',
        contestName: 'HARRISBURG 1ST WARD 2ND PRECINCT JUDGE OF ELECTION',
        writeInTotal: 14,
      }),
      sampleTally({
        jurisdictionText: 'Dauphin',
        contestName: 'HARRISBURG 1ST WARD 2ND PRECINCT INSPECTOR OF ELECTION',
        writeInTotal: 2,
      }),
    ];
    const applied = applyPaWriteInAwardsToTallies(tallies, reconciled);
    expect(applied[0]?.certifiedWinners).toEqual(['Clara Lindholm']);
    expect(applied[0]?.holdWinner).toBe(false);
    expect(applied[1]?.certifiedWinners).toBeUndefined();
    expect(applied[1]?.holdWinner).toBe(true);

    // End-to-end compatibility with tallyToResult: no-winner contest emits zero winners.
    const inspectorTally = applied[1];
    if (inspectorTally === undefined) throw new Error('missing applied inspector tally');
    const noWinnerResult = tallyToResult({
      tally: inspectorTally,
      officeSlug: 'pa-dauphin-harrisburg-1-2-inspector',
      officeSeats: 1,
      magnitude: 1,
      electionKey: 'pa-dauphin-harrisburg-1-2-inspector|2025-11-04|general|',
      electionDate: '2025-11-04',
      kind: 'general',
      party: null,
      turnoutClass: 'odd_year_general',
      certified: true,
      sourceUrl: 'https://www.dauphincounty.gov/example.pdf',
      checkedAt: '2026-12-29T00:00:00.000Z',
    });
    expect('skipped' in noWinnerResult).toBe(false);
    if (!('skipped' in noWinnerResult)) {
      expect(noWinnerResult.winner_votes).toBeNull();
      expect((noWinnerResult.candidates ?? []).every((c) => !c.winner)).toBe(true);
    }
  });

  it('parses Bucks one-vote write-in awards, keeps 2A precincts separate from parent 2, and diffs editions', () => {
    expect(normalizeBucksPrecinct('Hilltown Twp Fairhill 2A')).toBe(
      'HILLTOWN TOWNSHIP FAIRHILL 2A',
    );
    expect(normalizeBucksPrecinct('Hilltown Twp Fairhill 2')).toBe('HILLTOWN TOWNSHIP FAIRHILL 2');
    expect(normalizeBucksPrecinct('New Britain Boro West 2A')).toBe('NEW BRITAIN BOROUGH WEST 2A');

    const earlyText = [
      'Hilltown Twp Fairhill 2A\tJudge of Election\tFour Year Term\t1\tOwen Gallagher',
      'Northampton Twp District 17\tMinority Inspector\tFour Year Term\t2\tPriya Subramanian',
      'New Britain Boro West 2\tMajority Inspector\tFour Year Term\t3\tSamuel Brooks',
    ].join('\n');

    const laterText = [
      'Hilltown Twp Fairhill 2A\tJudge of Election\tFour Year Term\t1\tOwen Gallagher',
      'Northampton Twp District 17\tMinority Inspector\tFour Year Term\t2\tPriya Subramanian',
      'New Britain Boro West 2\tMajority Inspector\tFour Year Term\t4\tSamuel Brooks',
      'New Britain Boro West 2A\tJudge of Election\tFour Year Term\t1\tTessa Novak',
    ].join('\n');

    const earlyAwards = parseBucksWriteInAwards(earlyText);
    const laterAwards = parseBucksWriteInAwards(laterText);

    // One-vote awards are accepted cleanly (no artificial >=2 threshold).
    expect(laterAwards[0]).toMatchObject({
      precinctKey: 'HILLTOWN TOWNSHIP FAIRHILL 2A',
      votes: 1,
      winnerName: 'Owen Gallagher',
      status: 'certified_writein_winner',
    });
    expect(laterAwards[3]).toMatchObject({
      precinctKey: 'NEW BRITAIN BOROUGH WEST 2A',
      votes: 1,
      winnerName: 'Tessa Novak',
      status: 'certified_writein_winner',
    });

    const deltas = diffBucksWriteInEditions(earlyAwards, laterAwards);
    expect(deltas.map((d) => [d.precinctKey, d.delta])).toEqual([
      ['HILLTOWN TOWNSHIP FAIRHILL 2A', 'same'],
      ['NEW BRITAIN BOROUGH WEST 2', 'votes_changed'],
      ['NEW BRITAIN BOROUGH WEST 2A', 'added'],
      ['NORTHAMPTON TOWNSHIP DISTRICT 17', 'same'],
    ]);
  });

  it('parses Northumberland write-in awards including Insepctor typo and holds zero-write-in summary contradictions', () => {
    const northText = [
      'Coal Twp. 2\tJudge of Elections\tVictor Alverez',
      'Point Twp. West\tInsepctor of Elections\tWendy Chen',
      'Little Mahanoy Twp.\tJudge of Elections\tXavier Stone',
    ].join('\n');

    const summary = new Map([
      ['COAL TOWNSHIP 2|judge', { genericWriteInVotes: 5, totalVotes: 5 }],
      ['POINT TOWNSHIP WEST|inspector', { genericWriteInVotes: 3, totalVotes: 3 }],
      ['LITTLE MAHANOY TOWNSHIP|judge', { genericWriteInVotes: 0, totalVotes: 95 }],
    ]);

    const awards = parseNorthumberlandWriteInAwards(northText, {
      summaryByPrecinctRole: summary,
    });
    expect(awards).toHaveLength(3);
    expect(awards[0]).toMatchObject({
      precinctKey: 'COAL TOWNSHIP 2',
      role: 'judge',
      winnerName: 'Victor Alverez',
      status: 'certified_writein_winner',
    });
    expect(awards[1]).toMatchObject({
      precinctKey: 'POINT TOWNSHIP WEST',
      role: 'inspector',
      winnerName: 'Wendy Chen',
      status: 'certified_writein_winner',
    });
    // Contradiction: summary shows 95 on-ballot votes and 0 write-ins -> held!
    expect(awards[2]).toMatchObject({
      precinctKey: 'LITTLE MAHANOY TOWNSHIP',
      role: 'judge',
      status: 'hold_conflict',
      conflictReasons: ['inconsistent_summary_no_writein'],
    });
  });
});

describe('Beaver County casting-of-lots tie detection and hold guard', () => {
  it('parses judge and inspector ties (including wrapped precinct codes) and holds contests open until lot resolution', () => {
    const tieNoticeText = [
      'SUPPLEMENTAL NOTICE OF CASTING OF LOTS',
      'Judge of Election – Aliquippa – City of Aliquippa Precinct 2 (Elect 1)',
      'Judge of Election – Brighton – Brighton Township Precinct 1 (Elect 1)',
      'Impacted Precincts with Ties for Inspector of Elections',
      '04-01\t13-\t21-01',
      '49-',
      'BEAVER COUNTY BOARD OF ELECTIONS',
    ].join('\n');

    const labelsByCode = new Map([
      ['04-01', 'Baden Borough 1'],
      ['13-01', 'Conway Borough 1'],
      ['21-01', 'Franklin Township East'],
      ['49-01', 'Shippingport Borough 1'],
    ]);

    const notices = parseBeaverTieLotNotice(tieNoticeText, {
      precinctLabelsByCode: labelsByCode,
    });
    expect(notices).toHaveLength(6);
    expect(notices.every((n) => n.status === 'tie_lot_pending')).toBe(true);
    expect(notices.filter((n) => n.role === 'judge').map((n) => n.precinctLabel)).toEqual([
      'ALIQUIPPA 2',
      'BRIGHTON TOWNSHIP 1',
    ]);
    expect(notices.filter((n) => n.role === 'inspector').map((n) => n.precinctCode)).toEqual([
      '04-01',
      '13-01',
      '21-01',
      '49-01',
    ]);

    const tallies: ContestTally[] = [
      sampleTally({
        jurisdictionText: 'Beaver',
        contestName: 'ALIQUIPPA 2 JUDGE OF ELECTION',
        candidates: [
          { name: 'Liam Porter', partyText: null, votes: 1, writeIn: true },
          { name: 'Maya Foster', partyText: null, votes: 1, writeIn: true },
        ],
      }),
      sampleTally({
        jurisdictionText: 'Beaver',
        contestName: 'BRIGHTON TOWNSHIP 1 JUDGE OF ELECTION',
        candidates: [
          { name: 'Noah Reid', partyText: null, votes: 2, writeIn: true },
          { name: 'Olivia Vance', partyText: null, votes: 2, writeIn: true },
        ],
      }),
      sampleTally({
        jurisdictionText: 'Beaver',
        contestName: 'CONWAY BOROUGH 1 INSPECTOR OF ELECTIONS',
        districtText: '13-01',
        candidates: [
          { name: 'Paul Grant', partyText: null, votes: 1, writeIn: true },
          { name: 'Quinn Walsh', partyText: null, votes: 1, writeIn: true },
        ],
      }),
      sampleTally({
        jurisdictionText: 'Beaver',
        contestName: 'AMBRIDGE BOROUGH 1 JUDGE OF ELECTION',
        candidates: [
          { name: 'Rachel Kim', partyText: 'Democratic', votes: 142, writeIn: false },
          { name: 'Steven Hart', partyText: 'Republican', votes: 98, writeIn: false },
        ],
      }),
    ];

    const firstTally = tallies[0];
    const fourthTally = tallies[3];
    if (firstTally === undefined || fourthTally === undefined) {
      throw new Error('missing Beaver test tallies');
    }
    expect(hasUnresolvedVoteTie(firstTally)).toBe(true);
    expect(hasUnresolvedVoteTie(fourthTally)).toBe(false);

    // Before lot drawing: all three tied contests are held open; clear winner stays unheld.
    const held = applyTieLotGuard(tallies, notices);
    expect(held.pendingTieContests).toHaveLength(3);
    expect(held.resolvedTieContests).toEqual([]);
    expect(held.tallies[0]?.holdWinner).toBe(true);
    expect(held.tallies[0]?.certifiedWinners).toBeUndefined();
    expect(held.tallies[1]?.holdWinner).toBe(true);
    expect(held.tallies[2]?.holdWinner).toBe(true);
    expect(held.tallies[3]?.holdWinner).toBeUndefined();

    // After certified lot drawing resolves Aliquippa 2 only: Aliquippa 2 gets its certified winner
    // while Brighton 1 and Conway 1 stay held open!
    const afterLot = applyTieLotGuard(tallies, notices, [
      {
        county: 'Beaver',
        precinctKey: 'Aliquippa 2',
        role: 'judge',
        winnerName: 'Maya Foster',
      },
    ]);
    expect(afterLot.resolvedTieContests).toEqual(['ALIQUIPPA 2 JUDGE OF ELECTION']);
    expect(afterLot.pendingTieContests).toHaveLength(2);
    expect(afterLot.tallies[0]?.holdWinner).toBe(false);
    expect(afterLot.tallies[0]?.certifiedWinners).toEqual(['Maya Foster']);
    expect(afterLot.tallies[1]?.holdWinner).toBe(true);
    expect(afterLot.tallies[2]?.holdWinner).toBe(true);
  });
});
