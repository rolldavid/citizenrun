import { createI18n } from '@citizenrun/shared';
import type { CandidacyStatus, CandidacyView, PersonDetail, TFunction } from '@citizenrun/shared';
import { isValidElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { OfficeTile } from '@/ui/components/office-tile';

import {
  candidacyTagFor,
  outsideLinkDomain,
  presentCandidacy,
  presentPersonHeader,
  presentSeatRow,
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

  it('party tag', () => {
    expect(presentPersonHeader(OFFICEHOLDER, t).tag).toEqual({
      label: 'Democratic',
      variant: 'outline',
    });
    // The party is known and the office is nonpartisan.
    expect(dataOf(fixtures.personNoPhoto).person.party).toBe('democratic');
    expect(presentPersonHeader(dataOf(fixtures.personNoPhoto), t).tag).toBeNull();
    // A party the catalog has no word for is shown as it is stored.
    const other = withPerson(OFFICEHOLDER, { party: 'working_families' });
    expect(presentPersonHeader(other, t).tag).toEqual({
      label: 'working families',
      variant: 'outline',
    });
    expect(presentPersonHeader(withPerson(OFFICEHOLDER, { party: null }), t).tag).toBeNull();
  });

  it('the status of the newest candidacy stands in place of the party', () => {
    expect(UNCLAIMED.showParty).toBe(true);
    expect(UNCLAIMED.person.party).not.toBeNull();
    expect(presentPersonHeader(UNCLAIMED, t).tag).toEqual({ label: 'Filed', variant: 'solid' });
    // Newest first: the candidacy of the coming election, not the one lost before.
    expect(CLAIMED.person.candidacies.map((each) => each.status)).toEqual(['qualified', 'lost']);
    expect(presentPersonHeader(CLAIMED, t).tag).toEqual({ label: 'Qualified', variant: 'solid' });
    expect(presentPersonHeader(CLAIMED, t).partTestIDs?.tag).toBe('person.badge');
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

describe('presentSeatRow', () => {
  it('seat lines', () => {
    expect(
      presentSeatRow(seat({ current: true, since: '2019-01-01', until: null }), t).subtitle,
    ).toBe('Since 2019');
    expect(
      presentSeatRow(seat({ current: false, since: '2015-01-01', until: '2018-12-31' }), t)
        .subtitle,
    ).toBe('Until 2018');
    expect(presentSeatRow(seat({ current: true, since: null, until: null }), t).subtitle).toBe(
      'Start year not known yet',
    );
    // A past seat whose end is not known says no year it cannot stand behind.
    expect(
      presentSeatRow(seat({ current: false, since: '2015-01-01', until: null }), t).subtitle,
    ).toBe('Start year not known yet');
  });

  it('the row is the plain office tile, the title and a way to the office', () => {
    const [first] = OFFICEHOLDER.seats;
    if (first === undefined) {
      throw new Error('the fixture has a seat');
    }
    const row = presentSeatRow(first, t);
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

describe('errorSentence', () => {
  it('reads the sentence of the code', () => {
    expect(errorSentence('internal', t)).toBe(t('errors:internal'));
    expect(errorSentence('internal', t)).not.toBe('');
    expect(errorSentence('handle_change_too_soon', t)).toBe(t('errors:generic'));
  });
});
