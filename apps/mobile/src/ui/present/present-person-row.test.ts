import { createI18n } from '@citizenrun/shared';
import type {
  CandidacyView,
  PersonSummary,
  PublicDeclarationView,
  TFunction,
  UserSummary,
} from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import type { PersonEntry, PersonOffice } from '@/lib/view-models/common.types';
import type { PartyFacts } from '@/lib/view-models/depth.types';

import { presentPersonRow } from './present-person-row';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every person here is invented.
const CAROL: PersonSummary = {
  id: '01890000-0000-7000-8000-000000000111',
  slug: 'carol-wynn',
  name: 'Carol Wynn',
  party: 'democratic',
  partyLabel: {
    kind: 'party',
    key: 'democratic',
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

/** The person's own party label for a party key, or the label of a person no source gives one. */
function labelOf(key: string | null): PersonSummary['partyLabel'] {
  return { ...CAROL.partyLabel, kind: key === null ? 'unknown' : 'party', key };
}

function entryOf(over: Partial<PersonSummary> = {}, href: string | null = '/c/carol-wynn') {
  const entry: PersonEntry = { person: { ...CAROL, ...over }, href, onToggleFollow: null };
  return entry;
}

function candidacy(status: CandidacyView['status'], filedOn: string | null): CandidacyView {
  return {
    id: '01890000-0000-7000-8000-000000000121',
    person: CAROL,
    office: {
      id: '01890000-0000-7000-8000-000000000101',
      slug: 'county-treasurer-wren',
      title: 'County Treasurer',
      state: 'ZZ',
      jurisdictionName: 'Fixture Wren County',
      retiredAt: null,
    },
    electionId: '01890000-0000-7000-8000-000000000104',
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    },
    status,
    statusHistory: [],
    filedOn,
    sourceUrl: null,
    campaignLinks: [],
  };
}

describe('presentPersonRow', () => {
  it('a person alone has the line of the office they hold or run for, and none without one', () => {
    const { office } = candidacy('filed', null);
    const lineOf = (given?: PersonOffice | null) =>
      presentPersonRow(
        {
          kind: 'person',
          entry: entryOf(),
          ...(given === undefined ? {} : { office: given }),
          testID: 'probe.person',
        },
        t,
        ctx,
      );
    expect(lineOf({ office, status: 'holds' }).line).toBe('County Treasurer · Fixture Wren County');
    expect(lineOf({ office, status: 'runs' }).line).toBe(
      'Running for County Treasurer · Fixture Wren County',
    );
    // A title that names its place says it once.
    const mayor = { ...office, title: 'Mayor of Fixture Alder', jurisdictionName: 'Fixture Alder' };
    expect(lineOf({ office: mayor, status: 'holds' }).line).toBe('Mayor of Fixture Alder');
    expect(lineOf({ office: { ...office, jurisdictionName: '' }, status: 'holds' }).line).toBe(
      'County Treasurer',
    );
    for (const none of [undefined, null]) {
      expect(lineOf(none)).toMatchObject({ line: null, tag: null });
    }
  });

  it('a candidate says how far the filing got and the party, in one line of words', () => {
    const lineOf = (partisan: boolean | null, party: string | null) =>
      presentPersonRow(
        {
          kind: 'candidate',
          entry: entryOf({ party, partyLabel: labelOf(party) }),
          candidacy: candidacy('filed', '2026-11-05'),
          testID: 'probe.candidate',
        },
        t,
        ctx,
        partisan,
      );
    expect(lineOf(true, 'republican')).toMatchObject({
      line: 'Filed Nov 5 · Republican',
      tag: null,
    });
    // A party the catalog has no word for is shown as it is stored.
    expect(lineOf(true, 'working_families').line).toBe('Filed Nov 5 · Working families');
    // A race with no parties on its ballot, or a party nobody knows, is said in no words at all.
    expect(lineOf(false, 'republican').line).toBe('Filed Nov 5');
    expect(lineOf(null, 'republican').line).toBe('Filed Nov 5');
    expect(lineOf(true, null).line).toBe('Filed Nov 5');
  });

  it('the party facts of the page win over the person', () => {
    // What the page read of the seat: two sources that differ, and what each says.
    const facts: PartyFacts = {
      party: 'democratic',
      fusion: [],
      partisan: true,
      proof: {
        meta: null,
        derivedFrom: null,
        cadence: null,
        conflict: [
          {
            value: 'independent',
            sourceUrl: 'https://voters.zz.example/officials',
            checkedAt: '2026-10-12T15:00:00.000Z',
          },
        ],
        asOf: '2026-11-09',
        stale: false,
      },
      disputed: true,
      sourceUrl: 'https://elections.wrencounty.example/results-2024',
    };
    const lineOf = (party: PartyFacts) =>
      presentPersonRow(
        {
          kind: 'candidate',
          entry: entryOf(),
          candidacy: candidacy('filed', null),
          party,
          testID: 'probe.candidate',
        },
        t,
        ctx,
      ).line;
    // Two sources that differ: no party is said, and nothing of the two sources.
    expect(lineOf(facts)).toBe('Filed');
    expect(
      lineOf({ ...facts, party: 'democratic', fusion: ['working_families'], disputed: false }),
    ).toBe('Filed · Democratic, Working families');
  });

  it('candidate statuses', () => {
    const lineOf = (status: CandidacyView['status'], filedOn: string | null = null) =>
      presentPersonRow(
        {
          kind: 'candidate',
          entry: entryOf(),
          candidacy: candidacy(status, filedOn),
          testID: 'probe.candidate',
        },
        t,
        ctx,
      ).line;
    expect(lineOf('filed')).toBe('Filed');
    expect(lineOf('filed', '2026-11-05')).toBe('Filed Nov 5');
    expect(lineOf('qualified', '2026-11-05')).toBe('Qualified');
    expect(lineOf('on_ballot')).toBe('On the ballot');
    expect(lineOf('advanced')).toBe('Advanced');
    expect(lineOf('won')).toBe('Won');
    expect(lineOf('withdrawn')).toBe('No longer running');
    expect(lineOf('disqualified')).toBe('Disqualified');
    expect(lineOf('lost')).toBe('Lost');
    // A status a newer server sends is shown as sent.
    expect(lineOf('under_review' as CandidacyView['status'])).toBe('under review');
    // A registered committee is not a filing, whatever date the record carries.
    expect(lineOf('committee_registered', '2026-11-05')).toBe('Registered a campaign committee');
  });

  it('a candidate who began as a committee is not said to have filed on the day it was registered', () => {
    const lineOf = (began: 'committee_registered' | 'filed'): string | null | undefined =>
      presentPersonRow(
        {
          kind: 'candidate',
          entry: entryOf(),
          candidacy: {
            ...candidacy('filed', '2026-11-05'),
            statusHistory: [{ status: began, on: '2026-11-05', dayKnown: true, sourceUrl: null }],
          },
          testID: 'probe.candidate',
        },
        t,
        ctx,
      ).line;
    expect(lineOf('committee_registered')).toBe('Filed');
    expect(lineOf('filed')).toBe('Filed Nov 5');
  });

  it('roster-only and no photo', () => {
    const roster = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf({ rosterOnly: true }, null),
        candidacy: candidacy('filed', null),
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(roster.href).toBeNull();
    expect(roster.image).toBeNull();
    expect(roster.handle).toBeNull();
    expect(roster.action).toBeNull();

    const withPhoto = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf({
          photo: {
            kind: 'image',
            key: 'people/fixture/carol-wynn.jpg',
            url: 'https://media.example/people/fixture/carol-wynn.jpg',
            width: 640,
            height: 640,
            blurhash: null,
            thumb: null,
            poster: null,
            durationMs: null,
          },
        }),
        candidacy: candidacy('filed', null),
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(withPhoto.image).toEqual({
      key: 'people/fixture/carol-wynn.jpg',
      url: 'https://media.example/people/fixture/carol-wynn.jpg',
    });
    expect(withPhoto.testID).toBe('probe.candidate');
  });

  it('a declared runner reads not verified', () => {
    // An invented account that says it is running for an invented office.
    const declared: PublicDeclarationView = {
      id: '01890000-0000-7000-8000-000000000141',
      user: {
        id: '01890000-0000-7000-8000-000000000161',
        handle: 'test_ames',
        name: 'Ames Fixture',
        avatar: null,
        claimedPerson: null,
        viewer: { following: false },
      },
      office: candidacy('filed', null).office,
      declaredAt: '2026-11-13T17:00:00.000Z',
    };
    const row = presentPersonRow(
      { kind: 'declaration', declaration: declared, href: null, testID: 'probe.runner' },
      t,
      ctx,
    );
    // The account's own name and handle, and the plain mark that nobody checked it.
    expect(row).toEqual({
      image: null,
      name: 'Ames Fixture',
      handle: 'test_ames',
      line: null,
      // The not-verified tag alone: a declared run names no party.
      tag: { label: 'Not verified', variant: 'outline' },
      action: null,
      href: null,
      testID: 'probe.runner',
    });

    // The caller says where the row leads, and an avatar is drawn where the account has one.
    const linked = presentPersonRow(
      {
        kind: 'declaration',
        declaration: {
          ...declared,
          user: {
            ...declared.user,
            name: null,
            avatar: {
              kind: 'image',
              key: 'avatars/fixture/test-ames.jpg',
              url: 'https://media.example/avatars/fixture/test-ames.jpg',
              width: 320,
              height: 320,
              blurhash: null,
              thumb: null,
              poster: null,
              durationMs: null,
            },
            claimedPerson: { id: '01890000-0000-7000-8000-000000000142', slug: 'ames-fixture' },
          },
        },
        href: '/c/ames-fixture',
        testID: 'probe.runner',
      },
      t,
      ctx,
    );
    expect(linked.href).toBe('/c/ames-fixture');
    expect(linked.name).toBeNull();
    expect(linked.handle).toBe('test_ames');
    expect(linked.image).toEqual({
      key: 'avatars/fixture/test-ames.jpg',
      url: 'https://media.example/avatars/fixture/test-ames.jpg',
    });
    // Claimed or not, a declaration is never worded or marked as a filing.
    expect(linked.tag).toEqual({ label: 'Not verified', variant: 'outline' });
    expect(linked.action).toBeNull();
  });

  // An invented account.
  const AMES: UserSummary = {
    id: '01890000-0000-7000-8000-000000000161',
    handle: 'test_ames',
    name: 'Ames Fixture',
    avatar: {
      kind: 'image',
      key: 'avatars/fixture/test-ames.jpg',
      url: 'https://media.example/avatars/fixture/test-ames.jpg',
      width: 320,
      height: 320,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    },
    claimedPerson: null,
    viewer: { following: false },
  };

  it('an account row shows the avatar, the name and the handle', () => {
    expect(
      presentPersonRow(
        { kind: 'account', user: AMES, href: '/u/test_ames', testID: 'probe.account' },
        t,
        ctx,
      ),
    ).toEqual({
      image: {
        key: 'avatars/fixture/test-ames.jpg',
        url: 'https://media.example/avatars/fixture/test-ames.jpg',
      },
      name: 'Ames Fixture',
      handle: 'test_ames',
      // An account has no line of its own, no tag and no action: the caller adds its button.
      line: null,
      tag: null,
      action: null,
      href: '/u/test_ames',
      testID: 'probe.account',
    });
  });

  it('an account row shows the handle when there is no name', () => {
    const row = presentPersonRow(
      {
        kind: 'account',
        user: { ...AMES, name: null, avatar: null },
        // A blocked account's row is not a link.
        href: null,
        testID: 'probe.account',
      },
      t,
      ctx,
    );
    // With no name the row's title is the handle alone, and no photo draws the initials.
    expect(row.name).toBeNull();
    expect(row.handle).toBe('test_ames');
    expect(row.image).toBeNull();
    expect(row.href).toBeNull();
    expect(row.tag).toBeNull();
  });

  it('a bare person gives a name-only row', () => {
    const row = presentPersonRow(
      { kind: 'person', entry: entryOf(), testID: 'probe.person' },
      t,
      ctx,
    );
    expect(row).toEqual({
      image: null,
      name: 'Carol Wynn',
      handle: null,
      line: null,
      tag: null,
      action: null,
      href: '/c/carol-wynn',
      testID: 'probe.person',
    });

    // The photo, where the person has one; a person with no page of their own is no link.
    const withPhoto = presentPersonRow(
      {
        kind: 'person',
        entry: entryOf(
          {
            rosterOnly: true,
            photo: {
              kind: 'image',
              key: 'people/fixture/carol-wynn.jpg',
              url: 'https://media.example/people/fixture/carol-wynn.jpg',
              width: 640,
              height: 640,
              blurhash: null,
              thumb: null,
              poster: null,
              durationMs: null,
            },
          },
          null,
        ),
        testID: 'probe.person',
      },
      t,
      ctx,
    );
    expect(withPhoto.image).toEqual({
      key: 'people/fixture/carol-wynn.jpg',
      url: 'https://media.example/people/fixture/carol-wynn.jpg',
    });
    expect(withPhoto.href).toBeNull();
    // A party is known of this person, and the row still carries no tag: a result says no party.
    expect(withPhoto.tag).toBeNull();
    expect(withPhoto.line).toBeNull();
  });
});
