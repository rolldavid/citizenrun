import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { personDepthOf } from '@/lib/view-models/depth';

import { personPartyConflict, personTermEnds } from './person.fixtures';
import type { PersonViewModel } from './person.types';

// personDepthOf over the person page's fixtures (D-944).

const CHECKED_AT = '2026-11-09T15:00:00.000Z';

function personOf(vm: PersonViewModel): PersonDetail {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.person;
}

describe('personDepthOf', () => {
  it('reads the party with its proof and its disagreement', () => {
    const depth = personDepthOf(personOf(personPartyConflict));
    expect(depth.party.party).toBe('democratic');
    expect(depth.party.disputed).toBe(true);
    expect(depth.party.proof?.conflict).toEqual([
      {
        value: 'independent',
        sourceUrl: 'https://example.test/fixture-voter-guide',
        checkedAt: CHECKED_AT,
      },
    ]);
  });

  it("keeps the seats' order and their term ends", () => {
    const person = personOf(personTermEnds);
    const depth = personDepthOf(person);
    expect(depth.seats.map((seat) => seat.officeId)).toEqual(
      person.seats.map((seat) => seat.office.id),
    );
    expect(depth.seats.map((seat) => seat.termEndsOn.value)).toEqual(['2027-01-04', '2018-12-31']);
  });

  it("the next election is the current seat's office's, once it has loaded", () => {
    const person = personOf(personTermEnds);
    expect(personDepthOf(person).nextElection).toEqual({
      value: null,
      proof: null,
      kind: null,
      isTheirs: null,
    });
    const next = { electionDate: '2027-04-06', kind: 'general', isTheirs: null } as const;
    const depth = personDepthOf(person, {
      partisan: true,
      nextVote: { ...next, electionDateMeta: null },
    });
    expect(depth.nextElection).toEqual({
      value: '2027-04-06',
      proof: null,
      kind: 'general',
      isTheirs: null,
    });
    expect(depth.party.partisan).toBe(true);
  });

  it("a nonpartisan seat's label reads as a nonpartisan ballot before the office loads", () => {
    const person = personOf(personTermEnds);
    const nonpartisan: PersonDetail = {
      ...person,
      seats: person.seats.map((seat) => ({
        ...seat,
        partyLabel: { ...seat.partyLabel, kind: 'nonpartisan', key: null, name: null, lines: [] },
      })),
    };
    expect(personDepthOf(nonpartisan).party.partisan).toBe(false);
    expect(personDepthOf(person).party.partisan).toBeNull();
  });
});
