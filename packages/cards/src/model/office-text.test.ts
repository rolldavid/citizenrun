import type { OfficeSummary, PartyLabel } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { CANVAS } from '../canvas.ts';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  RUN_AGAINST_FIXTURES,
  runAgainstHolderNonpartisan,
  runAgainstHolderParty,
} from '../__fixtures__/office.fixtures.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { HOLDER_COLUMN } from '../regions/holder-column.ts';
import { STICKER_MAX_WIDTH } from '../regions/office-top.tsx';
import { dataOf, officeWith, t } from '../regions/testing/support.ts';
import {
  electionLineText,
  holderLine,
  holderModel,
  kickerModel,
  leadIssueId,
  levelLabel,
  officeTitleText,
  placeAltText,
  placeText,
} from './office-text.ts';
import { buildRunAgainstModel, holderSentence } from './run-against.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const NOT_DRAWABLE = 'Fixture Treasurer of Kaʻū';

describe('office text', () => {
  it('lead issue', () => {
    expect(leadIssueId(FIXTURE_OFFICE)).toBe('property-taxes');
    expect(kickerModel(FIXTURE_OFFICE, t)).toEqual({
      issueId: 'property-taxes',
      label: 'Property taxes',
    });
    // The headline issue wins over the order of the list.
    expect(leadIssueId(officeWith({ headlineIssueId: 'public-money' }))).toBe('public-money');
    expect(leadIssueId(officeWith({ headlineIssueId: null }))).toBe('property-taxes');
    expect(
      leadIssueId(
        officeWith({ headlineIssueId: null, issues: [{ issueId: 'public-money', relevance: 1 }] }),
      ),
    ).toBe('public-money');
    expect(leadIssueId(officeWith({ headlineIssueId: null, issues: [] }))).toBeNull();

    const unknownIssue = officeWith({ headlineIssueId: 'fixture-issue', issues: [] });
    expect(leadIssueId(unknownIssue)).toBeNull();
    expect(kickerModel(unknownIssue, t)).toEqual({ issueId: null, label: 'County office' });
  });

  it('level labels', () => {
    expect(
      (['local', 'county', 'state', 'federal', 'special'] as const).map((level) =>
        levelLabel(level, t),
      ),
    ).toEqual([
      'Local office',
      'County office',
      'State office',
      'Federal office',
      'Special district',
    ]);
  });

  it('title fallbacks', () => {
    expect(officeTitleText(FIXTURE_OFFICE, t)).toBe('County Treasurer');
    expect(officeTitleText(RUN_AGAINST_FIXTURES.titleNotDrawable.office, t)).toBe(
      'County Treasurer',
    );
    expect(
      officeTitleText(officeWith({ title: NOT_DRAWABLE, officeTypeId: 'fixture-office-type' }), t),
    ).toBe('County office');
  });

  it('place and election', () => {
    expect(placeText(FIXTURE_OFFICE, t)).toBe('Fixture Wren County, ZZ');

    const state = officeWith({
      jurisdiction: { ...FIXTURE_OFFICE.jurisdiction, name: 'Fixture Kaʻū', kind: 'state' },
    });
    // The okina is folded to the mark the face has; the alt text keeps the name as written.
    expect(placeText(state, t)).toBe('Fixture Ka‘ū');
    expect(placeAltText(state, t)).toBe('Fixture Kaʻū');

    const nameless = officeWith({
      jurisdiction: { ...FIXTURE_OFFICE.jurisdiction, name: '日本' },
    });
    expect(placeText(nameless, t)).toBe('');

    expect(electionLineText(FIXTURE_OFFICE, t, FIXTURE_CTX)).toBe('Election Apr 6, 2027');
    const election = FIXTURE_OFFICE.nextElection;
    expect(election).not.toBeNull();
    if (election !== null) {
      const lineOf = (kind: typeof election.kind): string =>
        electionLineText(officeWith({ nextElection: { ...election, kind } }), t, FIXTURE_CTX);
      expect(lineOf('primary')).toBe('Primary Apr 6, 2027');
      expect(lineOf('primary_runoff')).toBe('Primary runoff Apr 6, 2027');
      expect(lineOf('general_runoff')).toBe('Runoff Apr 6, 2027');
      expect(lineOf('special')).toBe('Special election Apr 6, 2027');
    }
    expect(
      electionLineText(
        officeWith({ nextElection: null, filingStatus: 'no_election' }),
        t,
        FIXTURE_CTX,
      ),
    ).toBe('Election not known yet');
    expect(
      electionLineText(
        officeWith({
          nextElection: null,
          filingStatus: 'no_election',
          retiredAt: '2026-10-01T00:00:00.000Z',
        }),
        t,
        FIXTURE_CTX,
      ),
    ).toBe('');
    // A party seat that no one files for has no election to wait for: it says where it is filled.
    for (const filingStatus of ['no_election', 'dates_not_known'] as const) {
      const lineOf = (partySelection: OfficeSummary['partySelection']): string =>
        electionLineText(
          officeWith({ nextElection: null, filingStatus, partySelection }),
          t,
          FIXTURE_CTX,
        );
      expect(lineOf('caucus')).toBe('Filled at a party caucus');
      expect(lineOf('party_meeting')).toBe('Filled at a party meeting');
    }
    expect(
      electionLineText(officeWith({ nextElection: null, filingStatus: 'closed' }), t, FIXTURE_CTX),
    ).toBe('Filing has closed');
    // With no election and no word on why, the line says nothing: never that filing has closed.
    for (const filingStatus of [
      'dates_not_known',
      'not_open_yet',
      'open',
      'opens_not_known',
    ] as const) {
      expect(
        electionLineText(officeWith({ nextElection: null, filingStatus }), t, FIXTURE_CTX),
        filingStatus,
      ).toBe('');
    }
  });

  it('holder lines', () => {
    expect(holderModel(dataOf(officeWith({ openSeat: 'term_limited' })), t, FIXTURE_CTX)).toEqual({
      line1: 'Likely open seat',
      line2: 'term limit, by our count',
    });
    expect(holderModel(dataOf(officeWith({ openSeat: 'not_running' })), t, FIXTURE_CTX)).toEqual({
      line1: 'Likely open seat',
      line2: 'holder not on the list',
    });
    expect(holderModel(dataOf(officeWith({ openSeat: 'vacant' })), t, FIXTURE_CTX)).toEqual({
      line1: 'Open seat',
      line2: 'seat is vacant',
    });
    expect(holderModel(dataOf(FIXTURE_OFFICE), t, FIXTURE_CTX)).toEqual({
      line1: 'Carol Wynn',
      line2: 'holder since 2019',
    });
    // The fixture seat is on a nonpartisan ballot, and without a year the line has room to say so.
    expect(holderModel(dataOf(officeWith({ featuredHolderSince: null })), t, FIXTURE_CTX)).toEqual({
      line1: 'Carol Wynn',
      line2: 'Nonpartisan · holder',
    });
    expect(
      holderModel(
        dataOf(officeWith({ featuredHolderSince: null, partisan: null })),
        t,
        FIXTURE_CTX,
      ),
    ).toEqual({ line1: 'Carol Wynn', line2: 'current holder' });
    expect(
      holderModel(dataOf(officeWith({ featuredOfficeholder: null })), t, FIXTURE_CTX),
    ).toBeNull();
  });
});

describe('the kicker', () => {
  it('is the lead issue whether or not a holder is shown, and the level with no issue', () => {
    const kickerOf = (name: keyof typeof RUN_AGAINST_FIXTURES): unknown =>
      kickerModel(RUN_AGAINST_FIXTURES[name].office, t);
    const issue = { issueId: 'property-taxes', label: 'Property taxes' };
    expect(kickerOf('known')).toEqual(issue);
    expect(kickerOf('noHolder')).toEqual(issue);
    expect(kickerOf('openSeatNoHolder')).toEqual(issue);
    expect(kickerOf('noHolderAmpersand')).toEqual(issue);
    // The title is under the kicker already: it is never said twice.
    expect(kickerOf('noHolderNoIssue')).toEqual({ issueId: null, label: 'County office' });
    expect(kickerOf('allUnknown')).toEqual({ issueId: null, label: 'County office' });
  });
});

describe('the holder line names the party', () => {
  /** The width the second holder line has, in its own face and size. */
  const widthOf = (line: string): number =>
    measureText(line, { face: 'regular', size: CANVAS.type.holderSecond });

  /** A party label as a roster gives it: one party, or a fusion holder's lines. */
  function partyOf(key: string, overrides: Partial<PartyLabel> = {}): PartyLabel {
    return {
      kind: 'party',
      key,
      name: key,
      lines: [],
      sourceUrl: 'https://elections.wrencounty.example/roster',
      asOf: '2026-11-09',
      stale: false,
      conflict: false,
      ...overrides,
    };
  }

  /** The canvas data of the partisan fixture seat with its holder under `label`. */
  function held(label: PartyLabel, overrides: Parameters<typeof officeWith>[0] = {}) {
    const { office } = runAgainstHolderParty;
    return dataOf({ ...office, featuredHolderParty: label, ...overrides });
  }

  it('party and year', () => {
    const data = held(partyOf('green'));
    expect(holderLine(data, t, FIXTURE_CTX)).toEqual({
      text: 'Green · holder since 2019',
      party: 'Green',
    });
    expect(holderModel(data, t, FIXTURE_CTX)).toEqual({
      line1: 'Carol Wynn',
      line2: 'Green · holder since 2019',
    });
    expect(widthOf('Green · holder since 2019')).toBeLessThanOrEqual(STICKER_MAX_WIDTH);
  });

  it('party with no year known', () => {
    expect(
      holderLine(held(partyOf('democratic'), { featuredHolderSince: null }), t, FIXTURE_CTX),
    ).toEqual({
      text: 'Democratic · holder',
      party: 'Democratic',
    });
    expect(
      holderLine(held(partyOf('republican'), { featuredHolderSince: null }), t, FIXTURE_CTX)?.text,
    ).toBe('Republican · holder');
  });

  it('nonpartisan', () => {
    const { office } = runAgainstHolderNonpartisan;
    // The seat's ballot decides, whatever the holder's own party is.
    expect(office.featuredOfficeholder?.party).toBe('democratic');
    expect(holderLine(dataOf({ ...office, featuredHolderSince: null }), t, FIXTURE_CTX)).toEqual({
      text: 'Nonpartisan · holder',
      party: 'Nonpartisan',
    });
    // The label alone says so too, where the office's own flag is not known.
    expect(
      holderLine(dataOf({ ...office, partisan: null, featuredHolderSince: null }), t, FIXTURE_CTX)
        ?.text,
    ).toBe('Nonpartisan · holder');
  });

  it('independent', () => {
    const independent: PartyLabel = { ...partyOf('x'), kind: 'independent', key: null, name: null };
    expect(holderLine(held(independent, { featuredHolderSince: null }), t, FIXTURE_CTX)).toEqual({
      text: 'Independent · holder',
      party: 'Independent',
    });
  });

  it('unknown party', () => {
    const unknown: PartyLabel = {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    };
    expect(holderLine(held(unknown), t, FIXTURE_CTX)).toEqual({
      text: 'holder since 2019',
      party: null,
    });
    expect(holderLine(held(unknown, { featuredHolderSince: null }), t, FIXTURE_CTX)).toEqual({
      text: 'current holder',
      party: null,
    });
    expect(holderModel(held(unknown), t, FIXTURE_CTX)).toEqual({
      line1: 'Carol Wynn',
      line2: 'holder since 2019',
    });
  });

  it('disputed party', () => {
    // Sources differ: the page shows every word, a canvas none.
    const disputed = partyOf('green', { conflict: true });
    expect(holderLine(held(disputed), t, FIXTURE_CTX)).toEqual({
      text: 'holder since 2019',
      party: null,
    });
    expect(holderLine(held(disputed, { featuredHolderSince: null }), t, FIXTURE_CTX)?.text).toBe(
      'current holder',
    );
  });

  it('a party word too long to fit', () => {
    // The fixture's holder: the party and the year together are wider than the holder column.
    expect(widthOf('Democratic · holder since 2019')).toBeGreaterThan(STICKER_MAX_WIDTH);
    expect(holderLine(runAgainstHolderParty, t, FIXTURE_CTX)).toEqual({
      text: 'holder since 2019',
      party: null,
    });
    expect(holderModel(runAgainstHolderParty, t, FIXTURE_CTX)).toEqual({
      line1: 'Carol Wynn',
      line2: 'holder since 2019',
    });
    // So is the nonpartisan form beside a year: the year stays, the party word goes.
    expect(widthOf('Nonpartisan · holder since 2019')).toBeGreaterThan(STICKER_MAX_WIDTH);
    expect(holderLine(runAgainstHolderNonpartisan, t, FIXTURE_CTX)).toEqual({
      text: 'holder since 2019',
      party: null,
    });
    // A fusion holder's lines stand together or not at all.
    const fusion = partyOf('democratic', {
      lines: [
        { key: 'democratic', name: 'Democratic' },
        { key: 'working_families', name: 'Working Families' },
      ],
    });
    expect(holderLine(held(fusion, { featuredHolderSince: null }), t, FIXTURE_CTX)).toEqual({
      text: 'current holder',
      party: null,
    });
  });

  it('fusion lines in ballot order', () => {
    const fusion = partyOf('green', {
      lines: [
        { key: 'green', name: 'Green' },
        { key: 'libertarian', name: 'Libertarian' },
      ],
    });
    expect(holderLine(held(fusion, { featuredHolderSince: null }), t, FIXTURE_CTX)).toEqual({
      text: 'Green, Libertarian · holder',
      party: 'Green, Libertarian',
    });
  });

  it('a party the face cannot draw', () => {
    // A stored party key is data: one the Regular face lacks a character of is left off whole.
    const data = held(partyOf('kaʻū'), { featuredHolderSince: null });
    expect(holderLine(data, t, FIXTURE_CTX)).toEqual({ text: 'current holder', party: null });
  });

  it('a term that ended with no successor on file is said in place of the party and the year', () => {
    const data = held(partyOf('green'), { featuredHolderTermEndedOn: '2027-01-04' });
    const second = 'successor not confirmed';
    expect(holderLine(data, t, FIXTURE_CTX)).toEqual({ text: second, party: null });
    // The canvas cuts a line wider than its column: neither line of the mark is ever cut.
    expect(widthOf(second)).toBeLessThanOrEqual(HOLDER_COLUMN);
    expect(holderModel(data, t, FIXTURE_CTX)).toEqual({
      line1: 'Term ended',
      line2: second,
      together: true,
    });
    expect(holderSentence({ ...data, lastResult: null }, t, FIXTURE_CTX)).toBe(
      "Carol Wynn's term ended, successor not confirmed.",
    );
    // The canvas does not name the person, so it draws no photo of them either.
    const options = { stickerAllowed: false, photoHrefFor: () => 'photo' };
    const photoOf = (termEndedOn: string | null): string | null =>
      buildRunAgainstModel(
        {
          ...data,
          office: { ...data.office, featuredHolderTermEndedOn: termEndedOn },
          lastResult: null,
        },
        t,
        FIXTURE_CTX,
        options,
      ).top.photoHref;
    expect(photoOf('2027-01-04')).toBeNull();
    expect(photoOf(null)).toBe('photo');
  });

  it('nobody whose term has run out is said to hold the office now', () => {
    const said = (
      party: PartyLabel,
      over: Parameters<typeof held>[1],
    ): [string | undefined, string | null] => {
      const data = { ...held(party, { featuredHolderTermEnd: '2026-11-14', ...over }) };
      return [
        holderLine(data, t, FIXTURE_CTX)?.text,
        holderSentence({ ...data, lastResult: null }, t, FIXTURE_CTX),
      ];
    };
    const green = partyOf('green');
    const none = { featuredHolderSince: null };
    const nonpartisan = { partisan: false };
    expect([
      said(green, {}),
      said(green, none),
      said(green, nonpartisan),
      said(green, { ...nonpartisan, ...none }),
      said(partyOf('green', { conflict: true }), {}),
      said(partyOf('green', { conflict: true }), none),
    ]).toEqual([
      ['Green · took office 2019', 'Carol Wynn, Green, took office in 2019.'],
      ['Green · last known holder', 'Last known holder: Carol Wynn, Green.'],
      ['took office 2019', 'Carol Wynn took office in 2019.'],
      ['last known holder', 'Last known holder: Carol Wynn.'],
      ['took office 2019', 'Carol Wynn took office in 2019.'],
      ['last known holder', 'Last known holder: Carol Wynn.'],
    ]);
    // On its last day a term still runs, and the holder is said to hold the office.
    expect(said(green, { featuredHolderTermEnd: '2026-11-15' })[0]).toBe(
      'Green · holder since 2019',
    );
  });

  it('an answer with no word on the end of a term draws the holder as one in office', () => {
    const data = { ...held(partyOf('green'), {}), lastResult: null };
    const older = structuredClone(data);
    Reflect.deleteProperty(older.office, 'featuredHolderTermEndedOn');
    expect(holderLine(older, t, FIXTURE_CTX)).toEqual(holderLine(data, t, FIXTURE_CTX));
    expect(holderModel(older, t, FIXTURE_CTX)).toEqual(holderModel(data, t, FIXTURE_CTX));
    expect(holderSentence(older, t, FIXTURE_CTX)).toBe(holderSentence(data, t, FIXTURE_CTX));
    const options = { stickerAllowed: false, photoHrefFor: () => 'photo' };
    expect(buildRunAgainstModel(older, t, FIXTURE_CTX, options).top.photoHref).toBe('photo');
  });

  it('a featured person who is not the holder of record', () => {
    const { office } = runAgainstHolderParty;
    const other = {
      ...runAgainstHolderParty.featuredPerson,
      id: 'fixture-person-9',
      name: 'Dana Okafor',
      partyLabel: partyOf('green'),
    } as NonNullable<typeof runAgainstHolderParty.featuredPerson>;
    // The office's label is its own holder's; the person shown is read by their own.
    expect(holderLine({ office, featuredPerson: other }, t, FIXTURE_CTX)?.text).toBe(
      'Green · holder since 2019',
    );
    expect(holderLine({ office, featuredPerson: null }, t, FIXTURE_CTX)).toBeNull();
  });
});
