import { createI18n } from '@citizenrun/shared';
import type {
  CandidacyStatus,
  PersonCandidacyView,
  PersonDetail,
  TFunction,
} from '@citizenrun/shared';
import { isValidElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { personDepthOf } from '@/lib/view-models/depth';
import type { SeatOfficeFacts } from '@/lib/view-models/depth';
import type { Proof } from '@/lib/view-models/depth.types';
import type { SupportLink } from '@/lib/view-models/win.types';
import { OfficeTile } from '@/ui/components/office-tile';
import type { FieldProofBind } from '@/ui/present/present-field-proof';

import {
  candidacyTagFor,
  outsideLinkDomain,
  presentCandidacy,
  presentPersonFacts,
  presentPersonHeader,
  presentPersonOfficeRow,
  presentPersonOrigin,
  presentPersonPartyProof,
  presentPersonPositions,
  presentPersonSupport,
  presentSeat,
  presentSeatSource,
} from './present-person';
import type { PersonHeaderParts, PositionsBind, PresentCtx } from './present-person';
import { errorSentence } from './use-person-t';

// The presenters name the office tile they hand to the row, and never draw it. The part that draws
// loads modules only a page or a phone can, and this project has neither, so it is stood in for by
// a component that draws nothing; its props are read here.
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));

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
  return { partisan, nextElection: null, nextElectionDetail: null };
}

/** The same person with these seats and no others. */
function withSeats(data: PersonReadyData, seats: PersonReadyData['seats']): PersonReadyData {
  return { ...withPerson(data, { seats: seats.map((each) => each.seat) }), seats };
}

const BIND: FieldProofBind = { onReport: null, onClose: () => undefined };

/** The header of a person, on the fixtures' day. */
function headerOf(data: PersonReadyData, now: Date = CTX.now): PersonHeaderParts {
  return presentPersonHeader(data, t, { ...CTX, now });
}

/** The header's line as a reader hears it, with the office's link as its words. */
function lineOf(data: PersonReadyData, now: Date = CTX.now): string | null {
  const { line } = headerOf(data, now);
  return line === null ? null : t(line.i18nKey, line.values).replace(/<\/?office>/gu, '');
}

/** A party label that names no party. */
function noParty(label: PersonDetail['partyLabel']): PersonDetail['partyLabel'] {
  return { ...label, kind: 'unknown', key: null, name: null, lines: [] };
}

/** The props of an element a presenter made. */
function propsOf(node: unknown): unknown {
  if (!isValidElement(node)) {
    throw new Error('the presenter made no element');
  }
  const element: ReactElement = node;
  return element.props;
}

function seat(over: Partial<PersonDetail['seats'][number]>): PersonReadyData['seats'][number] {
  const [first] = OFFICEHOLDER.seats;
  if (first === undefined) {
    throw new Error('the fixture has a seat');
  }
  return { ...first, seat: { ...first.seat, ...over } };
}

describe('presentPersonHeader', () => {
  it('one line names the office, its place and the party as a word', () => {
    // Who runs for an office is said to run for it, and it is a link to the office.
    expect(lineOf(CLAIMED)).toMatch(/^Running for Mayor\u00a0· Fixture Alder City/u);
    expect(headerOf(CLAIMED).line?.officeHref).toBe(`/office/${newestOf(CLAIMED).office.slug}`);
    // Who holds one is not.
    const known = dataOf(fixtures.personPartyKnown);
    expect(lineOf(known)).toBe('County Treasurer\u00a0· Fixture Wren County\u00a0· Democratic');
    // With no seat and no race there is no line.
    expect(headerOf(dataOf(fixtures.personNoCurrentSeat)).line).toBeNull();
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
    expect(headerOf(other).line?.values.party).toBe('Zz harvest party');
    // An independent is a party word like any other, and so is a fusion of two.
    expect(headerOf(dataOf(fixtures.personPresident)).line?.values.party).toBe('Independent');
    expect(headerOf(dataOf(fixtures.personFusion)).line?.values.party).toBe(
      'Democratic, Working families',
    );
  });

  it('where sources differ the line holds each party, and a note says so', () => {
    const header = headerOf(dataOf(fixtures.personPartyConflict));
    expect(header.line?.values.party).toBe('Democratic and Independent');
    expect(header.notes).toEqual([
      { text: 'Sources differ on party.', testID: 'person.party-note' },
    ]);
    expect(headerOf(dataOf(fixtures.personPartyKnown)).notes).toEqual([]);
  });

  it('nonpartisan judge', () => {
    const judge = dataOf(fixtures.personNonpartisanJudge);
    expect(headerOf(judge).line?.values.party).toBe('Nonpartisan');
    // The seat's ballot is what is said, whatever party the person has.
    const member = reread(judge, { party: 'democratic' }, ballot(false));
    expect(headerOf(member).line?.values.party).toBe('Nonpartisan');
  });

  it('a partisan seat with no party known says so once, in the line', () => {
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
    expect(lineOf(unknown)).toBe(
      'County Treasurer\u00a0· Fixture Wren County\u00a0· Party not known yet',
    );
    // The Facts group does not say it a second time.
    const facts = presentPersonFacts(unknown, t, CTX, BIND, true);
    expect(facts.known.map((fact) => fact.id)).toEqual(['since', 'termEnds']);
    expect(facts.missing.map((fact) => fact.id)).toEqual(['nextElection']);
  });

  it('no party is guessed where neither the party nor the ballot is known', () => {
    const blank = reread(OFFICEHOLDER, {
      party: null,
      partyLabel: noParty(OFFICEHOLDER.person.partyLabel),
      seats: OFFICEHOLDER.person.seats.map((each) => ({
        ...each,
        partyLabel: noParty(each.partyLabel),
      })),
    });
    expect(lineOf(blank)).toBe('County Treasurer\u00a0· Fixture Wren County');
    expect(headerOf(blank).line?.i18nKey).toBe('profile:person.officeLinePlain');
    expect(presentPersonPartyProof(blank, t, CTX, BIND)).toBeNull();
  });

  it('one tag says where the person stands', () => {
    // Newest first: the candidacy of the coming election, not the one lost before.
    expect(CLAIMED.person.candidacies.map((each) => each.status)).toEqual(['qualified', 'lost']);
    expect(headerOf(CLAIMED).tag).toEqual({ label: 'Qualified', variant: 'solid' });
    expect(headerOf(UNCLAIMED).tag).toEqual({ label: 'Filed', variant: 'solid' });
    expect(headerOf(OFFICEHOLDER).tag).toEqual({ label: 'In office', variant: 'solid' });
    expect(headerOf(dataOf(fixtures.personNoCurrentSeat)).tag).toBeNull();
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
      expect(headerOf(over).tag?.label, status).toBe(label);
      expect(lineOf(over), status).toMatch(/^County Treasurer\u00a0· Fixture Wren County/u);
    }
    // On the day of the election the person still runs, in every place that votes; after it, not,
    // even while the list still says "filed".
    expect(lineOf(noSeat, new Date('2027-11-03T09:00:00.000Z'))).toMatch(/^Running for /u);
    expect(lineOf(noSeat, new Date('2027-11-03T13:00:00.000Z'))).toMatch(
      /^County Treasurer\u00a0· /u,
    );
  });

  it('a holder whose race is over is in office, and one who runs is named by the race', () => {
    const [seat] = OFFICEHOLDER.seats;
    if (seat === undefined) throw new Error('the fixture has a seat');
    const holder = withSeats(CLAIMED, [{ ...seat, seat: { ...seat.seat, current: true } }]);
    expect(lineOf(holder)).toMatch(/^Running for Mayor/u);
    const after = new Date('2028-01-10T12:00:00.000Z');
    expect(headerOf(holder, after).tag).toEqual({ label: 'In office', variant: 'solid' });
    expect(lineOf(holder, after)).toMatch(/^County Treasurer\u00a0· /u);
    // The row beside the page names the office of the line, with its term or the election's day.
    expect(presentPersonOfficeRow(holder, t, CTX)).toMatchObject({
      row: {
        title: 'Mayor',
        subtitle: 'Election on Nov 2, 2027',
        href: headerOf(holder).line?.officeHref,
      },
      note: null,
    });
    expect(presentPersonOfficeRow(holder, t, { ...CTX, now: after })).toMatchObject({
      row: { title: 'County Treasurer', href: headerOf(holder, after).line?.officeHref },
      note: null,
    });
    expect(presentPersonOfficeRow(dataOf(fixtures.personNoCurrentSeat), t, CTX)).toBeNull();
  });

  it('the row beside the page dates the office by its own race, not by a later committee', () => {
    const [race] = CLAIMED.person.candidacies;
    if (race === undefined) throw new Error('the fixture has a candidacy');
    const committee = {
      ...race,
      status: 'committee_registered' as const,
      electionDate: '2030-11-05',
      office: { ...race.office, title: 'Governor' },
    };
    const both = withPerson(CLAIMED, { candidacies: [committee, race] });
    expect(presentPersonOfficeRow(both, t, CTX)?.row).toMatchObject({
      title: 'Mayor',
      subtitle: 'Election on Nov 2, 2027',
    });
    // With the race over and no seat held, the last one names the row and dates it.
    const after = { ...CTX, now: new Date('2028-01-10T12:00:00.000Z') };
    expect(presentPersonOfficeRow({ ...both, seats: [] }, t, after)?.row).toMatchObject({
      title: 'Governor',
      subtitle: 'Election on Nov 5, 2030',
    });
  });

  it('a person with no seat and no race has no party', () => {
    const former = dataOf(fixtures.personNoCurrentSeat);
    expect(former.person.party).toBe('democratic');
    expect(former.person.candidacies).toEqual([]);
    expect(headerOf(former).line).toBeNull();
    expect(presentPersonPartyProof(former, t, CTX, BIND)).toBeNull();
  });

  it('says where a page nobody has claimed came from, and nothing of the kind on a claimed one', () => {
    expect(UNCLAIMED.person.origin).toBe('filing');
    expect(presentPersonOrigin(UNCLAIMED, t)).toBe('Created from public filings');
    expect(presentPersonOrigin(withPerson(UNCLAIMED, { origin: 'bundle' }), t)).toBe(
      'Created from public records',
    );
    expect(presentPersonOrigin(withPerson(UNCLAIMED, { claimed: true }), t)).toBeNull();
    // A claimed profile whose owner is hidden from this viewer is claimed all the same.
    expect(
      presentPersonOrigin(withPerson(UNCLAIMED, { claimed: true, claimedBy: null }), t),
    ).toBeNull();
  });

  it('puts the website in the header link first', () => {
    expect(CLAIMED.person.website).toBe('https://example.test/okafor');
    expect(CLAIMED.claimedProfile?.link).toBe('https://example.test/dana');
    const header = headerOf(CLAIMED);
    expect(header.link).toEqual({ href: 'https://example.test/okafor', domain: 'example.test' });
    expect(header.linkTestID).toBe('person.website');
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
    ).toBe('Photo credit not known yet.');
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
    expect(shown.source).toEqual({
      href: 'https://example.test/filings/okafor-2027',
      domain: 'example.test',
    });
  });

  it('has no source row without a source', () => {
    expect(presentCandidacy({ ...base, sourceUrl: null }, t, CTX).source).toBeNull();
    // An address that is no https link is not offered as one.
    expect(
      presentCandidacy({ ...base, sourceUrl: 'http://example.test/list' }, t, CTX).source,
    ).toBeNull();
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

/** A proof that says its value was worked out from a result of that year. */
function fromResult(year: number | null): Proof {
  return {
    meta: null,
    derivedFrom: { kind: 'result', rule: 'result_winner', year, sourceUrl: null },
    cadence: null,
    conflict: null,
    asOf: null,
    stale: false,
  };
}

describe('presentSeat', () => {
  it('seat lines', () => {
    const current = presentSeat(seat({ current: true, since: '2019-01-01' }), null, t, CTX);
    expect(current.row.subtitle).toBe('Since 2019');
    expect(current.line).toBe('County Treasurer · since 2019');
    const ended = presentSeat(
      seat({ current: false, since: '2015-01-01', until: '2018-12-31' }),
      null,
      t,
      CTX,
    );
    expect(ended.row.subtitle).toBe('Until 2018');
    expect(ended.line).toBeNull();
    const unknown = presentSeat(seat({ current: true, since: null, until: null }), null, t, CTX);
    expect(unknown.row.subtitle).toBe('Start year not known yet');
    expect(unknown.line).toBeNull();
    // A past seat whose end is not known says no year it cannot stand behind.
    expect(
      presentSeat(seat({ current: false, since: '2015-01-01', until: null }), null, t, CTX).row
        .subtitle,
    ).toBe('Start year not known yet');
  });

  it('a row under the tiles that say the dates says the place, and keeps every other word', () => {
    const rowOf = (item: Parameters<typeof seat>[0]) => {
      const { row, line, note } = presentSeat(seat(item), null, t, CTX, true);
      return [row.subtitle, line, note];
    };
    const place = seat({}).seat.office.jurisdictionName;
    expect(rowOf({ current: true, since: '2019-01-01' })).toEqual([place, null, null]);
    // A start nobody knows has no tile, so the row still says so.
    expect(rowOf({ current: true, since: null, until: null })[0]).toBe('Start year not known yet');
    // The tile has the last day; that no successor is on file is the row's to say.
    expect(rowOf({ current: true, since: '2019-01-01', termEndedOn: '2026-10-31' })).toEqual([
      'Term ended, successor not confirmed',
      'County Treasurer · term ended, successor not confirmed',
      null,
    ]);
  });

  it('how often a source is checked is said beside a second source only if both are', () => {
    const cadenceOf = (name: 'daily' | null, end: 'daily' | 'weekly' | undefined) => {
      const named = dataOf(fixtures.personNameChecked).person.seats[0]?.nameProof ?? null;
      const [ended, ...others] = dataOf(fixtures.personTermEnded).seats;
      const meta = ended?.seat.fieldMeta.termEndedOn;
      if (named === null || ended === undefined || meta === undefined) {
        throw new Error('the seats have their proofs');
      }
      const changed = {
        ...ended.seat,
        nameProof: { ...named, cadence: name },
        fieldMeta: { ...ended.seat.fieldMeta, termEndedOn: { ...meta, cadence: end } },
      };
      const seats = [changed, ...others.map((each) => each.seat)];
      const data = reread(dataOf(fixtures.personTermEnded), { seats });
      const [first] = data.seats;
      return first === undefined
        ? undefined
        : presentSeatSource(first, data.depth.seats[0] ?? null, t, CTX, BIND)?.proof.cadence;
    };
    expect(cadenceOf('daily', 'daily')).toBe('Checked daily');
    expect(cadenceOf('daily', 'weekly')).toBeNull();
    expect(cadenceOf('daily', undefined)).toBeNull();
    expect(cadenceOf(null, 'daily')).toBeNull();
  });

  it('seats with term ends', () => {
    const data = dataOf(fixtures.personTermEnds);
    const [treasurer, deputy] = data.seats.map((item, index) =>
      presentSeat(item, data.depth.seats[index] ?? null, t, IN_TERM),
    );
    // The seat held now: the year it began and the day its term ends.
    expect(treasurer?.row.title).toBe('County Treasurer');
    expect(treasurer?.row.subtitle).toBe('Since 2019 · term ends Jan 4, 2027');
    expect(treasurer?.line).toBe('County Treasurer · since 2019, term ends Jan 4, 2027');
    // Its dates were read, not worked out: no note.
    expect(treasurer?.note).toBeNull();
    // The seat that ended reads its year, whatever its term was to be.
    expect(deputy?.row.subtitle).toBe('Until 2018');
    expect(deputy?.line).toBeNull();
    expect(deputy?.note).toBeNull();
  });

  it('a term end with no start, and a start with a term end', () => {
    const endOnly = presentSeat(
      seat({ current: true, since: null, termEnd: '2029-01-02' }),
      null,
      t,
      CTX,
    );
    expect(endOnly.row.subtitle).toBe('Term ends Jan 2, 2029');
    expect(endOnly.line).toBe('County Treasurer · term ends Jan 2, 2029');
    const both = presentSeat(
      seat({ current: true, since: '2021-01-04', termEnd: '2029-01-02' }),
      null,
      t,
      CTX,
    );
    expect(both.line).toContain('since 2021, term ends Jan 2, 2029');
  });

  it('a term that ended with no successor on file has the mark, then a holder nobody knows', () => {
    const ended = {
      since: '2023-01-02',
      until: null,
      termEnd: '2027-01-04',
      termEndedOn: '2027-01-04',
      governmentEndedOn: null,
    };
    const marked = seat({ ...ended, current: true });
    const shown = presentSeat(marked, null, t, CTX);
    expect(shown.row.subtitle).toBe('Term ended, successor not confirmed');
    expect(shown.line).toBe('County Treasurer · term ended, successor not confirmed');
    expect(shown.note).toBe('Term ran to Jan 4, 2027');
    const after = presentSeat(seat({ ...ended, current: false }), null, t, CTX);
    expect(after.row.subtitle).toBe('Term ended Jan 4, 2027 · holder not known yet');
    expect(after.line).toBeNull();
    // Neither the header's tag nor a fact says the person is in office.
    const data = reread(OFFICEHOLDER, { candidacies: [], seats: [marked.seat] });
    expect(headerOf(data).tag).toEqual({ label: 'Term ended', variant: 'outline' });
    // The row beside the tabs says the day too, so the first screen says when the term ended.
    expect(presentPersonOfficeRow(data, t, CTX)).toMatchObject({
      row: { subtitle: 'Term ended, successor not confirmed' },
      note: 'Term ran to Jan 4, 2027',
    });
    const { known: facts } = presentPersonFacts(data, t, CTX, BIND, false);
    const labels = facts.map((fact) => fact.label);
    expect(labels).toEqual(expect.arrayContaining(['Took office', 'Term ran to']));
    expect(labels).not.toContain('In office since');
    const gone = reread(data, { seats: [{ ...marked.seat, current: false }] });
    expect(headerOf(gone).tag).toBeNull();
  });

  it('a term end that is past is never said as ahead, by the calendar of the office', () => {
    const held = seat({ current: true, since: '2021-01-04', termEnd: '2026-12-31' });
    const zoned = { ...held, seat: { ...held.seat, timezone: 'America/New_York' } };
    const said = (item: typeof zoned, now: string): { subtitle: unknown; line: string | null } => {
      const { row, line } = presentSeat(item, null, t, { ...CTX, now: new Date(now) });
      return { subtitle: row.subtitle, line };
    };
    const ahead = {
      subtitle: 'Since 2021 · term ends Dec 31, 2026',
      line: 'County Treasurer · since 2021, term ends Dec 31, 2026',
    };
    const past = {
      subtitle: 'Since 2021 · term ran to Dec 31, 2026',
      line: 'County Treasurer · since 2021, term ran to Dec 31, 2026',
    };
    expect(said(zoned, '2026-12-30T17:00:00Z')).toEqual(ahead);
    expect(said(zoned, '2026-12-31T17:00:00Z')).toEqual(ahead);
    // 02:00 UTC on January 1 is still the last day in New York.
    expect(said(zoned, '2027-01-01T02:00:00Z')).toEqual(ahead);
    expect(said(zoned, '2027-01-01T17:00:00Z')).toEqual(past);
    // 06:00 UTC is January 1 in New York and December 31 in Honolulu.
    const honolulu = { ...held, seat: { ...held.seat, timezone: 'Pacific/Honolulu' } };
    expect(said(zoned, '2027-01-01T06:00:00Z')).toEqual(past);
    expect(said(honolulu, '2027-01-01T06:00:00Z')).toEqual(ahead);
    // With no start year the end stands alone.
    const endOnly = { ...zoned, seat: { ...zoned.seat, since: null } };
    expect(said(endOnly, '2027-01-01T17:00:00Z')).toEqual({
      subtitle: 'Term ran to Dec 31, 2026',
      line: 'County Treasurer · term ran to Dec 31, 2026',
    });
  });

  it('nobody is said to be in office past the last day of their term', () => {
    const held = { current: true, since: '2021-01-04', termEnd: '2027-01-04', until: null };
    const page = (...seats: Partial<PersonDetail['seats'][number]>[]) =>
      reread(OFFICEHOLDER, { candidacies: [], seats: seats.map((each) => seat(each).seat) });
    const ran = page(held);
    expect(headerOf(ran, IN_TERM.now).tag?.label).toBe('In office');
    expect(headerOf(ran).tag).toBeNull();
    expect(presentPersonOfficeRow(ran, t, CTX)?.row.subtitle).toBe(
      'Since 2021 · term ran to Jan 4, 2027',
    );
    // Another seat still in its term keeps the tag.
    expect(headerOf(page({ ...held, termEnd: '2029-01-04' }, held)).tag?.label).toBe('In office');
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
      const { row, line } = presentSeat(first, data.depth.seats[0] ?? null, t, { ...CTX, now });
      const { known: tiles } = presentPersonFacts(data, t, { ...CTX, now }, BIND, false);
      const tile = (id: string) => tiles.find((fact) => fact.id === id);
      return {
        row: row.subtitle,
        line,
        tag: headerOf(data, now).tag?.label ?? null,
        since: tile('since')?.label,
        end: tile('termEnds')?.value.text ?? null,
      };
    };
    expect(said({}, IN_TERM.now)).toEqual({
      row: 'Since 2021',
      line: 'County Treasurer · since 2021',
      tag: 'In office',
      since: 'In office since',
      end: null,
    });
    // Past it nobody is said to be in office, and the day stays unsaid.
    expect(said({})).toEqual({
      row: 'Took office 2021',
      line: 'County Treasurer · took office 2021',
      tag: null,
      since: 'Took office',
      end: null,
    });
    expect(said({}, CTX.now, null)).toMatchObject({
      row: 'Last known holder',
      line: 'County Treasurer · last known holder',
    });
    // One whose page is kept back is stated.
    expect(said({ sourceWithheld: true })).toMatchObject({
      row: 'Since 2021 · term ran to Jan 4, 2027',
      end: 'Jan 4, 2027',
    });
  });

  it('the fact tile of a term that is over is labelled as past', () => {
    const data = dataOf(fixtures.personTermEnds);
    const labelOn = (now: string): string | undefined =>
      presentPersonFacts(data, t, { ...CTX, now: new Date(now) }, BIND, false).known.find(
        (fact) => fact.id === 'termEnds',
      )?.label;
    expect(labelOn('2027-01-04T18:00:00Z')).toBe('Term ends');
    expect(labelOn('2027-01-05T18:00:00Z')).toBe('Term ran to');
  });

  it('a term end read with low confidence is stated as any other, on both sides of its day', () => {
    const data = dataOf(fixtures.personTermEnds);
    const low = {
      ...data,
      person: {
        ...data.person,
        seats: data.person.seats.map((each) => ({
          ...each,
          fieldMeta: {
            ...each.fieldMeta,
            termEnd: {
              sourceUrl: 'https://www.wrencounty.example/officials',
              quote: null,
              confidence: 'low' as const,
              checkedAt: '2026-11-09T15:00:00.000Z',
              ruleCitation: null,
              asOf: '2026-11-09',
              stale: false,
              secondSourceUrl: null,
              conflict: null,
            },
          },
        })),
      },
    };
    const reread = { ...low, depth: personDepthOf(low.person) };
    const endOn = (now: string) =>
      presentPersonFacts(reread, t, { ...CTX, now: new Date(now) }, BIND, false).known.find(
        (fact) => fact.id === 'termEnds',
      );
    expect(endOn('2027-01-04T18:00:00Z')).toMatchObject({
      label: 'Term ends',
      value: { text: 'Jan 4, 2027' },
    });
    expect(endOn('2027-01-05T18:00:00Z')).toMatchObject({
      label: 'Term ran to',
      value: { text: 'Jan 4, 2027' },
      proof: { confidenceLevel: 'low' },
    });
  });

  it('a date worked out from a result says so under the term', () => {
    const item = seat({ current: true, since: '2021-01-04', termEnd: '2029-01-02' });
    const officeId = item.seat.office.id;
    const derivedEnd = presentSeat(
      item,
      {
        officeId,
        name: null,
        since: { value: '2021-01-04', proof: null },
        termEndsOn: { value: '2029-01-02', proof: fromResult(2024) },
        termEndedOn: { value: null, proof: null },
      },
      t,
      CTX,
    );
    expect(derivedEnd.note).toBe('From the 2024 result.');
    // A result whose year is not sent names no year.
    const undated = presentSeat(
      item,
      {
        officeId,
        name: null,
        since: { value: '2021-01-04', proof: fromResult(null) },
        termEndsOn: { value: '2029-01-02', proof: null },
        termEndedOn: { value: null, proof: null },
      },
      t,
      CTX,
    );
    expect(undated.note).toBe('From an election result.');
    // A seat that ended draws no term, so it carries no note about one.
    const ended = presentSeat(
      seat({ current: false, since: '2015-01-01', until: '2018-12-31', termEnd: '2018-12-31' }),
      {
        officeId,
        name: null,
        since: { value: '2015-01-01', proof: null },
        termEndsOn: { value: '2018-12-31', proof: fromResult(2014) },
        termEndedOn: { value: null, proof: null },
      },
      t,
      CTX,
    );
    expect(ended.note).toBeNull();
  });

  it('the row is the plain office tile, the title and a way to the office', () => {
    const [first] = OFFICEHOLDER.seats;
    if (first === undefined) {
      throw new Error('the fixture has a seat');
    }
    const { row } = presentSeat(first, null, t, CTX);
    expect(isValidElement(row.leading) ? row.leading.type : null).toBe(OfficeTile);
    expect(propsOf(row.leading)).toEqual({ illustration: null, size: 'md' });
    expect(row.title).toBe('County Treasurer');
    expect(row.trailing).toEqual({ kind: 'chevron' });
    expect(row.href).toBe('/office/county-treasurer-wren');
    expect(row.testID).toBe('person.seat-county-treasurer-wren');
    // The place is in the header; a row never repeats it.
    expect(JSON.stringify([row.title, row.subtitle])).not.toContain('Wren County');
  });
});

describe('presentPersonFacts', () => {
  it('facts tiles carry proofs', () => {
    const data = dataOf(fixtures.personTermEnds);
    const { known: facts, missing } = presentPersonFacts(data, t, IN_TERM, BIND, false);
    expect(missing).toEqual([]);
    expect(facts.map((fact) => [fact.id, fact.label, fact.value.text])).toEqual([
      ['party', 'Party', 'Democratic'],
      ['since', 'In office since', '2019'],
      ['termEnds', 'Term ends', 'Jan 4, 2027'],
      ['nextElection', 'Next election for this seat', 'Apr 6, 2027'],
    ]);
    expect(facts.map((fact) => fact.testID)).toEqual([
      'person.facts-party',
      'person.facts-since',
      'person.facts-termEnds',
      'person.facts-nextElection',
    ]);
    const [party, since, termEnds, nextElection] = facts;
    // The party: where it was read, the text it was read from, and the day.
    expect(party?.proof).toMatchObject({
      label: 'Party',
      value: 'Democratic',
      confidence: 'High confidence',
      disputed: null,
      onReport: null,
    });
    expect(party?.proof?.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: 'https://wrencounty.example/officials/roster',
        quote: 'Carol Wynn (Democratic), County Treasurer.',
        checked: 'Checked Nov 9, 2026',
        value: null,
      },
    ]);
    expect(nextElection?.proof?.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: 'https://wrencounty.example/elections/calendar',
        quote: 'The general election is April 6, 2027.',
        checked: 'Checked Nov 9, 2026',
        value: null,
      },
    ]);
    // A seat's dates come with no source of their own: their tiles open nothing and add no caption.
    expect(since?.proof).toBeNull();
    expect(termEnds?.proof).toBeNull();
    expect(facts.map((fact) => fact.mark)).toEqual([null, null, null, null]);
    // Closing a proof goes through the page's own binding.
    expect(party?.proof?.onClose).toBe(BIND.onClose);
  });

  it('sources that differ mark the party tile and name each source in its proof', () => {
    const facts = presentPersonFacts(dataOf(fixtures.personPartyConflict), t, CTX, BIND, false);
    const party = facts.known.find((fact) => fact.id === 'party');
    expect(party?.value.text).toBe('Democratic and Independent');
    expect(party?.mark).toEqual({ kind: 'disputed', text: 'Sources differ.' });
    expect(party?.proof?.disputed).toBe(
      'These sources disagree. We show both until one is corrected.',
    );
    expect(party?.proof?.sources.map((source) => [source.publisher, source.value])).toEqual([
      ['wrencounty.example', 'Democratic'],
      ['example.test', 'Independent'],
    ]);
  });

  it('what no source gives reads not known yet, once, and is no tile', () => {
    // The minimal page: the start is known, the term's end and the election are not. The party has
    // no footing to open, and the header names it.
    const facts = presentPersonFacts(OFFICEHOLDER, t, CTX, BIND, false);
    expect(facts.known.map((fact) => [fact.id, fact.value.text, fact.proof])).toEqual([
      ['since', '2019', null],
    ]);
    expect(facts.missing).toEqual([
      { id: 'termEnds', text: 'Term ends: not known yet', testID: 'person.facts-termEnds' },
      {
        id: 'nextElection',
        text: 'Next election for this seat: not known yet',
        testID: 'person.facts-nextElection',
      },
    ]);
    // A start nobody knows is said by the seat's own row, and is no tile.
    const data = dataOf(fixtures.personAllUnknown);
    expect(data.seats[0]?.seat.since).toBeNull();
    const none = presentPersonFacts(data, t, CTX, BIND, false);
    expect([...none.known, ...none.missing].map((fact) => fact.id)).not.toContain('since');
  });

  it('the next election waits for the office of the seat', () => {
    const loading: PersonReadyData = { ...OFFICEHOLDER, seatPending: true };
    const facts = presentPersonFacts(loading, t, CTX, BIND, false);
    expect(facts.known.map((fact) => fact.id)).toEqual(['since']);
    expect(facts.missing.map((fact) => fact.id)).toEqual(['termEnds']);
  });

  it('a party of two words takes a whole row on a phone', () => {
    const fusion = dataOf(fixtures.personFusion);
    expect(presentPersonFacts(fusion, t, CTX, BIND, true).known[0]).toMatchObject({
      id: 'party',
      value: { text: 'Democratic, Working families' },
      form: 'wide',
    });
    expect(presentPersonFacts(fusion, t, CTX, BIND, false).known[0]?.form).toBe('plain');
    // One word stays half a row.
    const single = dataOf(fixtures.personTermEnds);
    expect(presentPersonFacts(single, t, CTX, BIND, true).known[0]?.form).toBe('plain');
  });

  it('a seat on a nonpartisan ballot says so, with where that was read', () => {
    const judge = dataOf(fixtures.personNonpartisanJudge);
    const { known: facts } = presentPersonFacts(judge, t, CTX, BIND, false);
    expect(facts.map((fact) => [fact.id, fact.value.text])).toEqual([
      ['party', 'Nonpartisan'],
      ['since', '2014'],
      ['termEnds', 'Jan 1, 2029'],
      ['nextElection', 'Nov 7, 2028'],
    ]);
    expect(facts[0]?.proof?.sources.map((source) => source.publisher)).toEqual([
      'wrencounty.example',
    ]);
  });

  it('no seat, no facts', () => {
    const former = dataOf(fixtures.personNoCurrentSeat);
    expect(former.seats.some((each) => each.seat.current)).toBe(false);
    expect(former.person.candidacies).toEqual([]);
    expect(presentPersonFacts(former, t, CTX, BIND, false)).toEqual({ known: [], missing: [] });
  });

  it('a candidate with no seat and no source for the party has no facts', () => {
    const candidate = reread(UNCLAIMED, { seats: [] });
    expect(candidate.person.candidacies.length).toBeGreaterThan(0);
    const facts = presentPersonFacts(candidate, t, CTX, BIND, false);
    // The header names the party; a tile with no footing would only say it again.
    expect(headerOf(candidate).line?.values.party).toBe('Democratic');
    expect(facts).toEqual({ known: [], missing: [] });
  });
});

/** A field the fixture is known to hold. */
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
    if (shown?.kind !== 'summaries') {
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
    // A model's sentence is drawn as sent, with what it is based on and the words it quotes.
    expect(housing.text).toBe('Voted for each of the 3 fixture resolutions on this issue.');
    expect(housing.basis).toBe('Based on 3 votes and 1 statement.');
    expect(housing.provenance).toBe(
      'Summarized by an AI model from the record. Medium confidence.',
    );
    expect(housing.quotes).toEqual([
      {
        text: 'Fixture words on keeping assessments fair for renters.',
        meta: 'Statement, Oct 1, 2026',
        url: 'https://example.test/fixture-words/carol-wynn',
        host: 'example.test',
      },
    ]);
    // A fixed rule's sentences are written from the record, of the person by name.
    expect(taxes.text).toContain('Carol Wynn');
    expect(taxes.text).toContain('Fixture Ord. 2026-14');
    expect(taxes.text).not.toContain('office:');
    expect(taxes.basis).toBe('Based on 7 votes.');
    expect(taxes.provenance).toBe('Written from the record by a fixed rule.');
    expect(taxes.quotes).toEqual([]);
    // The two are the same props: who wrote a summary changes no part of its frame.
    expect(Object.keys(taxes).sort()).toEqual(Object.keys(housing).sort());
    // Quotes open by issue, and only where there are quotes to open.
    expect(shown.summaries.map((each) => each.open)).toEqual([false, true, false]);
    breaks.onToggle();
    expect(onToggle.mock.calls).toEqual([['corporate-subsidies']]);
  });

  it('none sentence for an empty list', () => {
    const none = dataOf(fixtures.personPositionsNone);
    expect(none.positions).toEqual([]);
    expect(presentPersonPositions(none, t, CTX, CLOSED)).toEqual({
      heading: 'On your issues',
      kind: 'none',
      text: 'No summary yet: there are no votes, bills or statements on your issues to summarize.',
    });
  });

  it("calls no issue a visitor's own", () => {
    const visitor: PersonReadyData = {
      ...POSITIONS,
      publicPage: dataOf(fixtures.personLoggedOut).publicPage,
    };
    expect(presentPersonPositions(visitor, t, CTX, CLOSED)?.heading).toBe('On the issues');
    expect(presentPersonPositions({ ...visitor, positions: [] }, t, CTX, CLOSED)).toEqual({
      heading: 'On the issues',
      kind: 'none',
      text: 'No summary yet: there are no votes, bills or statements to summarize.',
    });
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

  it('campaign links with their source', () => {
    // The three pages in one order, each with the site it opens, then where they were read.
    expect(presentPersonSupport(SUPPORT, t, CTX)).toEqual({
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
      source: {
        text: 'Links from public records, checked Nov 9, 2026.',
        pages: [
          {
            href: 'https://example.test/fixture-state-finance/carol-wynn',
            label: 'Source: example.test',
            testID: 'person.support-source-1',
          },
        ],
      },
    });
    // Read on the campaign's own site: the sentence says so, and the site is not named again.
    const site = onSite(CAMPAIGN);
    const own = presentPersonSupport(
      { ...SUPPORT, support: { site, donate: null, volunteer: null } },
      t,
      CTX,
    );
    expect(own?.links.map((link) => link.id)).toEqual(['site']);
    expect(own?.source).toEqual({
      text: "Links from the campaign's own site, checked Nov 9, 2026.",
      pages: [],
    });
    // Read in both places: one sentence for both, with the oldest check among the links.
    const filed = onSite(`${CAMPAIGN}/donate`, {
      sourceKind: 'fec_form1',
      sourceUrl: 'https://example.test/fixture-form-1',
      checkedAt: '2026-10-02T23:30:00.000Z',
    });
    const both = presentPersonSupport(
      { ...SUPPORT, support: { site, donate: filed, volunteer: null } },
      t,
      CTX,
    );
    expect(both?.source).toEqual({
      text: "Links from the campaign's own site and from public records, checked Oct 2, 2026.",
      pages: [
        {
          href: 'https://example.test/fixture-form-1',
          label: 'Source: example.test',
          testID: 'person.support-source-1',
        },
      ],
    });
    // No links, and a retired profile: nothing.
    expect(OFFICEHOLDER.support).toBeNull();
    expect(presentPersonSupport(OFFICEHOLDER, t, CTX)).toBeNull();
    const retired = withPerson(SUPPORT, { retiredAt: '2027-01-05T00:00:00.000Z' });
    expect(presentPersonSupport(retired, t, CTX)).toBeNull();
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
    expect(presentPersonSupport({ ...CLAIMED, support: same }, t, CTX)).toBeNull();
    // A page the header does not offer stands, alone.
    const give = onSite(`${website}/give`);
    const other = presentPersonSupport({ ...CLAIMED, support: { ...same, donate: give } }, t, CTX);
    expect(other?.links.map((link) => [link.id, link.href])).toEqual([['donate', give.url]]);
    expect(other?.header).toEqual([]);
    // Where the page draws no Donate button, the campaign's donation page is no repeat.
    const unoffered = presentPersonSupport(
      { ...CLAIMED, links: { ...CLAIMED.links, donate: null }, support: same },
      t,
      CTX,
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
      CTX,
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
