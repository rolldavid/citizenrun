import { createI18n } from '@citizenrun/shared';
import type {
  CandidacyStatus,
  PersonCandidacyView,
  PersonDetail,
  TFunction,
} from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { personDepthOf } from '@/lib/view-models/depth';
import type { SeatOfficeFacts } from '@/lib/view-models/depth';
import type { SupportLink } from '@/lib/view-models/win.types';

import { candidacyTagFor } from './candidacy-status';
import {
  outsideLinkDomain,
  presentCandidacy,
  presentPersonHeader,
  presentPersonPositions,
  presentPersonSupport,
  presentPersonTop,
  presentSeat,
} from './present-person';
import type { PersonHeaderParts, PersonTop, PositionsBind, PresentCtx } from './present-person';
import { errorSentence } from './use-person-t';

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

function dataOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

const OFFICEHOLDER = dataOf(fixtures.personOfficeholder);
const CLAIMED = dataOf(fixtures.personClaimed);
const UNCLAIMED = dataOf(fixtures.personUnclaimed);
const OWN = dataOf(fixtures.personOwn);
const CTX: PresentCtx = { locale: 'en', now: new Date('2027-05-01T12:00:00.000Z') };
/** A day before the fixtures' terms end. */
const IN_TERM: PresentCtx = { ...CTX, now: new Date('2026-11-15T12:00:00.000Z') };

/** The newest candidacy of a fixture's person. */
function newestOf(data: PersonReadyData): PersonCandidacyView {
  const [first] = data.person.candidacies;
  if (first === undefined) {
    throw new Error('the fixture has a candidacy');
  }
  return first;
}

function withPerson(data: PersonReadyData, over: Partial<PersonDetail>): PersonReadyData {
  return { ...data, person: { ...data.person, ...over } };
}

/** The same person with other fields, and the depth facts read again from them. */
function reread(
  data: PersonReadyData,
  over: Partial<PersonDetail>,
  seatOffice: SeatOfficeFacts | null = null,
): PersonReadyData {
  const person = { ...data.person, ...over };
  return {
    ...data,
    person,
    seats: person.seats.map((each) => ({ seat: each, officeHref: `/office/${each.office.slug}` })),
    depth: personDepthOf(person, seatOffice),
  };
}

/** A seat's office that says only how its ballot reads. */
function ballot(partisan: boolean): SeatOfficeFacts {
  return { partisan, nextVote: null };
}

/** The same person with these seats and no others. */
function withSeats(data: PersonReadyData, seats: PersonReadyData['seats']): PersonReadyData {
  return { ...withPerson(data, { seats: seats.map((each) => each.seat) }), seats };
}

/** What a person's page says beside their offices. */
function headerOf(data: PersonReadyData): PersonHeaderParts {
  return presentPersonHeader(data, t);
}

/** The top of a person's page, on the fixtures' day. */
function topOf(data: PersonReadyData, now: Date = CTX.now): PersonTop {
  return presentPersonTop(data, t, { ...CTX, now });
}

/** The rows of the top as they read: the title, the place, the day where there is one. */
function rowsOf(data: PersonReadyData, now: Date = CTX.now): (string | null)[][] {
  return topOf(data, now).lines.map(({ title, place, note }) =>
    note === null ? [title, place] : [title, place, note],
  );
}

/** What the page says of the time in the office, the last line under the name. */
function underOf(data: PersonReadyData, now: Date = CTX.now): string | null {
  return topOf(data, now).facts.at(-1) ?? null;
}

/** The date in its card, as it reads; null where there is none. */
function dateOf(data: PersonReadyData, now: Date = CTX.now): (string | null)[] | null {
  const { date } = topOf(data, now);
  return date === null ? null : [date.label, date.value, date.line];
}

/** A party label that names no party. */
function noParty(label: PersonDetail['partyLabel']): PersonDetail['partyLabel'] {
  return { ...label, kind: 'unknown', key: null, name: null, lines: [] };
}

function seat(over: Partial<PersonDetail['seats'][number]>): PersonReadyData['seats'][number] {
  const [first] = OFFICEHOLDER.seats;
  if (first === undefined) {
    throw new Error('the fixture has a seat');
  }
  return { ...first, seat: { ...first.seat, ...over } };
}

describe('presentPersonHeader', () => {
  it('an office is a row with its place, and the party and the term stand under the name', () => {
    const running = withSeats(CLAIMED, []);
    expect(rowsOf(running)).toEqual([
      ['Running for Mayor', expect.stringMatching(/^Fixture Alder City/u) as string],
    ]);
    expect(topOf(running).lines[0]?.officeHref).toBe(`/office/${newestOf(CLAIMED).office.slug}`);
    expect(dateOf(running)).toEqual(['Election', 'Tue, Nov 2, 2027', 'Qualified']);
    const known = dataOf(fixtures.personPartyKnown);
    expect(rowsOf(known, IN_TERM.now)).toEqual([['County Treasurer', 'Fixture Wren County']]);
    expect(topOf(known, IN_TERM.now).facts).toEqual(['Democratic', 'In office since 2019']);
    // With no seat and no race there is nothing to say at the top but the name.
    expect(topOf(dataOf(fixtures.personNoCurrentSeat))).toEqual({
      facts: [],
      lines: [],
      date: null,
    });
  });

  it('the office held stands first, and the race in a row of its own', () => {
    const [held] = OFFICEHOLDER.seats;
    if (held === undefined) throw new Error('the fixture has a seat');
    const holder = withSeats(CLAIMED, [{ ...held, seat: { ...held.seat, current: true } }]);
    expect(topOf(holder).lines.map((each) => [each.id, each.title])).toEqual([
      ['office', 'County Treasurer'],
      ['race', 'Running for Mayor'],
    ]);
    // The day to come belongs to the race.
    expect(dateOf(holder)).toEqual(['Election', 'Tue, Nov 2, 2027', 'Qualified']);
    expect(topOf(holder).facts.at(-1)).toBe('In office since 2019');
    // The race over, the office alone is left.
    const after = new Date('2028-01-10T12:00:00.000Z');
    expect(topOf(holder, after).lines.map((each) => each.id)).toEqual(['office']);
  });

  it('a holder who runs for the same office runs to stay, and the office is named once', () => {
    const [held] = OFFICEHOLDER.seats;
    if (held === undefined) throw new Error('the fixture has a seat');
    const race = newestOf(CLAIMED);
    const again = withSeats(
      withPerson(CLAIMED, { candidacies: [{ ...race, office: held.seat.office }] }),
      [{ ...held, seat: { ...held.seat, current: true } }],
    );
    expect(rowsOf(again)).toHaveLength(1);
    expect(dateOf(again)).toEqual([
      'Election',
      'Tue, Nov 2, 2027',
      expect.stringMatching(/^Running to stay in office.*Qualified$/u) as string,
    ]);
  });

  it('a party the catalog has no word for is shown in its own words with a first capital', () => {
    const other = reread(OFFICEHOLDER, {
      party: 'zz_harvest_party',
      partyLabel: { ...OFFICEHOLDER.person.partyLabel, key: 'zz_harvest_party' },
      seats: OFFICEHOLDER.person.seats.map((each) => ({
        ...each,
        partyLabel: { ...each.partyLabel, key: 'zz_harvest_party' },
      })),
    });
    expect(topOf(other).facts[0]).toBe('Zz harvest party');
    // An independent is a party word like any other, and so is a fusion of two.
    expect(topOf(dataOf(fixtures.personPresident)).facts[0]).toBe('Independent');
    expect(topOf(dataOf(fixtures.personFusion)).facts[0]).toBe('Democratic, Working families');
  });

  it('a seat on a nonpartisan ballot names no party, whatever party the person has', () => {
    const judge = dataOf(fixtures.personNonpartisanJudge);
    for (const each of [judge, reread(judge, { party: 'democratic' }, ballot(false))]) {
      expect(topOf(each).facts).toHaveLength(1);
      expect(topOf(each).facts[0]).not.toMatch(/democrat|partisan/iu);
    }
  });

  it('a party the sources differ on, or that nobody knows, is not said', () => {
    expect(topOf(dataOf(fixtures.personPartyConflict)).facts.join(' ')).not.toMatch(
      /democrat|republican/iu,
    );
    const known = dataOf(fixtures.personPartyKnown);
    const unknown = reread(
      known,
      {
        party: null,
        partyLabel: noParty(known.person.partyLabel),
        fieldMeta: {},
        seats: known.person.seats.map((each) => ({
          ...each,
          partyLabel: noParty(each.partyLabel),
        })),
      },
      ballot(true),
    );
    expect(topOf(unknown, IN_TERM.now).facts).toEqual(['In office since 2019']);
    expect(rowsOf(unknown)).toEqual([['County Treasurer', 'Fixture Wren County']]);
  });

  it('the newest candidacy is the one said, not the one lost before', () => {
    expect(CLAIMED.person.candidacies.map((each) => each.status)).toEqual(['qualified', 'lost']);
    expect(dateOf(withSeats(CLAIMED, []))?.[2]).toBe('Qualified');
    expect(dateOf(withSeats(UNCLAIMED, []))?.[2]).toBe('Filed');
  });

  it('a status newer than this build is no word, and the day stands alone', () => {
    const newer = withPerson(withSeats(UNCLAIMED, []), {
      candidacies: UNCLAIMED.person.candidacies.map((each) => ({
        ...each,
        status: 'runoff' as CandidacyStatus,
      })),
    });
    expect(dateOf(newer)).toEqual(['Election', 'Tue, Nov 2, 2027', null]);
  });

  it('nobody runs in a race that is over, was left or was never filed for', () => {
    const noSeat = withSeats(UNCLAIMED, []);
    const election = newestOf(UNCLAIMED).electionDate;
    expect(election).toBe('2027-11-02');
    for (const [status, label] of [
      ['won', 'Won'],
      ['lost', 'Lost'],
      ['withdrawn', 'No longer running'],
      ['disqualified', 'Disqualified'],
      ['committee_registered', 'Committee registered'],
    ] as const) {
      const over = withPerson(noSeat, {
        candidacies: noSeat.person.candidacies.map((each) => ({ ...each, status })),
      });
      expect(dateOf(over), status).toEqual(['Election', 'Tue, Nov 2, 2027', label]);
      expect(rowsOf(over)[0]?.[0], status).toBe('County Treasurer');
    }
    // On the day of the election the person still runs, in every place that votes; after it, not,
    // even while the list still says "filed".
    const title = (data: PersonReadyData, now: Date) => rowsOf(data, now)[0]?.[0];
    expect(title(noSeat, new Date('2027-11-03T09:00:00.000Z'))).toBe(
      'Running for County Treasurer',
    );
    const after = new Date('2027-11-03T13:00:00.000Z');
    expect(title(noSeat, after)).toBe('Ran for County Treasurer');
    // A committee alone, or a race that was left, is not one they ran.
    for (const status of ['committee_registered', 'withdrawn'] as const) {
      const left = withPerson(noSeat, {
        candidacies: noSeat.person.candidacies.map((each) => ({ ...each, status })),
      });
      expect(title(left, after), status).toBe('County Treasurer');
    }
  });

  it('a race that was won stays, as won, until its term begins', () => {
    const [held] = OFFICEHOLDER.seats;
    const race = newestOf(CLAIMED);
    if (held === undefined) throw new Error('the fixture holds a seat');
    const day = '2027-11-02';
    const AFTER = new Date('2027-11-20T17:00:00.000Z');
    const at = (over: Partial<typeof race>, seat: Partial<typeof held.seat> = {}, now = AFTER) => {
      const data = withSeats(
        withPerson(CLAIMED, {
          candidacies: [{ ...race, status: 'won', electionDate: day, ...over }],
        }),
        [{ ...held, seat: { ...held.seat, current: true, termEnd: null, ...seat } }],
      );
      return { rows: rowsOf(data, now).slice(1), date: dateOf(data, now) };
    };
    const elected = [
      'Elected to Mayor',
      expect.stringMatching(/^Fixture Alder City/u) as string,
      'Elected Nov 2, 2027',
    ];
    expect(at({}).rows).toEqual([elected]);
    // The office they hold already is named once, and the day they were chosen is the date.
    const same = { office: held.seat.office };
    expect(at(same)).toEqual({ rows: [], date: ['Election', 'Tue, Nov 2, 2027', 'Won'] });
    // The term has begun: they hold the seat since after the vote, or the old term ran out.
    expect(at(same, { since: '2027-11-15' }).date).toBeNull();
    expect(at(same, { termEnd: '2027-11-10' }).date).toBeNull();
    // Nothing known of it: not longer than a hundred days.
    expect(at({}, {}, new Date('2028-02-20T17:00:00.000Z')).rows).toEqual([]);
    // A primary gives nobody an office, and one who lost has no second row.
    expect(at({ electionKind: 'primary' }).rows).toEqual([]);
    expect(at({ status: 'lost' }).rows).toEqual([]);
  });

  it('the next election of a seat has the last one under it, and a day the sources differ on is not said', () => {
    const data = dataOf(fixtures.personTermEnds);
    const said = { ...data, person: { ...data.person, candidacies: [] } };
    const withNext = (value: string | null, over = {}): PersonReadyData => ({
      ...said,
      depth: { ...said.depth, nextElection: { ...said.depth.nextElection, value, ...over } },
    });
    const next = ['Next election', 'Tue, Apr 6, 2027', null];
    expect(dateOf(withNext('2027-04-06'), IN_TERM.now)).toEqual(next);
    expect(dateOf(withNext(null), IN_TERM.now)).toBeNull();
    const proof = {
      meta: null,
      derivedFrom: null,
      cadence: null,
      conflict: [{ value: '2027-05-04', sourceUrl: null, checkedAt: null }],
      asOf: null,
      stale: false,
    } as unknown as PersonReadyData['depth']['nextElection']['proof'];
    expect(dateOf(withNext('2027-04-06', { proof }), IN_TERM.now)).toBeNull();
    // One that is over is not next.
    expect(dateOf(withNext('2026-11-03'), IN_TERM.now)).toBeNull();

    // Where nothing says whose seat is in the vote it is one for the office; a day worked out is expected.
    expect(dateOf(withNext('2027-04-06', { isTheirs: null }), IN_TERM.now)).toEqual([
      'Next vote for this office',
      'Tue, Apr 6, 2027',
      null,
    ]);
    const derived = { ...proof, conflict: null, derivedFrom: { kind: 'result' } } as typeof proof;
    expect(dateOf(withNext('2027-04-06', { proof: derived }), IN_TERM.now)?.[1]).toBe(
      'Expected Tue, Apr 6, 2027',
    );
    expect(dateOf(withNext('2028-11-07', { kind: 'retention' }), IN_TERM.now)?.[0]).toBe(
      'Retention vote',
    );

    // How the last one went: chosen again where they sat there before it, chosen where that is not known.
    const seat = data.seats.find((each) => each.seat.current);
    if (seat === undefined) throw new Error('the fixture holds a seat');
    const won = (since: string | null, over = {}): PersonReadyData => {
      const race = {
        ...newestOf(CLAIMED),
        office: seat.seat.office,
        status: 'won' as const,
        electionDate: '2026-11-03',
        electionKind: 'general' as const,
        ...over,
      };
      const at = withNext('2027-04-06');
      return {
        ...at,
        person: {
          ...at.person,
          candidacies: [race],
          seats: at.person.seats.map((each) => ({ ...each, since })),
        },
        seats: at.seats.map((each) => ({ ...each, seat: { ...each.seat, since } })),
      };
    };
    expect(dateOf(won('2019'), IN_TERM.now)?.[2]).toBe('Re-elected Nov 3, 2026');
    expect(dateOf(won(null), IN_TERM.now)?.[2]).toBe('Elected Nov 3, 2026');
    expect(dateOf(won('2019', { status: 'lost' }), IN_TERM.now)?.[2]).toBeNull();
    expect(dateOf(won('2019', { electionKind: 'primary' }), IN_TERM.now)?.[2]).toBeNull();
  });

  it('a person with no seat and no race has no party', () => {
    const former = dataOf(fixtures.personNoCurrentSeat);
    expect(former.person.party).toBe('democratic');
    expect(former.person.candidacies).toEqual([]);
    expect(topOf(former).facts).toEqual([]);
  });

  it('puts the website in the header link first', () => {
    expect(CLAIMED.person.website).toBe('https://example.test/okafor');
    expect(CLAIMED.claimedProfile?.link).toBe('https://example.test/dana');
    const header = headerOf(CLAIMED);
    expect(header.link).toEqual({ href: 'https://example.test/okafor', domain: 'example.test' });
  });

  it("uses the owner's link when there is no website", () => {
    const data: PersonReadyData = {
      ...withPerson(CLAIMED, { website: null }),
      claimedProfile: {
        bio: null,
        link: 'https://owner.example.test/me',
        linkDomain: 'owner.example.test',
      },
    };
    expect(headerOf(data).link).toEqual({
      href: 'https://owner.example.test/me',
      domain: 'owner.example.test',
    });
    // Neither a website nor an owner's link: no link.
    expect(headerOf({ ...data, claimedProfile: null }).link).toBeNull();
  });

  it("a claimed page shows its owner's handle, followers and bio; an unclaimed one none", () => {
    const header = headerOf(CLAIMED);
    expect(header.meta).toBe('@test_dana · 31 followers');
    expect(header.bio).toBe('Fixture bio for a claimed candidate.');
    expect(headerOf(withPerson(CLAIMED, { followerCount: 1 })).meta).toBe(
      '@test_dana · 1 follower',
    );
    // Nobody yet is not a figure worth a line.
    expect(headerOf(withPerson(CLAIMED, { followerCount: 0 })).meta).toBe('@test_dana');
    // The owner is hidden from this viewer: the followers alone.
    expect(headerOf(withPerson(CLAIMED, { claimedBy: null })).meta).toBe('31 followers');
    // Until the owner's profile has answered there is no bio to show.
    expect(headerOf({ ...CLAIMED, claimedProfile: null }).bio).toBeNull();
    // A record of a person is no account: it has followers here, and does not wear them.
    expect(headerOf(withPerson(UNCLAIMED, { followerCount: 12 })).meta).toBeNull();
    expect(headerOf(UNCLAIMED).bio).toBeNull();
  });

  it("uses the owner's avatar when the person has no photo", () => {
    const avatar = CLAIMED.person.claimedBy?.avatar ?? null;
    if (avatar === null) {
      throw new Error('the fixture owner has an avatar');
    }
    const header = headerOf(withPerson(CLAIMED, { photo: null }));
    expect(header.image).toEqual({ key: avatar.key, url: avatar.url });
    // The owner's picture is no photo from public records: nothing is credited.
    expect(header.photoCredit).toBeNull();
    // With neither, the initials stand.
    expect(headerOf(withPerson(CLAIMED, { photo: null, claimedBy: null })).image).toBeNull();
  });

  it("the owner's own photo carries no credit line", () => {
    expect(CLAIMED.person.photo).not.toBeNull();
    expect(CLAIMED.person.photoSource).toBe('owner');
    expect(headerOf(CLAIMED).photoCredit).toBeNull();
  });

  it('photo credit', () => {
    const credited = dataOf(fixtures.personPhotoCredit);
    const header = headerOf(credited);
    expect(header.photoCredit).toBe('Photo: Fixture Photographer, CC-BY-4.0.');
    expect(header.image).toEqual({
      key: credited.person.photo?.key,
      url: credited.person.photo?.url,
    });
    expect(headerOf(withPerson(credited, { photoLicense: null })).photoCredit).toBe(
      'Photo: Fixture Photographer.',
    );
    // A code of the data is no words: the public domain is said once, whoever says it.
    for (const photoLicense of ['LicenseRef-PD', 'LicenseRef-PD-USGov']) {
      expect(headerOf(withPerson(credited, { photoLicense })).photoCredit).toBe(
        'Photo: Fixture Photographer, Public domain.',
      );
      const photoCredit = 'Fixture Photographer · Public domain';
      expect(headerOf(withPerson(credited, { photoCredit, photoLicense })).photoCredit).toBe(
        'Photo: Fixture Photographer · Public domain.',
      );
    }
    expect(
      headerOf(withPerson(credited, { photoLicense: 'LicenseRef-Released' })).photoCredit,
    ).toBe('Photo: Fixture Photographer.');
    expect(
      headerOf(withPerson(credited, { photoCredit: null, photoLicense: null })).photoCredit,
    ).toBeNull();
    // No photo: the initials, and nothing to credit even when a credit is stored.
    const noPhoto = headerOf(withPerson(credited, { photo: null }));
    expect(noPhoto.photoCredit).toBeNull();
    expect(noPhoto.image).toBeNull();
  });

  it('the website is a link only when it is an https address', () => {
    expect(headerOf(OFFICEHOLDER).link).toEqual({
      href: 'https://carolwynn.example',
      domain: 'carolwynn.example',
    });
    const www = withPerson(OFFICEHOLDER, { website: 'https://www.carolwynn.example/about' });
    expect(headerOf(www).link).toEqual({
      href: 'https://www.carolwynn.example/about',
      domain: 'carolwynn.example',
    });
    for (const website of ['http://carolwynn.example', 'carolwynn.example', null]) {
      expect(headerOf(withPerson(OFFICEHOLDER, { website })).link, website ?? '').toBe(null);
    }
  });

  it('every header names the person, and an unclaimed one shows no handle', () => {
    for (const [name, vm] of Object.entries(fixtures)) {
      if (vm.status !== 'ready') {
        continue;
      }
      const header = headerOf(vm.data);
      const owner = vm.data.person.claimedBy;
      expect(header.name, name).toBe(vm.data.person.name);
      if (owner === null) {
        expect(header.meta ?? '', name).not.toContain('@');
      } else {
        expect(header.meta, name).toContain(`@${owner.handle}`);
      }
    }
  });
});

describe('candidacyTagFor', () => {
  it('tags the nine statuses by PC6A-14', () => {
    const expected: readonly [CandidacyStatus, string, 'solid' | 'outline'][] = [
      ['filed', 'Filed', 'solid'],
      ['qualified', 'Qualified', 'solid'],
      ['on_ballot', 'On ballot', 'solid'],
      ['advanced', 'Advanced', 'solid'],
      ['won', 'Won', 'solid'],
      ['committee_registered', 'Committee registered', 'outline'],
      ['withdrawn', 'No longer running', 'outline'],
      ['disqualified', 'Disqualified', 'outline'],
      ['lost', 'Lost', 'outline'],
    ];
    expect(expected).toHaveLength(9);
    for (const [status, label, variant] of expected) {
      expect(candidacyTagFor(status, t), status).toEqual({ label, variant });
    }
  });

  it('tags an unknown status as an outline Status changed', () => {
    // Stands for a value newer than this build.
    const newer = 'runoff' as CandidacyStatus;
    expect(candidacyTagFor(newer, t)).toEqual({ label: 'Status changed', variant: 'outline' });
  });
});

describe('presentCandidacy', () => {
  const base = newestOf(CLAIMED);

  it('orders timeline steps oldest first and invents none', () => {
    const shown = presentCandidacy(
      {
        ...base,
        statusHistory: [
          { status: 'filed', on: '2027-03-03', dayKnown: true, sourceUrl: null },
          { status: 'qualified', on: '2027-03-20', dayKnown: true, sourceUrl: null },
        ],
      },
      t,
      CTX,
    );
    expect(shown.steps).toEqual([
      { status: 'filed', label: 'Filed', date: 'Wednesday, March 3, 2027', reached: true },
      { status: 'qualified', label: 'Qualified', date: 'Saturday, March 20, 2027', reached: true },
    ]);
  });

  // The list was read seven weeks after the election.
  const READ_LATE = [
    { status: 'qualified', on: '2026-12-20', dayKnown: false, sourceUrl: null },
    { status: 'won', on: '2026-11-03', dayKnown: true, sourceUrl: null },
  ] as const;

  it('says no day where no source states it, and keeps the order of the list', () => {
    const shown = presentCandidacy({ ...base, statusHistory: [...READ_LATE] }, t, CTX);
    expect(shown.steps).toEqual([
      { status: 'qualified', label: 'Qualified', date: null, reached: true },
      { status: 'won', label: 'Won', date: 'Tuesday, November 3, 2026', reached: true },
    ]);
  });

  it('says the day of the filing under the election where no step shows it, and never twice', () => {
    const entry = { on: '2026-05-04', sourceUrl: null } as const;
    const shownWith = (status: 'on_ballot' | 'filed', dayKnown: boolean) =>
      presentCandidacy(
        { ...base, filedOn: '2026-05-04', statusHistory: [{ ...entry, status, dayKnown }] },
        t,
        CTX,
      );
    expect(shownWith('on_ballot', false).filedLine).toBe('Filed May 4, 2026');
    const own = shownWith('filed', true);
    expect(own.filedLine).toBeNull();
    expect(own.steps[0]?.date).toBe('Monday, May 4, 2026');
    expect(presentCandidacy({ ...base, filedOn: null }, t, CTX).filedLine).toBeNull();
  });

  it('shows only the day of a win or a loss from an answer that does not say which it knows', () => {
    const older = READ_LATE.map(({ dayKnown: _unsent, ...entry }) => entry);
    const shown = presentCandidacy(
      { ...base, statusHistory: older as unknown as typeof base.statusHistory },
      t,
      CTX,
    );
    expect(shown.steps.map((step) => step.date)).toEqual([null, 'Tuesday, November 3, 2026']);
  });

  it('leads to the results of the office only where they list this race', () => {
    const past = CLAIMED.person.candidacies[1];
    if (past === undefined) throw new Error('the fixture has a past race');
    expect(presentCandidacy(past, t, CTX).results).toEqual({
      href: '/office/county-commissioner-wren?section=results',
      text: 'See the results',
      label: 'See the results for County Commissioner, Tuesday, November 8, 2022',
    });
    expect(presentCandidacy(base, t, CTX).results).toBeNull();
    // An answer from before the key was sent says nothing of a result.
    const { resultOnFile: _unsent, ...older } = past;
    expect(presentCandidacy(older as typeof past, t, CTX).results).toBeNull();
  });

  it('words each status of a timeline', () => {
    const statuses: readonly [CandidacyStatus, string][] = [
      ['committee_registered', 'Registered a campaign committee'],
      ['filed', 'Filed'],
      ['qualified', 'Qualified'],
      ['on_ballot', 'On the ballot'],
      ['advanced', 'Advanced'],
      ['withdrawn', 'No longer running'],
      ['disqualified', 'Disqualified'],
      ['won', 'Won'],
      ['lost', 'Lost'],
    ];
    const shown = presentCandidacy(
      {
        ...base,
        statusHistory: statuses.map(([status]) => ({
          status,
          on: '2027-03-03',
          dayKnown: false,
          sourceUrl: null,
        })),
      },
      t,
      CTX,
    );
    expect(shown.steps.map((step) => step.label)).toEqual(statuses.map(([, label]) => label));
  });

  it('labels an unknown status in the timeline', () => {
    const shown = presentCandidacy(
      {
        ...base,
        statusHistory: [
          {
            status: 'runoff' as CandidacyStatus,
            on: '2027-06-01',
            dayKnown: false,
            sourceUrl: null,
          },
        ],
      },
      t,
      CTX,
    );
    expect(shown.steps).toEqual([
      { status: 'runoff', label: 'Status changed', date: null, reached: true },
    ]);
  });

  it('names the office, its page and the election', () => {
    const shown = presentCandidacy(base, t, CTX);
    expect(shown.id).toBe(base.id);
    expect(shown.officeTitle).toBe('Mayor');
    expect(shown.officeHref).toBe('/office/mayor-alder');
    // The date is the calendar date as written: no time zone moves the day.
    expect(shown.electionLine).toBe('Election on Tuesday, November 2, 2027');
    expect(JSON.stringify(shown)).not.toContain('example.test');
  });
});

describe('outsideLinkDomain', () => {
  it('outsideLinkDomain prints the host without www', () => {
    expect(outsideLinkDomain('https://www.example.test/donate')).toBe('example.test');
    expect(outsideLinkDomain('https://give.example.test/okafor')).toBe('give.example.test');
    expect(outsideLinkDomain(null)).toBeNull();
    expect(outsideLinkDomain('http://example.test/donate')).toBeNull();
  });
});

describe('presentSeat', () => {
  const PLACE = seat({}).seat.office.jurisdictionName;
  /** What a row says beside the place; null where it says the place alone. */
  const termOf = (item: PersonReadyData['seats'][number], now: Date = CTX.now): string | null => {
    const { subtitle } = presentSeat(item, t, { ...CTX, now });
    expect(subtitle.startsWith(PLACE)).toBe(true);
    return subtitle === PLACE ? null : subtitle.slice(`${PLACE} · `.length);
  };

  it('says the years as far as they are known, and the place alone where none is', () => {
    expect(termOf(seat({ current: true, since: '2019-01-01', until: null, termEnd: null }))).toBe(
      'Since 2019',
    );
    expect(termOf(seat({ current: false, since: '2015-01-01', until: '2018-12-31' }))).toBe(
      'Until 2018',
    );
    expect(termOf(seat({ current: true, since: null, until: null, termEnd: null }))).toBeNull();
    // A past seat whose end is not known says no year it cannot stand behind.
    expect(termOf(seat({ current: false, since: '2015-01-01', until: null }))).toBeNull();
  });

  it('says nothing of a date two sources differ on', () => {
    const meta = {
      sourceUrl: 'https://www.wrencounty.example/officials',
      quote: null,
      confidence: 'high' as const,
      checkedAt: '2026-11-09T15:00:00.000Z',
      ruleCitation: null,
      asOf: '2026-11-09',
      stale: false,
      secondSourceUrl: null,
      conflict: [
        {
          value: '2020-01-04',
          sourceUrl: 'https://example.test/other',
          quote: null,
          checkedAt: '2026-11-09T15:00:00.000Z',
        },
      ],
    };
    const held = { current: true, since: '2021-01-04', termEnd: '2029-01-02', until: null };
    expect(termOf(seat({ ...held, fieldMeta: { termEnd: meta } }))).toBe('Since 2021');
    expect(
      termOf(seat({ ...held, fieldMeta: { since: meta, termEnd: { ...meta, conflict: null } } })),
    ).toBe('Term ends Jan 2, 2029');
  });

  it('seats with term ends', () => {
    const [treasurer, deputy] = dataOf(fixtures.personTermEnds).seats;
    if (treasurer === undefined || deputy === undefined) throw new Error('the fixture has two');
    // The seat held now: the year it began and the day its term ends.
    expect(termOf(treasurer, IN_TERM.now)).toBe('Since 2019 · term ends Jan 4, 2027');
    // The seat that ended reads its year, whatever its term was to be.
    expect(termOf(deputy, IN_TERM.now)).toBe('Until 2018');
  });

  it('a term that ended with no successor on file says the day it ran to, on both sides', () => {
    const ended = {
      since: '2023-01-02',
      until: null,
      termEnd: '2027-01-04',
      termEndedOn: '2027-01-04',
      governmentEndedOn: null,
    };
    const marked = seat({ ...ended, current: true });
    expect(termOf(marked)).toBe('Term ran to Jan 4, 2027');
    expect(termOf(seat({ ...ended, current: false }))).toBe('Term ran to Jan 4, 2027');
    // The header does not say that the person is in office either.
    const data = reread(OFFICEHOLDER, { candidacies: [], seats: [marked.seat] });
    expect(underOf(data)).toMatch(/^Term ran to Jan 4, 2027/u);
  });

  it('a term end that is past is never said as ahead, by the calendar of the office', () => {
    const held = seat({ current: true, since: '2021-01-04', termEnd: '2026-12-31' });
    const zoned = { ...held, seat: { ...held.seat, timezone: 'America/New_York' } };
    const said = (item: typeof zoned, now: string): string | null => termOf(item, new Date(now));
    const ahead = 'Since 2021 · term ends Dec 31, 2026';
    const past = 'Since 2021 · term ran to Dec 31, 2026';
    expect(said(zoned, '2026-12-30T17:00:00Z')).toBe(ahead);
    expect(said(zoned, '2026-12-31T17:00:00Z')).toBe(ahead);
    // 02:00 UTC on January 1 is still the last day in New York.
    expect(said(zoned, '2027-01-01T02:00:00Z')).toBe(ahead);
    expect(said(zoned, '2027-01-01T17:00:00Z')).toBe(past);
    // 06:00 UTC is January 1 in New York and December 31 in Honolulu.
    const honolulu = { ...held, seat: { ...held.seat, timezone: 'Pacific/Honolulu' } };
    expect(said(zoned, '2027-01-01T06:00:00Z')).toBe(past);
    expect(said(honolulu, '2027-01-01T06:00:00Z')).toBe(ahead);
    // With no start year the end stands alone.
    const endOnly = { ...zoned, seat: { ...zoned.seat, since: null } };
    expect(said(endOnly, '2027-01-01T17:00:00Z')).toBe('Term ran to Dec 31, 2026');
  });

  it('nobody is said to be in office past the last day of their term', () => {
    const held = { current: true, since: '2021-01-04', termEnd: '2027-01-04', until: null };
    const page = (...seats: Partial<PersonDetail['seats'][number]>[]) =>
      reread(OFFICEHOLDER, { candidacies: [], seats: seats.map((each) => seat(each).seat) });
    const ran = page(held);
    expect(underOf(ran, IN_TERM.now)).toMatch(/^In office since 2021/u);
    expect(underOf(ran)).toMatch(/^Took office 2021/u);
  });

  it('a default term end with no source is not stated, on either side of its day', () => {
    const base = {
      sourceUrl: null,
      quote: null,
      confidence: 'low' as const,
      checkedAt: '2026-11-09T15:00:00.000Z',
      ruleCitation: null,
      asOf: '2026-11-09',
      stale: false,
      secondSourceUrl: null,
      conflict: null,
    };
    const said = (over: object, now = CTX.now, since: string | null = '2021-01-04') => {
      const data = reread(OFFICEHOLDER, {
        candidacies: [],
        seats: [
          seat({
            current: true,
            since,
            termEnd: '2027-01-04',
            fieldMeta: { termEnd: { ...base, ...over } },
          }).seat,
        ],
      });
      const [first] = data.seats;
      if (first === undefined) throw new Error('the person has a seat');
      return [termOf(first, now), underOf(data, now)];
    };
    expect(said({}, IN_TERM.now)).toEqual(['Since 2021', 'In office since 2021']);
    // Past it nobody is said to be in office, and the day stays unsaid.
    expect(said({})).toEqual(['Took office 2021', 'Took office 2021']);
    expect(said({}, CTX.now, null)).toEqual(['Last known holder', 'Last known holder']);
    // One whose page is kept back is stated, and no word says that it is.
    expect(said({ sourceWithheld: true })).toEqual([
      'Since 2021 · term ran to Jan 4, 2027',
      'Took office 2021',
    ]);
  });

  it('the row is the title, its place and a way to the office', () => {
    const [first] = OFFICEHOLDER.seats;
    if (first === undefined) {
      throw new Error('the fixture has a seat');
    }
    expect(presentSeat(first, t, IN_TERM)).toMatchObject({
      title: 'County Treasurer',
      trailing: { kind: 'chevron' },
      href: '/office/county-treasurer-wren',
      testID: 'person.seat-county-treasurer-wren',
    });
  });
});

/** A value the fixture holds. */
function held(value: string | null): string {
  if (value === null) {
    throw new Error('the fixture holds the value');
  }
  return value;
}

describe('presentPersonPositions', () => {
  const POSITIONS = dataOf(fixtures.personPositions);
  const CLOSED: PositionsBind = {
    open: new Set<string>(),
    onToggle: () => undefined,
    onOpenLink: () => undefined,
  };

  it("positions on the viewer's issues", () => {
    const onToggle = vi.fn<(issueId: string) => void>();
    const shown = presentPersonPositions(POSITIONS, t, CTX, {
      ...CLOSED,
      open: new Set(['rent-housing', 'property-taxes']),
      onToggle,
    });
    if (shown === null) {
      throw new Error('the fixture has summaries');
    }
    // The starred issue first, then the viewer's others in their order, each by its neutral name.
    expect(
      shown.summaries.map((each) => [each.testID, each.issue.name, each.issue.tile.issueId]),
    ).toEqual([
      ['person.position-property-taxes', 'Property taxes', 'property-taxes'],
      ['person.position-rent-housing', 'Housing costs', 'rent-housing'],
      ['person.position-corporate-subsidies', 'Tax breaks', 'corporate-subsidies'],
    ]);
    const [taxes, housing, breaks] = shown.summaries;
    if (taxes === undefined || housing === undefined || breaks === undefined) {
      throw new Error('the fixture has three summaries');
    }
    // A sentence is drawn as sent, with the person's own words one press away.
    expect(housing.text).toBe('Voted for each of the 3 fixture resolutions on this issue.');
    expect(housing.quotes).toEqual([
      {
        text: 'Fixture words on keeping assessments fair for renters.',
        date: 'Thu, Oct 1, 2026',
        url: 'https://example.test/fixture-words/carol-wynn',
      },
    ]);
    // A fixed rule's sentences are written from the record, of the person by name.
    expect(taxes.text).toContain('Carol Wynn');
    expect(taxes.text).toContain('Fixture Ord. 2026-14');
    expect(taxes.text).not.toContain('office:');
    expect(taxes.quotes).toEqual([]);
    // The two are the same props: who wrote a summary changes no part of its frame.
    expect(Object.keys(taxes).sort()).toEqual(Object.keys(housing).sort());
    // Quotes open by issue, and only where there are quotes to open.
    expect(shown.summaries.map((each) => each.open)).toEqual([false, true, false]);
    breaks.onToggle();
    expect(onToggle.mock.calls).toEqual([['corporate-subsidies']]);
  });

  it('is no group where the person has none', () => {
    const none = dataOf(fixtures.personPositionsNone);
    expect(none.positions).toEqual([]);
    expect(presentPersonPositions(none, t, CTX, CLOSED)).toBeNull();
  });

  it("calls no issue a visitor's own", () => {
    const visitor: PersonReadyData = {
      ...POSITIONS,
      publicPage: dataOf(fixtures.personLoggedOut).publicPage,
    };
    expect(presentPersonPositions(visitor, t, CTX, CLOSED)?.heading).toBe('On the issues');
  });

  it('nothing for a null list', () => {
    expect(OFFICEHOLDER.positions).toBeNull();
    expect(presentPersonPositions(OFFICEHOLDER, t, CTX, CLOSED)).toBeNull();
    // A retired profile draws none of what the record holds.
    const retired = withPerson(POSITIONS, { retiredAt: '2027-01-05T00:00:00.000Z' });
    expect(presentPersonPositions(retired, t, CTX, CLOSED)).toBeNull();
  });
});

describe('presentPersonSupport', () => {
  const SUPPORT = dataOf(fixtures.personSupportLinks);
  const CAMPAIGN = 'https://example.test/fixture-campaign/carol-wynn';

  /** A link read on the campaign's own site, which is its own source. */
  function onSite(url: string, over: Partial<SupportLink> = {}): SupportLink {
    return {
      url,
      host: 'example.test',
      sourceKind: 'campaign_site',
      sourceUrl: url,
      checkedAt: '2026-11-09T12:00:00.000Z',
      reachable: true,
      ...over,
    };
  }

  it('the links of the campaign, each with the site it opens', () => {
    // The three pages in one order.
    expect(presentPersonSupport(SUPPORT, t)).toEqual({
      links: [
        {
          id: 'site',
          label: 'Campaign site',
          href: CAMPAIGN,
          host: 'example.test',
          testID: 'person.support-site',
        },
      ],
      // The header has a button for each of the other two.
      header: [
        {
          id: 'donate',
          label: "Donate on the campaign's site",
          href: `${CAMPAIGN}/donate`,
          host: 'example.test',
          testID: 'person.support-donate',
        },
        {
          id: 'volunteer',
          label: 'Volunteer with the campaign',
          href: `${CAMPAIGN}/volunteer`,
          host: 'example.test',
          testID: 'person.support-volunteer',
        },
      ],
    });
    // No links, and a retired profile: nothing.
    expect(OFFICEHOLDER.support).toBeNull();
    expect(presentPersonSupport(OFFICEHOLDER, t)).toBeNull();
    const retired = withPerson(SUPPORT, { retiredAt: '2027-01-05T00:00:00.000Z' });
    expect(presentPersonSupport(retired, t)).toBeNull();
  });

  it("no duplicate of a claimed owner's link", () => {
    const website = held(CLAIMED.person.website);
    const donateUrl = held(CLAIMED.person.donateUrl);
    const volunteerUrl = held(CLAIMED.person.volunteerUrl);
    expect(CLAIMED.links.donate).not.toBeNull();
    expect(CLAIMED.links.volunteer).not.toBeNull();
    // The same three pages, one written with a slash at its end: the header offers each already.
    const same = {
      site: onSite(website),
      donate: onSite(`${donateUrl}/`),
      volunteer: onSite(volunteerUrl),
    };
    expect(presentPersonSupport({ ...CLAIMED, support: same }, t)).toBeNull();
    // A page the header does not offer stands, alone.
    const give = onSite(`${website}/give`);
    const other = presentPersonSupport({ ...CLAIMED, support: { ...same, donate: give } }, t);
    expect(other?.links.map((link) => [link.id, link.href])).toEqual([['donate', give.url]]);
    expect(other?.header).toEqual([]);
    // Where the page draws no Donate button, the campaign's donation page is no repeat.
    const unoffered = presentPersonSupport(
      { ...CLAIMED, links: { ...CLAIMED.links, donate: null }, support: same },
      t,
    );
    expect(unoffered?.links).toEqual([]);
    expect(unoffered?.header.map((link) => link.id)).toEqual(['donate']);
    // The owner's own view has no Donate and no Volunteer button; its header link stays the site.
    const owner = presentPersonSupport(
      {
        ...OWN,
        support: {
          site: onSite(held(OWN.person.website)),
          donate: onSite(held(OWN.person.donateUrl)),
          volunteer: onSite(held(OWN.person.volunteerUrl)),
        },
      },
      t,
    );
    expect(owner?.links.map((link) => link.id)).toEqual(['donate', 'volunteer']);
    expect(owner?.header).toEqual([]);
  });
});

describe('errorSentence', () => {
  it('reads the sentence of the code', () => {
    expect(errorSentence('internal', t)).toBe(t('errors:internal'));
    expect(errorSentence('internal', t)).not.toBe('');
    expect(errorSentence('handle_change_too_soon', t)).toBe(t('errors:generic'));
  });
});
