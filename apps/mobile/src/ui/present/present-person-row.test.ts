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

import type { PersonEntry } from '@/lib/view-models/common.types';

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
  it('holder in a partisan office', () => {
    expect(
      presentPersonRow(
        {
          kind: 'holder',
          entry: entryOf(),
          partisan: true,
          since: '2019-01-01',
          seatLabel: 'Seat 3',
          testID: 'probe.holder',
        },
        t,
        ctx,
      ),
    ).toEqual({
      image: null,
      name: 'Carol Wynn',
      handle: null,
      line: 'Holder since 2019',
      tag: { label: 'Democratic', variant: 'outline' },
      action: null,
      href: '/c/carol-wynn',
      testID: 'probe.holder',
    });
    // A party the catalog has no word for is shown as it is stored.
    const other = presentPersonRow(
      {
        kind: 'holder',
        entry: entryOf({ party: 'working_families' }),
        partisan: true,
        since: null,
        seatLabel: null,
        testID: 'probe.holder',
      },
      t,
      ctx,
    );
    expect(other.tag).toEqual({ label: 'working families', variant: 'outline' });
  });

  it('holder in a nonpartisan office', () => {
    const row = (partisan: boolean | null, party: string | null) =>
      presentPersonRow(
        {
          kind: 'holder',
          entry: entryOf({ party }),
          partisan,
          since: '2019-01-01',
          seatLabel: null,
          testID: 'probe.holder',
        },
        t,
        ctx,
      );
    expect(row(false, 'democratic').tag).toBeNull();
    // Not known to be partisan is not partisan, and no party is no tag.
    expect(row(null, 'democratic').tag).toBeNull();
    expect(row(true, null).tag).toBeNull();
  });

  it('holder with no start year', () => {
    const row = (seatLabel: string | null) =>
      presentPersonRow(
        {
          kind: 'holder',
          entry: entryOf(),
          partisan: false,
          since: null,
          seatLabel,
          testID: 'probe.holder',
        },
        t,
        ctx,
      );
    expect(row('Seat 3').line).toBe('Seat 3');
    expect(row(null).line).toBe('Current holder');
  });

  it('candidate statuses', () => {
    const tagOf = (status: CandidacyView['status']) =>
      presentPersonRow(
        {
          kind: 'candidate',
          entry: entryOf(),
          candidacy: candidacy(status, '2026-11-05'),
          testID: 'probe.candidate',
        },
        t,
        ctx,
      ).tag;
    expect(tagOf('filed')).toEqual({ label: 'Filed', variant: 'solid' });
    expect(tagOf('qualified')).toEqual({ label: 'Qualified', variant: 'solid' });
    expect(tagOf('on_ballot')).toEqual({ label: 'On the ballot', variant: 'solid' });
    expect(tagOf('advanced')).toEqual({ label: 'Advanced', variant: 'solid' });
    expect(tagOf('won')).toEqual({ label: 'Won', variant: 'solid' });
    expect(tagOf('committee_registered')).toEqual({
      label: 'Committee registered',
      variant: 'outline',
    });
    expect(tagOf('withdrawn')).toEqual({ label: 'Withdrew', variant: 'outline' });
    expect(tagOf('disqualified')).toEqual({ label: 'Disqualified', variant: 'outline' });
    expect(tagOf('lost')).toEqual({ label: 'Lost', variant: 'outline' });
    // A status a newer server sends is shown as sent, in the quiet form.
    const newer = 'under_review' as CandidacyView['status']; // not in this build's list
    expect(tagOf(newer)).toEqual({ label: 'under review', variant: 'outline' });

    const filed = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf(),
        candidacy: candidacy('filed', '2026-11-05'),
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(filed.line).toBe('Filed Nov 5 · created from public filings');
    // A candidate's row never carries a party tag, only the status.
    expect(filed.tag?.label).toBe('Filed');
    const undated = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf(),
        candidacy: candidacy('qualified', null),
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(undated.line).toBe('Created from public filings');

    // A registered committee is not a filing, whatever date the record carries.
    const committee = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf(),
        candidacy: candidacy('committee_registered', '2026-11-05'),
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(committee.line).toBe('Registered a campaign committee');
    expect(`${committee.line ?? ''} ${committee.tag?.label ?? ''}`).not.toMatch(/filed/iu);
  });

  it('roster-only and no photo', () => {
    const roster = presentPersonRow(
      {
        kind: 'holder',
        entry: entryOf({ rosterOnly: true }, null),
        partisan: false,
        since: null,
        seatLabel: null,
        testID: 'probe.holder',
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
    // The account's own name and handle, what it says, and the plain mark that nobody checked it.
    expect(row).toEqual({
      image: null,
      name: 'Ames Fixture',
      handle: 'test_ames',
      line: "Says they're running, not verified",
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
    expect(linked.line).toBe("Says they're running, not verified");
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

  it('a claimed account carries the claimed tag', () => {
    const claimed: UserSummary = {
      ...AMES,
      claimedPerson: { id: '01890000-0000-7000-8000-000000000142', slug: 'ames-fixture' },
    };
    const tagOf = (user: UserSummary, claimedStatus?: CandidacyView['status'] | null) =>
      presentPersonRow(
        {
          kind: 'account',
          user,
          ...(claimedStatus === undefined ? {} : { claimedStatus }),
          href: '/c/ames-fixture',
          testID: 'probe.account',
        },
        t,
        ctx,
      ).tag;
    // The status of the person the account owns, drawn as a candidate's row draws it.
    expect(tagOf(claimed, 'filed')).toEqual({ label: 'Filed', variant: 'solid' });
    expect(tagOf(claimed, 'withdrawn')).toEqual({ label: 'Withdrew', variant: 'outline' });
    // A status nobody handed over is not made up.
    expect(tagOf(claimed)).toBeNull();
    expect(tagOf(claimed, null)).toBeNull();
    // An account that owns no person carries no status, whatever is passed.
    expect(tagOf(AMES, 'filed')).toBeNull();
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
