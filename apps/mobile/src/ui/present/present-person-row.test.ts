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
      expect(lineOf(none)).toMatchObject({ line: null, tags: [], note: null, tag: null });
    }
  });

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
      tags: [{ text: 'Democratic', variant: 'neutral' }],
      note: null,
      tag: { label: 'Democratic', variant: 'outline' },
      action: null,
      href: '/c/carol-wynn',
      testID: 'probe.holder',
    });
    // A party the catalog has no word for is shown as it is stored.
    const other = presentPersonRow(
      {
        kind: 'holder',
        entry: entryOf({ party: 'working_families', partyLabel: labelOf('working_families') }),
        partisan: true,
        since: null,
        seatLabel: null,
        testID: 'probe.holder',
      },
      t,
      ctx,
    );
    expect(other.tags).toEqual([{ text: 'Working families', variant: 'neutral' }]);
    expect(other.tag).toEqual({ label: 'Working families', variant: 'outline' });
  });

  // A seat on a nonpartisan ballot says so on the row, whatever the holder's own party (D-944):
  // before, such a row carried no tag.
  it('holder in a nonpartisan office', () => {
    const row = (partisan: boolean | null, party: string | null) =>
      presentPersonRow(
        {
          kind: 'holder',
          entry: entryOf({ party, partyLabel: labelOf(party) }),
          partisan,
          since: '2019-01-01',
          seatLabel: null,
          testID: 'probe.holder',
        },
        t,
        ctx,
      );
    const nonpartisan = row(false, 'democratic');
    expect(nonpartisan.tags).toEqual([{ text: 'Nonpartisan', variant: 'neutral' }]);
    expect(nonpartisan.note).toBeNull();
    // A partisan seat whose holder's party no source gives says so once: the unknown tag, no note.
    const unknown = row(true, null);
    expect(unknown.tags).toEqual([{ text: 'Party not known yet', variant: 'unknown' }]);
    expect(unknown.note).toBeNull();
    // The one-tag form has no unknown look, so it carries none.
    expect(unknown.tag).toBeNull();
  });

  it('a holder in a partisan seat', () => {
    const holder = (partisan: boolean | null, seat: boolean | null) =>
      presentPersonRow(
        {
          kind: 'holder',
          entry: entryOf(),
          partisan: seat,
          since: '2019-01-01',
          seatLabel: null,
          testID: 'probe.holder',
        },
        t,
        ctx,
        ...(partisan === null ? [] : [partisan]),
      );
    // The office's own reading of its ballot.
    expect(holder(null, true).tags).toEqual([{ text: 'Democratic', variant: 'neutral' }]);
    // A reading given for the row wins over the office's.
    expect(holder(false, true).tags).toEqual([{ text: 'Nonpartisan', variant: 'neutral' }]);
    expect(holder(true, null).tags).toEqual([{ text: 'Democratic', variant: 'neutral' }]);
  });

  it('a candidate with a status and a party', () => {
    const row = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf({ party: 'republican', partyLabel: labelOf('republican') }),
        candidacy: candidacy('filed', '2026-11-05'),
        testID: 'probe.candidate',
      },
      t,
      ctx,
      true,
    );
    // The status first, then the party.
    expect(row.tags).toEqual([
      { text: 'Filed', variant: 'solid' },
      { text: 'Republican', variant: 'neutral' },
    ]);
    expect(row.note).toBeNull();
    // The one-tag form keeps the status, as a candidate's row always read.
    expect(row.tag).toEqual({ label: 'Filed', variant: 'solid' });
    // A race on a nonpartisan ballot says so beside the status.
    const nonpartisan = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf(),
        candidacy: candidacy('qualified', null),
        testID: 'probe.candidate',
      },
      t,
      ctx,
      false,
    );
    expect(nonpartisan.tags).toEqual([
      { text: 'Qualified', variant: 'solid' },
      { text: 'Nonpartisan', variant: 'neutral' },
    ]);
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
    const holder = presentPersonRow(
      {
        kind: 'holder',
        entry: entryOf(),
        partisan: null,
        since: '2019-01-01',
        seatLabel: null,
        party: facts,
        testID: 'probe.holder',
      },
      t,
      ctx,
    );
    // Both words, each its own tag, and the note: nothing picks one.
    expect(holder.tags).toEqual([
      { text: 'Democratic', variant: 'neutral' },
      { text: 'Independent', variant: 'neutral' },
    ]);
    expect(holder.note).toBe('Sources differ on party.');
    // The one-tag form names no party where the sources differ.
    expect(holder.tag).toBeNull();
    const candidate = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf(),
        candidacy: candidacy('filed', null),
        party: { ...facts, party: 'democratic', fusion: ['working_families'], disputed: false },
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(candidate.tags).toEqual([
      { text: 'Filed', variant: 'solid' },
      { text: 'Democratic, Working families', variant: 'neutral' },
    ]);
    expect(candidate.note).toBeNull();
  });

  it('no seat reading', () => {
    // Nothing says how the seat's ballot reads: the row names no party, as before.
    const holder = presentPersonRow(
      {
        kind: 'holder',
        entry: entryOf(),
        partisan: null,
        since: '2019-01-01',
        seatLabel: null,
        testID: 'probe.holder',
      },
      t,
      ctx,
    );
    expect(holder.tags).toEqual([]);
    expect(holder.note).toBeNull();
    expect(holder.tag).toBeNull();
    const candidate = presentPersonRow(
      {
        kind: 'candidate',
        entry: entryOf(),
        candidacy: candidacy('filed', null),
        testID: 'probe.candidate',
      },
      t,
      ctx,
    );
    expect(candidate.tags).toEqual([{ text: 'Filed', variant: 'solid' }]);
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
    expect(tagOf('withdrawn')).toEqual({ label: 'No longer running', variant: 'outline' });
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
    // With no reading of the race's ballot the row carries the status alone.
    expect(filed.tag?.label).toBe('Filed');
    expect(filed.tags).toEqual([{ text: 'Filed', variant: 'solid' }]);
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
    expect(lineOf('committee_registered')).toBe('Created from public filings');
    expect(lineOf('filed')).toBe('Filed Nov 5 · created from public filings');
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
      // The not-verified tag alone: a declared run names no party.
      tags: [{ text: 'Not verified', variant: 'neutral' }],
      note: null,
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
      tags: [],
      note: null,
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
    expect(tagOf(claimed, 'withdrawn')).toEqual({ label: 'No longer running', variant: 'outline' });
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
      tags: [],
      note: null,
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
    expect(withPhoto.tags).toEqual([]);
    expect(withPhoto.line).toBeNull();
  });
});
