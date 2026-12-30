import { canvasColorsFrom, runAgainstAltText } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { ExplorePhase, OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { color, issue } from '@/ui/tokens';

import {
  FIXTURE_EXPLORE_NOW,
  FIXTURE_EXPLORE_OFFICES,
  FIXTURE_UNKNOWN_OFFICE,
} from '../view-models/__fixtures__/explore-offices';
import { officeEntryOf } from '../view-models/explore.build';
import {
  exploreGrid,
  exploreGridFiltered,
  exploreVisitor,
  exploreVisitorZip,
  exploreMapSelected,
  exploreMapSheetEmpty,
  exploreMapSheetLoading,
  exploreMapSheetTooLarge,
} from '../view-models/explore.fixtures';
import type { ExploreMapSheet, ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import {
  exploreCellPresenter,
  presentApplyLabel,
  presentExploreCell,
  presentFilterButtonLabel,
  presentNearMeFailure,
  presentPhaseHeadings,
  presentKind,
  presentResultsHead,
  presentSheet,
  presentSortHelp,
  presentSortOption,
} from './present-explore';

// The words are pure. The parts that draw a row (its tile, its flag, its text) load modules only a
// page or a phone can, and this project has neither; the words need none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_EXPLORE_NOW };
const colors = canvasColorsFrom('light', color.light, issue);
const noop = (): void => undefined;

const FILTERED: ExploreReadyData = exploreGridFiltered.data;
const MIXED: ExploreReadyData = exploreGrid.data;

function entryOf(index: number) {
  const office = FIXTURE_EXPLORE_OFFICES[index];
  if (office === undefined) throw new Error(`no fixture office ${String(index)}`);
  return officeEntryOf(office, { setFollowing: noop, setBookmarked: noop }, noop);
}

function sheetOf(vm: { data: ExploreReadyData }): ExploreMapSheet {
  const { sheet } = vm.data.map;
  if (sheet === null) throw new Error('the fixture has no sheet');
  return sheet;
}

/** The heading and its count as they are read together. */
function headOf(data: ExploreReadyData, place: string | null = null): string {
  const { title, count } = presentResultsHead(data, t, 'en', place);
  return `${title}${count ?? ''}`;
}

describe('presentResultsHead', () => {
  it('says where the offices are, and how many when that was counted', () => {
    expect(headOf(FILTERED)).toBe('Offices in your districts\u00a0·\u00a038');
    expect(headOf({ ...FILTERED, total: 1 })).toBe('Offices in your districts\u00a0·\u00a01');
    expect(headOf({ ...FILTERED, total: 0 })).toBe('Offices in your districts\u00a0·\u00a00');
    expect(headOf({ ...FILTERED, total: 91234 })).toBe(
      'Offices in your districts\u00a0·\u00a091,234',
    );
    // A count nobody made is left out, never guessed.
    expect(presentResultsHead({ ...FILTERED, total: null }, t, 'en')).toEqual({
      title: 'Offices in your districts',
      count: null,
      isSeen: true,
    });
  });

  it("is on the screen only where it says more than the whole country's offices", () => {
    const seen = (data: ExploreReadyData, place: string | null = null): boolean =>
      presentResultsHead(data, t, 'en', place).isSeen;
    const scoped = (scope: 'mine' | 'state' | 'nation'): ExploreReadyData => ({
      ...FILTERED,
      filters: { ...FILTERED.filters, scope },
    });
    expect(seen(exploreVisitor.data)).toBe(false);
    expect(seen({ ...exploreVisitor.data, selectedIssueId: 'rent-housing' })).toBe(false);
    expect(seen(scoped('nation'))).toBe(false);
    expect(seen(exploreVisitorZip.data)).toBe(true);
    expect(seen(scoped('mine'))).toBe(true);
    expect(seen(scoped('state'))).toBe(true);
    expect(seen(exploreVisitor.data, 'Fixture County')).toBe(true);
    const show = { office: false, candidate: true };
    const { data } = exploreVisitor;
    expect(seen({ ...data, filters: { ...data.filters, show } })).toBe(true);
  });

  it("says nothing of the districts over offices that are everyone's", () => {
    const grid = { ...MIXED.grid, isStandIn: true };
    expect(headOf({ ...MIXED, grid, hasLocation: true, total: null })).toBe(
      'Offices across the country',
    );
  });

  it('the issue form names the short name', () => {
    const nation: ExploreReadyData = {
      ...FILTERED,
      selectedIssueId: 'rent-housing',
      total: null,
      filters: { ...FILTERED.filters, scope: 'nation' },
    };
    expect(headOf(nation)).toBe('Offices across the country that touch Rent');
    expect(headOf({ ...nation, filters: { ...nation.filters, scope: 'mine' }, total: 4 })).toBe(
      'Offices in your districts that touch Rent\u00a0·\u00a04',
    );
  });

  it('a viewer with no location is shown the whole country', () => {
    expect(headOf({ ...MIXED, hasLocation: false })).toBe('Offices across the country');
  });

  it('a visitor reads their ZIP code, or the country without one', () => {
    expect(headOf(exploreVisitorZip.data)).toBe('Offices near 00000\u00a0·\u00a038');
    expect(headOf(exploreVisitor.data)).toBe('Offices across the country');
  });

  it("never says the country over a person's own offices", () => {
    // The account may be a step behind the list, either way.
    const own = MIXED.grid.items.map((item) => ({ ...item, phase: 'mine' as const }));
    const data = { ...MIXED, total: null, hasLocation: false };
    expect(headOf({ ...data, grid: { ...MIXED.grid, items: own } })).toBe(
      'Offices in your districts',
    );
    expect(headOf({ ...data, grid: { ...MIXED.grid, items: [] } })).toBe(
      'Offices across the country',
    );
  });

  it('names the place chosen on the map', () => {
    expect(headOf(FILTERED, 'Fixture County')).toBe('Offices in Fixture County');
  });

  it('names the kinds shown when the offices are left out', () => {
    const show = { office: false, candidate: true };
    expect(headOf({ ...MIXED, total: null, filters: { ...MIXED.filters, show } })).toBe(
      'Candidates',
    );
    expect((['office', 'candidate'] as const).map((kind) => presentKind(kind, t))).toEqual([
      'Offices',
      'Candidates',
    ]);
  });

  it('the state scope names the state of the first office, when it has a name', () => {
    const [first] = FILTERED.grid.items;
    if (first?.kind !== 'office') throw new Error('the fixture has no office');
    const inOhio = {
      ...first,
      office: { ...first.office, office: { ...first.office.office, state: 'OH' } },
    };
    const state: ExploreReadyData = {
      ...FILTERED,
      filters: { ...FILTERED.filters, scope: 'state' },
      grid: { ...FILTERED.grid, items: [inOhio] },
    };
    expect(headOf(state)).toBe('Offices in Ohio\u00a0·\u00a038');
    expect(headOf({ ...state, selectedIssueId: 'climate', total: null })).toBe(
      'Offices in Ohio that touch Climate',
    );
    // The fixtures' own state has no name, and an empty grid has no office to read one from.
    expect(
      headOf({ ...FILTERED, total: null, filters: { ...FILTERED.filters, scope: 'state' } }),
    ).toBe('My state');
  });
});

describe('presentPhaseHeadings', () => {
  const phased = (
    phases: readonly (ExplorePhase | undefined)[],
    change: Partial<ExploreReadyData> = {},
  ): ExploreReadyData => ({
    ...MIXED,
    hasLocation: true,
    total: 4,
    ...change,
    grid: {
      ...MIXED.grid,
      state: 'NC',
      items: phases.map((phase, index) => ({
        kind: 'office',
        office: entryOf(index % 4),
        ...(phase === undefined ? {} : { phase }),
      })),
      ...change.grid,
    },
  });

  it('names each part of the list where it begins, but for the whole country', () => {
    const data = phased(['mine', 'mine', 'state', 'state', 'nation', 'nation']);
    expect(headOf(data)).toBe('Offices in your districts\u00a0·\u00a04');
    expect(presentPhaseHeadings(data, t)).toEqual([
      null,
      null,
      'More offices in North Carolina',
      null,
      // The offices of the whole country go on with no line before them.
      null,
      null,
    ]);
  });

  it('names the chosen topic as the heading over the list does', () => {
    const data = phased(['mine', 'state', 'nation'], { selectedIssueId: 'rent-housing' });
    expect(presentPhaseHeadings(data, t)).toEqual([
      null,
      'More offices in North Carolina that touch Rent',
      null,
    ]);
  });

  it('a part with nothing in it has no heading, and the list begins with the first that has', () => {
    expect(presentPhaseHeadings(phased(['mine', 'nation']), t)).toEqual([null, null]);
    const none = phased(['state', 'nation'], { total: 0 });
    expect(headOf(none)).toBe('Offices in North Carolina');
    expect(presentPhaseHeadings(none, t)).toEqual([null, null]);
  });

  it('says where the own districts begin after the offices that stood in for them', () => {
    const { grid } = phased(['nation', 'nation', 'mine', 'state']);
    const data = phased([], { grid: { ...grid, isStandIn: true } });
    expect(headOf({ ...data, total: null })).toBe('Offices across the country');
    expect(presentPhaseHeadings(data, t)).toEqual([
      null,
      null,
      'Offices in your districts',
      'More offices in North Carolina',
    ]);
  });

  it('guesses no part an answer does not name, and says no place over a list without offices', () => {
    expect(presentPhaseHeadings(phased([undefined, undefined]), t)).toEqual([null, null]);
    const show = { office: false, candidate: true };
    const kinds = phased(['mine', 'nation'], { filters: { ...MIXED.filters, show } });
    expect(presentPhaseHeadings(kinds, t)).toEqual([null, null]);
  });
});

describe('presentSortOption', () => {
  it('words the impact order for a person with no issues', () => {
    const sorts = [
      'opportunity',
      'overall',
      'ease',
      'impact',
      'pay',
      'pay_term',
      'pay_hourly',
      'deadline',
    ] as const;
    expect(sorts.map((sort) => presentSortOption(sort, true, t))).toEqual([
      'Opportunity',
      'Best overall',
      'Easiest to win',
      'Most impact on my issues',
      'Most pay a year',
      'Most pay over the term',
      'Most pay per hour',
      'Filing closes soonest',
    ]);
    expect(presentSortOption('impact', false, t)).toBe('Most impact');
  });

  it('says that the pay per hour is an estimate before it is chosen', () => {
    expect(presentSortHelp('pay_hourly', t)).toBe('An estimate, from the hours a week');
    for (const sort of ['overall', 'pay_term', 'deadline'] as const) {
      expect(presentSortHelp(sort, t), sort).toBeNull();
    }
  });
});

describe('presentExploreCell', () => {
  it('cells carry both forms', () => {
    const entry = entryOf(0);
    const cell = presentExploreCell(entry, t, ctx, colors);
    const data = {
      office: entry.office,
      featuredPerson: entry.office.featuredOfficeholder,
      lastResult: null,
    };
    expect(cell.id).toBe(entry.office.id);
    expect(cell.href).toBe(entry.href);
    expect(cell.altText).toBe(runAgainstAltText(data, t, ctx));
    expect(cell.canvas.props.width).toBe(0);
    expect(cell.row.title).toBe(entry.office.title);
    expect(cell.row.href).toBe(entry.href);
    expect(cell.row.testID).toBe(EXPLORE_TEST_IDS.grid);
  });

  it('an office with nothing known has no word of it in its name', () => {
    const entry = officeEntryOf(
      FIXTURE_UNKNOWN_OFFICE,
      { setFollowing: noop, setBookmarked: noop },
      noop,
    );
    const cell = presentExploreCell(entry, t, ctx, colors);
    expect(cell.altText).not.toMatch(/not known/iu);
  });

  it('shows the value of the order in both forms and in its name, and says "about" an hour', () => {
    const base = entryOf(0);
    const entryWith = (change: Partial<OfficeSummary>): OfficeEntry => ({
      ...base,
      office: { ...base.office, openSeat: null, ...change },
    });
    const hourly = entryWith({ effectiveHourlyCents: 2543 });
    const plain = presentExploreCell(hourly, t, ctx, colors);
    expect(plain.row.lines).toHaveLength(2);
    const cell = presentExploreCell(hourly, t, ctx, colors, 'pay_hourly');
    expect(cell.row.lines).toEqual([...plain.row.lines, 'about $25 an hour']);
    expect(cell.altText).toBe(`${plain.altText} In this order: about $25 an hour.`);
    expect(JSON.stringify(cell.canvas.props)).toContain('an hour');
    const unknown = presentExploreCell(
      entryWith({ effectiveHourlyCents: null }),
      t,
      ctx,
      colors,
      'pay_hourly',
    );
    // An order whose value is not known for an office is not mentioned.
    expect(unknown.row.lines).toEqual(plain.row.lines);
    expect(unknown.altText).toBe(plain.altText);
    // A row says the pay a year on its first line already.
    expect(presentExploreCell(hourly, t, ctx, colors, 'pay').row.lines).toHaveLength(2);
  });

  it('says that a seat is open where a source states it, whatever the order', () => {
    const entry = entryOf(0);
    const office = { ...entry.office, openSeat: 'vacant' } as const;
    const cell = presentExploreCell({ ...entry, office }, t, ctx, colors, 'deadline');
    expect(cell.canvas.props).toMatchObject({ model: { open: 'Open seat' } });
    expect(cell.row.lines[2]).toBe('Open seat');
    expect(cell.altText).toMatch(/open seat/iu);
  });

  it('says nothing of a seat that is only likely to be open, on the tile, the row or in the name', () => {
    const entry = entryOf(0);
    const cellWith = (openSeat: OfficeSummary['openSeat']) =>
      presentExploreCell({ ...entry, office: { ...entry.office, openSeat } }, t, ctx, colors);
    const plain = cellWith(null);
    for (const openSeat of ['term_limited', 'not_running'] as const) {
      const cell = cellWith(openSeat);
      expect(cell.canvas.props).toEqual(plain.canvas.props);
      expect(cell.row.lines).toEqual(plain.row.lines);
      expect(cell.altText).toBe(plain.altText);
    }
  });

  it('a tile and a row leave out a pay that is not known', () => {
    const unknown = officeEntryOf(
      FIXTURE_UNKNOWN_OFFICE,
      { setFollowing: noop, setBookmarked: noop },
      noop,
    );
    const cell = presentExploreCell(unknown, t, ctx, colors);
    expect(cell.canvas.props).toMatchObject({ model: { figure: null, fact: null } });
    expect(cell.row.lines.join(' ')).not.toMatch(/pay not known/iu);
  });

  it('says the day of the vote where the grid is of the votes to come, and only there', () => {
    const base = entryOf(0);
    const entryWith = (nextVote: OfficeSummary['nextVote']): OfficeEntry => ({
      ...base,
      office: {
        ...base.office,
        openSeat: 'vacant',
        nextVote,
        // One race: people file for the vote that comes next.
        nextElection:
          nextVote === null || base.office.nextElection === null
            ? base.office.nextElection
            : {
                ...base.office.nextElection,
                electionDate: nextVote.electionDate,
                kind: nextVote.kind,
              },
      },
    });
    const vote = { electionDate: '2026-11-03', kind: 'general', expected: false } as const;
    const plain = presentExploreCell(entryWith(vote), t, ctx, colors);
    expect(JSON.stringify([plain.altText, plain.row, plain.canvas.props])).not.toContain('Votes');
    const cell = presentExploreCell(entryWith(vote), t, ctx, colors, 'opportunity', true);
    expect(cell.row.lines[2]).toBe('Votes Nov 3 · Open seat');
    expect(cell.altText).toBe(`${plain.altText} Votes Nov 3.`);
    expect(cell.canvas.props).toMatchObject({
      model: { date: { text: 'Votes Nov 3', soon: false } },
    });
    const primary = entryWith({ ...vote, kind: 'primary' });
    expect(presentExploreCell(primary, t, ctx, colors, 'opportunity', true).altText).toContain(
      'Primary Nov 3.',
    );
    const guess = entryWith({ ...vote, expected: true });
    expect(presentExploreCell(guess, t, ctx, colors, 'opportunity', true).altText).toContain(
      'Vote expected Nov 3.',
    );
    // No known day: nothing is said, and no filing day stands in for it.
    const none = presentExploreCell(entryWith(null), t, ctx, colors, 'opportunity', true);
    expect(none.canvas.props).toMatchObject({ model: { date: null } });
    expect(none.altText).toBe(plain.altText);
  });

  it('says which election a filing day is for where it is not the vote of the list', () => {
    const base = entryOf(0);
    const filed = {
      id: '01890000-0000-7000-8000-000000000909',
      kind: 'general',
      party: null,
    } as const;
    const april = { electionDate: '2027-04-06', kind: 'general', expected: false } as const;
    const linesOf = (over: Partial<OfficeSummary>) =>
      presentExploreCell(
        { ...base, office: { ...base.office, openSeat: null, nextVote: april, ...over } },
        t,
        ctx,
        colors,
        'opportunity',
        true,
      ).row.lines.slice(1);
    const closes = (date: string) => ({ date, time: null, timezone: 'America/Chicago' });
    expect(
      linesOf({
        nextElection: { ...filed, electionDate: '2029-04-03' },
        filingOpens: '2028-11-13',
        filingDeadline: closes('2028-12-11'),
        filingStatus: 'not_open_yet',
      }),
    ).toEqual(['Opens Nov 13, 2028', 'Votes Apr 6, 2027']);
    expect(
      linesOf({
        nextElection: { ...filed, electionDate: '2027-11-02' },
        filingOpens: '2026-10-01',
        filingDeadline: closes('2027-01-08'),
        filingStatus: 'open',
      }),
    ).toEqual(['Closes Jan 8, 2027 · Votes Nov 2, 2027', 'Votes Apr 6, 2027']);
    // One race: the pair speaks for itself.
    expect(
      linesOf({
        nextElection: { ...filed, electionDate: '2027-04-06' },
        filingOpens: '2026-10-01',
        filingDeadline: closes('2027-01-08'),
        filingStatus: 'open',
      }),
    ).toEqual(['Closes Jan 8, 2027', 'Votes Apr 6']);
  });

  it('keeps the cell of an office it has seen', () => {
    const present = exploreCellPresenter(t, ctx, colors);
    const entry = entryOf(1);
    const first = present(entry);
    expect(present(entry)).toBe(first);
    // The same office in a new entry: nothing is laid out again.
    expect(present({ ...entry })).toBe(first);
    // A changed office is presented again.
    const changed = { ...entry, office: { ...entry.office, title: 'Fixture Other Office' } };
    expect(present(changed)).not.toBe(first);
  });
});

describe('the filter labels', () => {
  it('the apply label waits for a count', () => {
    expect(presentApplyLabel(null, true, t)).toBe('Show offices');
    expect(presentApplyLabel(38, true, t)).toBe('Show 38 offices');
    expect(presentApplyLabel(1, true, t)).toBe('Show 1 office');
    // With the offices left out no count of offices is said.
    expect(presentApplyLabel(38, false, t)).toBe('Done');
  });

  it('the filter button counts the filters in force', () => {
    expect(presentFilterButtonLabel(0, t)).toBe('Filters');
    expect(presentFilterButtonLabel(2, t)).toBe('Filters 2');
  });
});

describe('presentSheet', () => {
  /** The sheet of one district's own offices: what a pin, a ward or a school district opens. */
  const flat: ExploreMapSheet = { ...sheetOf(exploreMapSelected), byLevel: null };

  it("the sheet's words", () => {
    const mine = presentSheet(flat, { issueId: null }, t, ctx);
    expect(mine.place).toEqual({ title: 'Fixture County', countLabel: '1 of 6 offices' });
    expect(mine.status).toBe('ready');
    expect(mine.offices).toHaveLength(6);
    expect(mine.groups).toBeUndefined();
    expect(mine.emptyText).toBe('No offices here yet.');
    expect(mine.focusHeading).toBe(false);
    // All issues gives each row its lead issue; a chosen issue gives none.
    expect(mine.offices.some((office) => office.issueId !== null)).toBe(true);
    const chosen = presentSheet(flat, { issueId: 'climate' }, t, ctx);
    expect(chosen.offices.every((office) => office.issueId === null)).toBe(true);
    expect(chosen.offices.every((office) => office.issueName === null)).toBe(true);
    expect(chosen.offices.map((office) => office.id)).toEqual(
      mine.offices.map((office) => office.id),
    );
  });

  it("each row of one district's offices says its level in words, with its mark", () => {
    const rows = presentSheet(flat, { issueId: null }, t, ctx).offices;
    const words = {
      federal: 'Federal',
      state: 'State',
      county: 'County',
      local: 'Local',
      special: 'Special',
    };
    flat.offices.items.forEach((entry, index) => {
      expect(rows[index]?.level).toEqual({
        id: entry.office.level,
        label: words[entry.office.level],
      });
    });
  });

  it('a row says that its seat is open and the value of the order in force, in both lists', () => {
    const [first] = flat.offices.items;
    if (first === undefined) throw new Error('the fixture has no office');
    const office = { ...first.office, openSeat: 'vacant', effectiveHourlyCents: 2543 } as const;
    const entry = { ...first, office };
    const linesOf = (sort: ExploreMapSheet['sort']): string[] => {
      const listed = { ...flat, sort, offices: { ...flat.offices, items: [entry] } };
      const { byLevel } = sheetOf(exploreMapSelected);
      if (byLevel === null) throw new Error('the fixture has no groups');
      const groups = byLevel.groups.slice(0, 1).map((group) => ({ ...group, offices: [entry] }));
      const grouped = { ...listed, byLevel: { ...byLevel, groups } };
      return [
        ...presentSheet(listed, { issueId: null }, t, ctx).offices,
        ...(presentSheet(grouped, { issueId: null }, t, ctx).groups?.[0]?.offices ?? []),
      ].map((row) => row.line);
    };
    const hourly = linesOf('pay_hourly');
    expect(hourly).toHaveLength(2);
    for (const line of hourly) {
      expect(line).toContain(' · Open seat · about $25 an hour');
    }
    for (const line of linesOf('opportunity')) {
      expect(line).toContain('Open seat');
      expect(line).not.toContain('an hour');
    }
  });

  it('a place of one office is counted in the singular', () => {
    const one = presentSheet(
      { ...flat, place: { name: null, officeCount: 1, position: 1, of: 1 } },
      { issueId: null },
      t,
      ctx,
    );
    // A place with no name takes its first office's title.
    expect(one.place).toEqual({ title: 'Fixture County Treasurer', countLabel: '1 of 1 office' });
  });

  it('an area too large asks for a closer look', () => {
    const tooLarge = presentSheet(sheetOf(exploreMapSheetTooLarge), { issueId: null }, t, ctx);
    expect(tooLarge.status).toBe('empty');
    expect(tooLarge.emptyText).toBe('Zoom in to see offices.');
  });

  it('follows the page of offices', () => {
    const none = { ...flat.offices, items: [] };
    const statusOf = (offices: ExploreMapSheet['offices']): string =>
      presentSheet({ ...flat, offices }, { issueId: null }, t, ctx).status;
    expect(statusOf({ ...none, status: 'loading' })).toBe('loading');
    expect(statusOf({ ...none, status: 'end' })).toBe('empty');
    expect(statusOf({ ...flat.offices, status: 'loadingMore' })).toBe('ready');
    const failed = presentSheet(
      { ...flat, offices: { ...none, status: 'end' }, errorCode: 'internal' },
      { issueId: null },
      t,
      ctx,
    );
    expect(failed.status).toBe('empty');
    expect(failed.emptyText).toBe(t('errors:internal'));
  });

  it('a list with more to come says how many it shows, and offers what failed again', () => {
    const moreOf = (over: Partial<ExploreMapSheet>) =>
      presentSheet({ ...flat, ...over }, { issueId: null }, t, ctx).more;
    const rows = flat.offices.items.length;
    expect(moreOf({ offices: { ...flat.offices, status: 'end' } })).toBeNull();
    const ready = { ...flat.offices, status: 'ready' } as const;
    expect(moreOf({ offices: ready, listTotal: 41 })).toMatchObject({
      label: 'Show more',
      shown: `${String(rows)} of 41`,
      busy: false,
    });
    // A number nobody can stand by is not said.
    expect(moreOf({ offices: ready, listTotal: null })?.shown).toBeNull();
    expect(moreOf({ offices: { ...ready, status: 'loadingMore' } })?.busy).toBe(true);
    const onRetryMore = vi.fn();
    const failed = moreOf({ offices: { ...ready, status: 'moreFailed', onRetryMore } });
    expect(failed).toMatchObject({ label: 'Try again', failed: "The next offices didn't load." });
    failed?.onPress();
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    // An area too large has no second page to ask for.
    expect(
      presentSheet(sheetOf(exploreMapSheetTooLarge), { issueId: null }, t, ctx).more,
    ).toBeNull();
  });

  it('a level whose next offices did not load keeps those it shows and offers the rest again', () => {
    const sheet = sheetOf(exploreMapSelected);
    const [first] = sheet.byLevel?.groups ?? [];
    if (sheet.byLevel === null || first === undefined) throw new Error('no grouped fixture');
    const onRetry = vi.fn();
    const groups = [{ ...first, more: 'next' as const, moreFailed: true, onRetry }];
    const place = { ...sheet, byLevel: { ...sheet.byLevel, groups } };
    const [group] = presentSheet(place, { issueId: null }, t, ctx).groups ?? [];
    expect(group?.offices).toHaveLength(first.offices.length);
    expect(group?.failed).toBeNull();
    expect(group?.more).toMatchObject({
      label: 'Try again',
      failed: "The next offices didn't load.",
    });
    group?.more?.onPress();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('a county lists its offices by level of government, its own level first', () => {
    const sheet = sheetOf(exploreMapSelected);
    const place = presentSheet(sheet, { issueId: null }, t, ctx, true);
    expect(place.place).toEqual({
      title: 'Fixture County',
      countLabel: '19 offices cover some or all of this place',
    });
    expect(place.status).toBe('ready');
    expect(place.focusHeading).toBe(true);
    expect(place.offices).toEqual([]);
    expect(place.groups?.map((group) => [group.level, group.heading, group.open])).toEqual([
      ['county', 'County · 6 offices', true],
      ['local', 'Local · 2 offices', true],
      ['special', 'Special · 4 offices', false],
      ['state', 'State · 5 offices', false],
      ['federal', 'Federal · 2 offices', false],
    ]);
    // Three rows of six are shown, and the rest are one press away.
    const [county, local, special] = place.groups ?? [];
    expect(county?.offices).toHaveLength(3);
    expect(county?.more?.label).toBe('Show all 6');
    expect(local?.offices).toHaveLength(2);
    expect(local?.more).toBeNull();
    expect(special?.offices).toEqual([]);
    // The group's head says the level: its rows carry no mark, no issue tile and no win line.
    for (const row of [...(county?.offices ?? []), ...(local?.offices ?? [])]) {
      expect(row.level).toBeUndefined();
      expect(row.issueId).toBeNull();
      expect(row.issueName).toBeNull();
      expect(row.win).toBeNull();
    }
  });

  it('a group of one office is counted in the singular, and a group with more to read says so', () => {
    const sheet = sheetOf(exploreMapSelected);
    const [first] = sheet.byLevel?.groups ?? [];
    if (sheet.byLevel === null || first === undefined) throw new Error('no grouped fixture');
    const one = presentSheet(
      {
        ...sheet,
        byLevel: {
          ...sheet.byLevel,
          total: 1,
          groups: [{ ...first, count: 1, offices: first.offices.slice(0, 1), more: 'next' }],
        },
      },
      { issueId: null },
      t,
      ctx,
    );
    expect(one.place?.countLabel).toBe('1 office covers some or all of this place');
    expect(one.groups?.[0]?.heading).toBe('County · 1 office');
    expect(one.groups?.[0]?.more?.label).toBe('Show more');
  });

  it('an office whose district has no boundary of its own says it is placed approximately', () => {
    const sheet = sheetOf(exploreMapSelected);
    const place = sheet.byLevel;
    const [first] = place?.groups ?? [];
    const [entry] = first?.offices ?? [];
    if (place === null || first === undefined || entry === undefined) {
      throw new Error('no grouped fixture');
    }
    const rowsOf = (quality: 'exact' | 'county_approx'): readonly { line: string }[] =>
      presentSheet(
        {
          ...sheet,
          byLevel: {
            ...place,
            groups: [
              {
                ...first,
                offices: [
                  {
                    ...entry,
                    office: {
                      ...entry.office,
                      district: { ...entry.office.district, geometryQuality: quality },
                    },
                  },
                ],
              },
            ],
          },
        },
        { issueId: null },
        t,
        ctx,
      ).groups?.[0]?.offices ?? [];
    const exact = rowsOf('exact')[0]?.line ?? '';
    expect(exact).not.toContain('Placed approximately');
    expect(rowsOf('county_approx')[0]?.line).toBe(`${exact} · Placed approximately`);
  });

  it('the counts of a place still being worked out are said to be so', () => {
    const sheet = sheetOf(exploreMapSelected);
    if (sheet.byLevel === null) throw new Error('no grouped fixture');
    const partial = presentSheet(
      { ...sheet, byLevel: { ...sheet.byLevel, complete: false } },
      { issueId: null },
      t,
      ctx,
    );
    expect(partial.place?.countLabel).toBe(t('explore:map.placeCountPartial', { count: 19 }));
    expect(partial.place?.countLabel).not.toBe('19 offices cover some or all of this place');
  });

  it('a place whose levels are being read is loading, and one the filters empty says so', () => {
    const loading = presentSheet(sheetOf(exploreMapSheetLoading), { issueId: null }, t, ctx);
    expect(loading.status).toBe('loading');
    expect(loading.groups).toEqual([]);
    const empty = presentSheet(sheetOf(exploreMapSheetEmpty), { issueId: null }, t, ctx);
    expect(empty.status).toBe('empty');
    expect(empty.emptyText).toBe('No offices here match your filters.');
  });
});

describe('presentNearMeFailure', () => {
  it('near me failures', () => {
    expect(presentNearMeFailure('denied', t)).toBe(
      'Location is off for this app. Type your address instead.',
    );
    expect(presentNearMeFailure('blocked', t)).toBe(
      'Location access is turned off in your settings. Turn it on there, or type your address.',
    );
    expect(presentNearMeFailure('services_off', t)).toBe(
      'Location services are off on this device. Turn them on, or type your address.',
    );
    expect(presentNearMeFailure('failed', t)).toBe(
      "We couldn't get your location. Try again, or type your address.",
    );
    expect(presentNearMeFailure('outside_us', t)).toBe('You are outside the area we cover.');
    expect(presentNearMeFailure('not_covered', t)).toBe("We don't cover this place yet.");
  });
});
