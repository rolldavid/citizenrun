import { createI18n } from '@citizenrun/shared';
import type { CandidacyStatus, CandidacyView, PersonDetail, TFunction } from '@citizenrun/shared';
import { isValidElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { personDepthOf } from '@/lib/view-models/depth';
import type { SeatOfficeFacts } from '@/lib/view-models/depth';
import type { Proof } from '@/lib/view-models/depth.types';
import { OfficeTile } from '@/ui/components/office-tile';
import type { FieldProofBind } from '@/ui/present/present-field-proof';

import {
  candidacyTagFor,
  outsideLinkDomain,
  presentCandidacy,
  presentPersonFacts,
  presentPersonHeader,
  presentPersonPartyProof,
  presentSeat,
} from './present-person';
import type { PresentCtx } from './present-person';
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

/** The newest candidacy of a fixture's person. */
function newestOf(data: PersonReadyData): CandidacyView {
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

const BIND: FieldProofBind = { onReport: null, onClose: () => undefined };

/** The tags of a header as their words and forms. */
function tagsOf(data: PersonReadyData): readonly unknown[] {
  return presentPersonHeader(data, t).tags;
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
  it('header lines', () => {
    expect(presentPersonHeader(OFFICEHOLDER, t).lines).toEqual([
      'County Treasurer, Fixture Wren County',
    ]);
    expect(presentPersonHeader(dataOf(fixtures.personFromFilings), t).lines).toEqual([
      'County Treasurer, Fixture Wren County',
      'Created from public filings',
    ]);
    // A claimed profile is its owner's, whatever it was made from.
    const claimed = withPerson(dataOf(fixtures.personFromFilings), { claimed: true });
    expect(presentPersonHeader(claimed, t).lines).toEqual([
      'County Treasurer, Fixture Wren County',
    ]);
    // With no office held now there is no office line.
    expect(presentPersonHeader(dataOf(fixtures.personRetired), t).lines).toEqual([]);
  });

  it('party tag in the header', () => {
    const known = dataOf(fixtures.personPartyKnown);
    expect(tagsOf(known)).toEqual([{ text: 'Democratic', variant: 'neutral', part: 'party' }]);
    expect(presentPersonHeader(known, t).lines).toEqual(['County Treasurer, Fixture Wren County']);
    // A party the catalog has no word for is shown as it is stored.
    const other = reread(OFFICEHOLDER, {
      party: 'zz_harvest_party',
      partyLabel: { ...OFFICEHOLDER.person.partyLabel, key: 'zz_harvest_party' },
      seats: OFFICEHOLDER.person.seats.map((each) => ({
        ...each,
        partyLabel: { ...each.partyLabel, key: 'zz_harvest_party' },
      })),
    });
    expect(tagsOf(other)).toEqual([
      { text: 'zz harvest party', variant: 'neutral', part: 'party' },
    ]);
    // An independent is a party word like any other.
    expect(tagsOf(dataOf(fixtures.personPresident))).toEqual([
      { text: 'Independent', variant: 'neutral', part: 'party' },
    ]);
  });

  it('two tags and the note', () => {
    const header = presentPersonHeader(dataOf(fixtures.personPartyConflict), t);
    expect(header.tags).toEqual([
      { text: 'Democratic', variant: 'neutral', part: 'party' },
      { text: 'Independent', variant: 'neutral', part: 'party' },
    ]);
    // The note is the last of the lines, under its own id.
    expect(header.lines).toEqual([
      'County Treasurer, Fixture Wren County',
      'Sources differ on party.',
    ]);
    expect(header.partTestIDs?.lines).toEqual([null, 'person.party-note']);
  });

  it('nonpartisan judge', () => {
    const judge = dataOf(fixtures.personNonpartisanJudge);
    expect(tagsOf(judge)).toEqual([{ text: 'Nonpartisan', variant: 'neutral', part: 'party' }]);
    // The seat's ballot is what is said, whatever party the person has.
    const member = reread(judge, { party: 'democratic' }, ballot(false));
    expect(tagsOf(member)).toEqual([{ text: 'Nonpartisan', variant: 'neutral', part: 'party' }]);
  });

  it('fusion', () => {
    expect(tagsOf(dataOf(fixtures.personFusion))).toEqual([
      { text: 'Democratic, working families', variant: 'neutral', part: 'party' },
    ]);
  });

  it('a partisan seat with no party known says so once, in the dashed tag', () => {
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
    expect(tagsOf(unknown)).toEqual([
      { text: 'Party not known yet', variant: 'unknown', part: 'party' },
    ]);
    expect(presentPersonHeader(unknown, t).lines).toEqual([
      'County Treasurer, Fixture Wren County',
    ]);
    // The Facts group does not say it a second time.
    expect(presentPersonFacts(unknown, t, CTX, BIND, true).map((fact) => fact.id)).toEqual([
      'since',
      'termEnds',
      'nextElection',
    ]);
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
    expect(tagsOf(blank)).toEqual([]);
    expect(presentPersonPartyProof(blank, t, CTX, BIND)).toBeNull();
  });

  it('the status of the newest candidacy stands first, then the party', () => {
    expect(UNCLAIMED.person.party).toBe('democratic');
    expect(tagsOf(UNCLAIMED)).toEqual([
      { text: 'Filed', variant: 'solid', part: 'status' },
      { text: 'Democratic', variant: 'neutral', part: 'party' },
    ]);
    // Newest first: the candidacy of the coming election, not the one lost before.
    expect(CLAIMED.person.candidacies.map((each) => each.status)).toEqual(['qualified', 'lost']);
    expect(tagsOf(CLAIMED)[0]).toEqual({ text: 'Qualified', variant: 'solid', part: 'status' });
    // A status that is over is a neutral tag, as a party is: its place tells them apart.
    const lost = withPerson(UNCLAIMED, {
      candidacies: UNCLAIMED.person.candidacies.map((each) => ({ ...each, status: 'lost' })),
    });
    expect(tagsOf(lost)[0]).toEqual({ text: 'Lost', variant: 'neutral', part: 'status' });
    // The tags carry their own ids, so the header names none for them.
    expect(presentPersonHeader(CLAIMED, t).partTestIDs?.tag).toBeUndefined();
  });

  it('a person with no seat and no race has no party tag', () => {
    const former = dataOf(fixtures.personNoCurrentSeat);
    expect(former.person.party).toBe('democratic');
    expect(former.person.candidacies).toEqual([]);
    expect(tagsOf(former)).toEqual([]);
    expect(presentPersonPartyProof(former, t, CTX, BIND)).toBeNull();
  });

  it('the office line is the office run for, else the office held', () => {
    expect(presentPersonHeader(CLAIMED, t).lines).toEqual(['Mayor, Fixture Alder City']);
    const noCandidacy = withPerson(CLAIMED, { candidacies: [] });
    expect(presentPersonHeader(noCandidacy, t).lines).toEqual([
      'City Council Member, Fixture Alder City',
    ]);
  });

  it('writes Created from public filings only on an unclaimed filing profile', () => {
    const unclaimed = presentPersonHeader(UNCLAIMED, t);
    expect(UNCLAIMED.person.origin).toBe('filing');
    expect(unclaimed.lines).toEqual([
      'County Treasurer, Fixture Wren County',
      'Created from public filings',
    ]);
    // The line carries its part id at its own place, and no other line carries one.
    expect(unclaimed.partTestIDs?.lines).toEqual([null, 'person.unclaimed-note']);
    const claimed = presentPersonHeader(withPerson(UNCLAIMED, { claimed: true }), t);
    expect(claimed.lines).toEqual(['County Treasurer, Fixture Wren County']);
    expect(claimed.partTestIDs?.lines).toEqual([null]);
    // A claimed profile whose owner is hidden from this viewer is claimed all the same.
    const hidden = presentPersonHeader(
      withPerson(UNCLAIMED, { claimed: true, claimedBy: null }),
      t,
    );
    expect(hidden.lines).not.toContain('Created from public filings');
    const bundle = presentPersonHeader(withPerson(UNCLAIMED, { origin: 'bundle' }), t);
    expect(bundle.lines).not.toContain('Created from public filings');
  });

  it('puts the website in the header link first', () => {
    expect(CLAIMED.person.website).toBe('https://example.test/okafor');
    expect(CLAIMED.claimedProfile?.link).toBe('https://example.test/dana');
    const header = presentPersonHeader(CLAIMED, t);
    expect(header.link).toEqual({ href: 'https://example.test/okafor', domain: 'example.test' });
    expect(header.partTestIDs?.link).toBe('person.website');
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
    expect(presentPersonHeader(data, t).link).toEqual({
      href: 'https://owner.example.test/me',
      domain: 'owner.example.test',
    });
    // Neither a website nor an owner's link: no link.
    expect(presentPersonHeader({ ...data, claimedProfile: null }, t).link).toBeNull();
  });

  it("a claimed profile shows its owner's handle and bio", () => {
    const header = presentPersonHeader(CLAIMED, t);
    expect(header.handle).toBe('test_dana');
    expect(header.bio).toBe('Fixture bio for a claimed candidate.');
    // Until the owner's profile has answered there is no bio to show.
    expect(presentPersonHeader({ ...CLAIMED, claimedProfile: null }, t).bio).toBeNull();
    expect(presentPersonHeader(UNCLAIMED, t).handle).toBeNull();
    expect(presentPersonHeader(UNCLAIMED, t).bio).toBeNull();
  });

  it('adds the pending photo line for the owner', () => {
    expect(presentPersonHeader(dataOf(fixtures.personOwnPhotoPending), t).note).toBe(
      'Your new photo is being checked.',
    );
    expect(OWN.owner?.photoPending).toBe(false);
    expect(presentPersonHeader(OWN, t).note).toBeNull();
    expect(presentPersonHeader(CLAIMED, t).note).toBeNull();
  });

  it("uses the owner's avatar when the person has no photo", () => {
    const avatar = CLAIMED.person.claimedBy?.avatar ?? null;
    if (avatar === null) {
      throw new Error('the fixture owner has an avatar');
    }
    const header = presentPersonHeader(withPerson(CLAIMED, { photo: null }), t);
    expect(header.image).toEqual({ key: avatar.key, url: avatar.url });
    // The owner's picture is no photo from public records: nothing is credited.
    expect(header.photoCredit).toBeNull();
    // With neither, the initials stand.
    const none = withPerson(CLAIMED, { photo: null, claimedBy: null });
    expect(presentPersonHeader(none, t).image).toBeNull();
  });

  it("the owner's own photo carries no credit line", () => {
    expect(CLAIMED.person.photo).not.toBeNull();
    expect(CLAIMED.person.photoSource).toBe('owner');
    expect(presentPersonHeader(CLAIMED, t).photoCredit).toBeNull();
  });

  it('the followers are one whole sentence', () => {
    expect(presentPersonHeader(CLAIMED, t).stats).toEqual([
      { id: 'followers', text: '31 followers' },
    ]);
    expect(presentPersonHeader(withPerson(CLAIMED, { followerCount: 1 }), t).stats).toEqual([
      { id: 'followers', text: '1 follower' },
    ]);
  });

  it('photo credit', () => {
    const credited = dataOf(fixtures.personPhotoCredit);
    const header = presentPersonHeader(credited, t);
    expect(header.photoCredit).toBe('Photo: Fixture Photographer, CC-BY-4.0.');
    expect(header.image).toEqual({
      key: credited.person.photo?.key,
      url: credited.person.photo?.url,
    });
    expect(presentPersonHeader(withPerson(credited, { photoLicense: null }), t).photoCredit).toBe(
      'Photo: Fixture Photographer.',
    );
    expect(
      presentPersonHeader(withPerson(credited, { photoCredit: null, photoLicense: null }), t)
        .photoCredit,
    ).toBe('Photo credit not known yet.');
    // No photo: the initials, and nothing to credit even when a credit is stored.
    const noPhoto = presentPersonHeader(withPerson(credited, { photo: null }), t);
    expect(noPhoto.photoCredit).toBeNull();
    expect(noPhoto.image).toBeNull();
  });

  it('the website is a link only when it is an https address', () => {
    expect(presentPersonHeader(OFFICEHOLDER, t).link).toEqual({
      href: 'https://carolwynn.example',
      domain: 'carolwynn.example',
    });
    const www = withPerson(OFFICEHOLDER, { website: 'https://www.carolwynn.example/about' });
    expect(presentPersonHeader(www, t).link).toEqual({
      href: 'https://www.carolwynn.example/about',
      domain: 'carolwynn.example',
    });
    for (const website of ['http://carolwynn.example', 'carolwynn.example', null]) {
      expect(
        presentPersonHeader(withPerson(OFFICEHOLDER, { website }), t).link,
        website ?? '',
      ).toBe(null);
    }
  });

  it('every header names the person and holds no notice', () => {
    for (const [name, vm] of Object.entries(fixtures)) {
      if (vm.status !== 'ready') {
        continue;
      }
      const header = presentPersonHeader(vm.data, t);
      expect(header.stats, name).toHaveLength(1);
      expect(header.notice, name).toBeNull();
      expect(header.name, name).toBe(vm.data.person.name);
      expect(header.handle, name).toBe(vm.data.person.claimedBy?.handle ?? null);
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
      ['withdrawn', 'Withdrew', 'outline'],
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
          { status: 'filed', on: '2027-03-03', sourceUrl: null },
          { status: 'qualified', on: '2027-03-20', sourceUrl: null },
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

  it('words each status of a timeline', () => {
    const statuses: readonly [CandidacyStatus, string][] = [
      ['committee_registered', 'Registered a campaign committee'],
      ['filed', 'Filed'],
      ['qualified', 'Qualified'],
      ['on_ballot', 'On the ballot'],
      ['advanced', 'Advanced'],
      ['withdrawn', 'Withdrew'],
      ['disqualified', 'Disqualified'],
      ['won', 'Won'],
      ['lost', 'Lost'],
    ];
    const shown = presentCandidacy(
      {
        ...base,
        statusHistory: statuses.map(([status]) => ({ status, on: '2027-03-03', sourceUrl: null })),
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
        statusHistory: [{ status: 'runoff' as CandidacyStatus, on: '2027-06-01', sourceUrl: null }],
      },
      t,
      CTX,
    );
    expect(shown.steps).toEqual([
      { status: 'runoff', label: 'Status changed', date: 'Tuesday, June 1, 2027', reached: true },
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

  it('seats with term ends', () => {
    const data = dataOf(fixtures.personTermEnds);
    const [treasurer, deputy] = data.seats.map((item, index) =>
      presentSeat(item, data.depth.seats[index] ?? null, t, CTX),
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

  it('a date worked out from a result says so under the term', () => {
    const item = seat({ current: true, since: '2021-01-04', termEnd: '2029-01-02' });
    const officeId = item.seat.office.id;
    const derivedEnd = presentSeat(
      item,
      {
        officeId,
        since: { value: '2021-01-04', proof: null },
        termEndsOn: { value: '2029-01-02', proof: fromResult(2024) },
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
        since: { value: '2021-01-04', proof: fromResult(null) },
        termEndsOn: { value: '2029-01-02', proof: null },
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
        since: { value: '2015-01-01', proof: null },
        termEndsOn: { value: '2018-12-31', proof: fromResult(2014) },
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
    const facts = presentPersonFacts(data, t, CTX, BIND, false);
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
    const party = facts.find((fact) => fact.id === 'party');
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

  it('what no source gives reads not known yet, once', () => {
    // The minimal page: the party and the start are known, the term's end and the election are not.
    const facts = presentPersonFacts(OFFICEHOLDER, t, CTX, BIND, false);
    expect(facts.map((fact) => [fact.id, fact.value.text])).toEqual([
      ['party', 'Democratic'],
      ['since', '2019'],
      ['termEnds', null],
      ['nextElection', null],
    ]);
    expect(facts.every((fact) => fact.proof === null)).toBe(true);
    // A start nobody knows is said by the seat's own row, and is no tile.
    const data = dataOf(fixtures.personAllUnknown);
    expect(data.seats[0]?.seat.since).toBeNull();
    expect(presentPersonFacts(data, t, CTX, BIND, false).map((fact) => fact.id)).not.toContain(
      'since',
    );
  });

  it('the next election waits for the office of the seat', () => {
    const loading: PersonReadyData = { ...OFFICEHOLDER, where: { status: 'loading' } };
    expect(presentPersonFacts(loading, t, CTX, BIND, false).map((fact) => fact.id)).toEqual([
      'party',
      'since',
      'termEnds',
    ]);
  });

  it('a party of two words takes a whole row on a phone', () => {
    const fusion = dataOf(fixtures.personFusion);
    expect(presentPersonFacts(fusion, t, CTX, BIND, true)[0]).toMatchObject({
      id: 'party',
      value: { text: 'Democratic, working families' },
      form: 'wide',
    });
    expect(presentPersonFacts(fusion, t, CTX, BIND, false)[0]?.form).toBe('plain');
    // One word stays half a row.
    expect(presentPersonFacts(OFFICEHOLDER, t, CTX, BIND, true)[0]?.form).toBe('plain');
  });

  it('a seat on a nonpartisan ballot says so, with where that was read', () => {
    const facts = presentPersonFacts(dataOf(fixtures.personNonpartisanJudge), t, CTX, BIND, false);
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
    expect(presentPersonFacts(former, t, CTX, BIND, false)).toEqual([]);
  });

  it('a candidate with no seat has the party alone', () => {
    const candidate = reread(UNCLAIMED, { seats: [] });
    expect(candidate.person.candidacies.length).toBeGreaterThan(0);
    const facts = presentPersonFacts(candidate, t, CTX, BIND, false);
    expect(facts.map((fact) => [fact.id, fact.value.text])).toEqual([['party', 'Democratic']]);
  });
});

describe('errorSentence', () => {
  it('reads the sentence of the code', () => {
    expect(errorSentence('internal', t)).toBe(t('errors:internal'));
    expect(errorSentence('internal', t)).not.toBe('');
    expect(errorSentence('handle_change_too_soon', t)).toBe(t('errors:generic'));
  });
});
