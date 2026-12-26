import { describe, expect, it } from 'vitest';
import { tallyToResult } from './aggregate.ts';
import {
  expandJointGovernorTallies,
  hasTicketSeparator,
  isCleanPersonName,
  isJointGovernorTicketContest,
  isStandaloneLieutenantGovernorContest,
  splitJointGovernorTally,
  splitTicketName,
} from './ticket-split.ts';
import type { ContestTally } from './types.ts';

function makeTally(
  contestName: string,
  candidates: readonly {
    readonly name: string;
    readonly partyText?: string | null;
    readonly votes: number;
    readonly writeIn?: boolean;
  }[],
  overrides: Partial<ContestTally> = {},
): ContestTally {
  return {
    contestName,
    jurisdictionText: null,
    districtText: null,
    partyText: null,
    electionLabel: '2026 General Election',
    magnitude: 1,
    candidates: candidates.map((c) => ({
      name: c.name,
      partyText: c.partyText ?? null,
      votes: c.votes,
      writeIn: c.writeIn ?? false,
    })),
    writeInTotal: 120,
    ...overrides,
  };
}

describe('joint governor ticket splitting', () => {
  it('identifies governor and standalone lieutenant governor contest headings', () => {
    expect(isJointGovernorTicketContest('Governor')).toBe(true);
    expect(isJointGovernorTicketContest('Governor and Lieutenant Governor')).toBe(true);
    expect(isJointGovernorTicketContest('Governor / Lt. Governor')).toBe(true);
    expect(isJointGovernorTicketContest('Governor/ Lt. Governor')).toBe(true);
    expect(isJointGovernorTicketContest('For Governor & Lt Governor')).toBe(true);
    expect(isJointGovernorTicketContest('Governor of New York')).toBe(true);

    expect(isJointGovernorTicketContest('Lieutenant Governor')).toBe(false);
    expect(isJointGovernorTicketContest('Lt. Governor')).toBe(false);
    expect(isJointGovernorTicketContest("Governor's Council - District 1")).toBe(false);
    expect(isJointGovernorTicketContest('Board of Governors')).toBe(false);
    expect(isJointGovernorTicketContest('Attorney General')).toBe(false);

    expect(isStandaloneLieutenantGovernorContest('Lieutenant Governor')).toBe(true);
    expect(isStandaloneLieutenantGovernorContest('Lt. Governor')).toBe(true);
    expect(isStandaloneLieutenantGovernorContest('Governor and Lieutenant Governor')).toBe(false);
  });

  it('splits slash, multiline slash, ampersand, and-joined, and two-line ticket cells cleanly', () => {
    expect(splitTicketName('Alice Mercer / Jordan Vance')).toEqual({
      governor: 'Alice Mercer',
      lieutenantGovernor: 'Jordan Vance',
    });
    expect(splitTicketName('Alice Mercer/Jordan Vance')).toEqual({
      governor: 'Alice Mercer',
      lieutenantGovernor: 'Jordan Vance',
    });
    expect(splitTicketName('Alice C. Mercer/\nJordan E. Vance')).toEqual({
      governor: 'Alice C. Mercer',
      lieutenantGovernor: 'Jordan E. Vance',
    });
    expect(splitTicketName('Morgan Reed and Casey Quinn')).toEqual({
      governor: 'Morgan Reed',
      lieutenantGovernor: 'Casey Quinn',
    });
    expect(splitTicketName('Taylor Brooks & Riley Park')).toEqual({
      governor: 'Taylor Brooks',
      lieutenantGovernor: 'Riley Park',
    });
    expect(splitTicketName('MERCER, Alice / VANCE, Jordan S.K.')).toEqual({
      governor: 'MERCER, Alice',
      lieutenantGovernor: 'VANCE, Jordan S.K.',
    });
    expect(splitTicketName('Gov. Alice Mercer / Lt. Gov. Jordan Vance')).toEqual({
      governor: 'Alice Mercer',
      lieutenantGovernor: 'Jordan Vance',
    });
    expect(splitTicketName('Alice Mercer\nJordan Vance')).toEqual({
      governor: 'Alice Mercer',
      lieutenantGovernor: 'Jordan Vance',
    });
    expect(splitTicketName('Avery O’Connor-Diaz / Garlin Park II')).toEqual({
      governor: 'Avery O’Connor-Diaz',
      lieutenantGovernor: 'Garlin Park II',
    });
  });

  it('refuses lone surnames, three-way cells, missing halves, and suspicious labels', () => {
    expect(splitTicketName('Mercer / Vance')).toBeNull();
    expect(splitTicketName('Mercer/Vance')).toBeNull();
    expect(splitTicketName('Mercer Jr. / Vance')).toBeNull();
    expect(splitTicketName('Alice Mercer / Vance')).toBeNull();
    expect(splitTicketName('Mercer / Jordan Vance')).toBeNull();
    expect(splitTicketName('Alice Mercer / Jordan Vance / Morgan Reed')).toBeNull();
    expect(splitTicketName('Alice Mercer and Jordan Vance / Morgan Reed')).toBeNull();
    expect(splitTicketName('Alice Mercer / ')).toBeNull();
    expect(splitTicketName('/ Jordan Vance')).toBeNull();
    expect(splitTicketName('A. B. / C. D.')).toBeNull();
    expect(splitTicketName('Precinct 12 / Jordan Vance')).toBeNull();
    expect(splitTicketName('Alice Mercer / Write-In')).toBeNull();
    expect(splitTicketName('Alice Mercer')).toBeNull();

    expect(isCleanPersonName('Alice Mercer')).toBe(true);
    expect(isCleanPersonName('Mercer')).toBe(false);
    expect(isCleanPersonName('Mercer Jr.')).toBe(false);
    expect(hasTicketSeparator('Alice Mercer / Jordan Vance')).toBe(true);
    expect(hasTicketSeparator('Alice Mercer')).toBe(false);
  });

  it('splits a joint Governor tally into separate Governor and Lieutenant Governor tallies with equal votes', () => {
    const raw = makeTally('Governor and Lieutenant Governor', [
      { name: 'Alice Mercer / Jordan Vance', partyText: 'DEM', votes: 540_000 },
      { name: 'Morgan Reed / Casey Quinn', partyText: 'REP', votes: 495_000 },
      { name: 'Taylor Brooks / Riley Park', partyText: 'LIB', votes: 18_000 },
      { name: 'Avery Chen', partyText: null, votes: 250, writeIn: true },
    ]);

    const split = splitJointGovernorTally(raw);
    expect(split.status).toBe('split');
    if (split.status !== 'split') return;

    expect(split.governorTally.contestName).toBe('Governor and Lieutenant Governor');
    expect(split.governorTally.candidates).toEqual([
      { name: 'Alice Mercer', partyText: 'DEM', votes: 540_000, writeIn: false },
      { name: 'Morgan Reed', partyText: 'REP', votes: 495_000, writeIn: false },
      { name: 'Taylor Brooks', partyText: 'LIB', votes: 18_000, writeIn: false },
      { name: 'Avery Chen', partyText: null, votes: 250, writeIn: true },
    ]);

    expect(split.lieutenantGovernorTally).toEqual({
      ...raw,
      contestName: 'Lieutenant Governor',
      candidates: [
        { name: 'Jordan Vance', partyText: 'DEM', votes: 540_000, writeIn: false },
        { name: 'Casey Quinn', partyText: 'REP', votes: 495_000, writeIn: false },
        { name: 'Riley Park', partyText: 'LIB', votes: 18_000, writeIn: false },
      ],
    });
  });

  it('refuses an entire joint ticket tally when any ticket cell cannot be cleanly split', () => {
    const loneSurnames = makeTally('Governor / Lt. Governor', [
      { name: 'Mercer / Vance', partyText: 'REP', votes: 540_000 },
      { name: 'Morgan Reed / Casey Quinn', partyText: 'DEM', votes: 495_000 },
    ]);
    expect(splitJointGovernorTally(loneSurnames)).toEqual({
      status: 'refused',
      reason: 'unsplit_ticket_cell',
    });

    const threeNames = makeTally('Governor & Lieutenant Governor', [
      { name: 'Alice Mercer / Jordan Vance / Extra Name', partyText: 'DEM', votes: 100 },
    ]);
    expect(splitJointGovernorTally(threeNames)).toEqual({
      status: 'refused',
      reason: 'unsplit_ticket_cell',
    });
  });

  it('leaves non-governor and single-name governor contests untouched', () => {
    const singleGov = makeTally('Governor', [
      { name: 'Alice Mercer', partyText: 'DEM', votes: 500_000 },
      { name: 'Morgan Reed', partyText: 'REP', votes: 450_000 },
    ]);
    expect(splitJointGovernorTally(singleGov)).toEqual({ status: 'single', tally: singleGov });

    const ag = makeTally('Attorney General', [
      { name: 'Alice Mercer / Jordan Vance', partyText: 'DEM', votes: 100 },
    ]);
    expect(splitJointGovernorTally(ag)).toEqual({ status: 'not_governor', tally: ag });
  });

  it('expands tallies without duplicating an existing standalone Lieutenant Governor contest', () => {
    const joint = makeTally('Governor / Lt. Governor', [
      { name: 'Alice Mercer / Jordan Vance', partyText: 'DEM', votes: 300_000 },
      { name: 'Morgan Reed / Casey Quinn', partyText: 'REP', votes: 250_000 },
    ]);
    const existingLtGov = makeTally('Lieutenant Governor', [
      { name: 'Jordan Vance', partyText: 'DEM', votes: 300_000 },
      { name: 'Casey Quinn', partyText: 'REP', votes: 250_000 },
    ]);
    const refused = makeTally(
      'Governor and Lieutenant Governor',
      [{ name: 'Mercer / Vance', partyText: 'DEM', votes: 100 }],
      { jurisdictionText: 'County A' },
    );

    const withoutExisting = expandJointGovernorTallies([joint, refused]);
    expect(withoutExisting.refused).toBe(1);
    expect(withoutExisting.tallies.map((t) => t.contestName)).toEqual([
      'Governor / Lt. Governor',
      'Lieutenant Governor',
    ]);

    const withExisting = expandJointGovernorTallies([joint, existingLtGov]);
    expect(withExisting.refused).toBe(0);
    expect(withExisting.tallies.map((t) => t.contestName)).toEqual([
      'Governor / Lt. Governor',
      'Lieutenant Governor',
    ]);
  });

  it('guards tallyToResult directly against unsplit or joined governor ticket cells', () => {
    const splittable = makeTally('Governor and Lieutenant Governor', [
      { name: 'Alice Mercer and Jordan Vance', partyText: 'DEM', votes: 600_000 },
      { name: 'Morgan Reed and Casey Quinn', partyText: 'REP', votes: 520_000 },
    ]);
    const govRow = tallyToResult({
      tally: splittable,
      officeSlug: 'ny-governor-of-new-york',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: 1,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: 'https://example.gov/results',
      checkedAt: '2026-12-25T12:00:00.000Z',
    });
    expect('skipped' in govRow).toBe(false);
    if (!('skipped' in govRow)) {
      expect(govRow.candidates).toEqual([
        { name: 'Alice Mercer', party: 'democratic', votes: 600_000, winner: true },
        { name: 'Morgan Reed', party: 'republican', votes: 520_000, winner: false },
      ]);
    }

    const lgRow = tallyToResult({
      tally: splittable,
      officeSlug: 'ny-lieutenant-governor-of-new-york',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: 1,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: 'https://example.gov/results',
      checkedAt: '2026-12-25T12:00:00.000Z',
    });
    expect('skipped' in lgRow).toBe(false);
    if (!('skipped' in lgRow)) {
      expect(lgRow.candidates).toEqual([
        { name: 'Jordan Vance', party: 'democratic', votes: 600_000, winner: true },
        { name: 'Casey Quinn', party: 'republican', votes: 520_000, winner: false },
      ]);
    }

    const unsplittable = makeTally('Governor / Lt. Governor', [
      { name: 'Mercer / Vance', partyText: 'DEM', votes: 600_000 },
      { name: 'Reed / Quinn', partyText: 'REP', votes: 520_000 },
    ]);
    expect(
      tallyToResult({
        tally: unsplittable,
        officeSlug: 'ks-governor-of-kansas',
        electionDate: '2026-11-03',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: 'https://example.gov/results',
        checkedAt: '2026-12-25T12:00:00.000Z',
      }),
    ).toEqual({ skipped: 'unsplit_ticket' });
  });
});
