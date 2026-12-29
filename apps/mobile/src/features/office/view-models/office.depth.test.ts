import type { OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { officeDepthOf } from '@/lib/view-models/depth';

import {
  officeDepthReady,
  officePayUpTo,
  officePrecinctSeat,
  officePresident,
  officeRetention,
  officeTurnoutConflict,
} from './office.fixtures';
import type { OfficeViewModel } from './office.types';

// officeDepthOf over the office page's fixtures (D-944).

function officeOf(vm: OfficeViewModel): OfficeDetail {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.office;
}

describe('officeDepthOf', () => {
  it("office depth keeps the API's order", () => {
    const office = officeOf(officeDepthReady);
    const depth = officeDepthOf(office);
    expect(depth.holders.map((each) => each.personId)).toEqual(
      office.officeholders.map((each) => each.person.id),
    );
    expect(depth.results.map((each) => each.resultId)).toEqual(
      office.results.map((each) => each.id),
    );
    expect(depth.candidates.map((each) => each.candidacyId)).toEqual(
      office.candidates.map((each) => each.id),
    );
    expect(depth.candidates).toHaveLength(2);
    expect(depth.budget).toMatchObject({ year: 2022, cents: { value: 8400000000 } });
    // The API does not send the budget's basis yet.
    expect(depth.budget.basis).toBeNull();
  });

  it('carries every fieldMeta entry as a proof, keyed as fieldMeta is', () => {
    const office = officeOf(officeDepthReady);
    const depth = officeDepthOf(office);
    expect(Object.keys(depth.proofs).sort()).toEqual(Object.keys(office.fieldMeta).sort());
    expect(depth.proofs['payMaxCents']?.meta).toBe(office.fieldMeta.payMaxCents);
  });

  it('reads the turnout of the newest general only, with its basis', () => {
    const depth = officeDepthOf(officeOf(officeDepthReady));
    expect(depth.results[0]?.turnout).toEqual({
      rateBp: 3100,
      basis: 'registered',
      base: 111300,
      baseYear: 2024,
      disputed: null,
    });
    expect(depth.results[1]?.turnout).toBeNull();
    expect(depth.results[0]?.winnerParty).toBe('democratic');
  });

  it('two counts of the voters dispute a share of the voters, never a share of the adults', () => {
    const office = officeOf(officeTurnoutConflict);
    const turnoutOf = (each: OfficeDetail) => officeDepthOf(each).results[0]?.turnout ?? null;
    const turnout = turnoutOf(office);
    expect(turnout?.rateBp).toBeNull();
    expect(turnout?.disputed?.ballots).toBe(34505);
    expect(turnout?.disputed?.counts.map((count) => count.registered)).toEqual([111300, 118240]);
    if (office.lastResult === null) throw new Error('expected a last result');
    const adults = {
      ...office.lastResult,
      turnoutRate: 22.4,
      turnoutBasis: 'adults' as const,
      turnoutPopulationYear: 2023,
    };
    expect(turnoutOf({ ...office, lastResult: adults })).toMatchObject({
      rateBp: 2240,
      disputed: null,
    });
    // An answer that still sends the exact share of a disputed count is not taken at its word, and
    // without the ballots there is nothing to say.
    const sent = { ...office.lastResult, turnoutRate: 31 };
    expect(turnoutOf({ ...office, lastResult: sent })?.rateBp).toBeNull();
    expect(turnoutOf({ ...office, lastResult: { ...sent, totalVotes: null } })).toBeNull();
  });

  it('electoral only for the two federal executives', () => {
    expect(officeDepthOf(officeOf(officePresident)).electoral).toEqual({
      votesToWin: 270,
      total: 538,
      proof: null,
      jointTicketWith: null,
    });
    expect(officeDepthOf(officeOf(officeDepthReady)).electoral).toBeNull();
  });

  it('pay up to', () => {
    const { pay } = officeDepthOf(officeOf(officePayUpTo));
    expect(pay.amount.value).toBeNull();
    expect(pay.max.value).toBe(1_200_000);
    expect(pay.maxPeriod).toBe('year');
    expect(pay.max.proof?.meta?.quote).toBe('The treasurer may be paid up to $12,000 a year.');
  });

  it('a retention result and the retention vote a holder faces', () => {
    const depth = officeDepthOf(officeOf(officeRetention));
    expect(depth.results[0]?.retention).toEqual({ yes: 71000, no: 29000, retained: true });
    expect(depth.results[0]?.winnerParty).toBeNull();
    expect(depth.holders[0]?.retentionNext).toBe('2028-11-07');
    expect(officeDepthOf(officeOf(officeDepthReady)).holders[0]?.retentionNext).toBeNull();
  });

  it('a holder of an office whose number of seats is not known is not said to face the retention vote', () => {
    const office = officeOf(officeRetention);
    const holders = office.officeholders.map((each) => ({ ...each, seatUpNext: null }));
    const nextOf = (seatsKnown: boolean) =>
      officeDepthOf({ ...office, seats: 1, seatsKnown, officeholders: holders }).holders[0]
        ?.retentionNext;
    expect(nextOf(true)).toBe('2028-11-07');
    expect(nextOf(false)).toBeNull();
  });

  it("a party's precinct seat names its party and precinct", () => {
    expect(officeDepthOf(officeOf(officePrecinctSeat)).partySeat).toMatchObject({
      party: 'democratic',
      precinctLabel: 'Precinct 4-12',
    });
    expect(officeDepthOf(officeOf(officeDepthReady)).partySeat).toBeNull();
  });

  it('a precinct seat chosen at a caucus has no party to name', () => {
    const office = officeOf(officePrecinctSeat);
    const caucus = { ...office, nextElection: null, nextElectionDetail: null };
    expect(officeDepthOf(caucus).partySeat).toBeNull();
    // With a primary on file it has one, and the caucus's proof is none of it.
    const both = officeDepthOf({ ...office, partySelection: 'caucus' }).partySeat;
    expect(both).toMatchObject({ party: 'democratic', proof: null });
  });
});
