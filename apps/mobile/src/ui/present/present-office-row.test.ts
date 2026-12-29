import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_NOW,
  LAST_RESULT_FIXTURES,
  OFFICE_DEPTH_FIXTURES,
  OFFICE_FIXTURES,
  WIN_LINE_FIXTURES,
} from './office-summary.fixtures';
import { presentLastResult } from './present-last-result';
import { presentOfficeRow } from './present-office-row';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

/** The zones a machine may run in: the answers never depend on it. */
const ZONES = ['America/Los_Angeles', 'Pacific/Honolulu', 'UTC'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A contested general on record. */
const WON_BY = LAST_RESULT_FIXTURES.wonBy.lastResult;

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The assertions of the first three cases, in whatever zone the process is in. */
function expectRows(): void {
  const known = presentOfficeRow(OFFICE_FIXTURES.known, t, ctx);
  expect(known).toEqual({
    illustration: 'county-treasurer',
    title: 'County Treasurer',
    line: 'Fixture Wren County, ZZ · pays $52,900 a year',
    win: null,
    deadline: 'Closes Fri, Nov 27',
    flag: null,
    href: '/office/fixture-county-treasurer',
  });
  const flagged = presentOfficeRow(OFFICE_FIXTURES.estimate, t, ctx);
  expect(flagged.flag).toBe('5 days to file');
  expect(flagged.deadline).toBe('Closes Fri, Nov 20');
  const unknown = presentOfficeRow(OFFICE_FIXTURES.allUnknown, t, ctx);
  expect(unknown.line.endsWith('· pay not known yet')).toBe(true);
  expect(unknown.deadline).toBe('Filing closes: date unavailable');
}

describe('presentOfficeRow', () => {
  it('an office as a row', () => {
    const row = presentOfficeRow(OFFICE_FIXTURES.known, t, ctx);
    expect(row).toEqual({
      illustration: 'county-treasurer',
      title: 'County Treasurer',
      line: 'Fixture Wren County, ZZ · pays $52,900 a year',
      win: null,
      deadline: 'Closes Fri, Nov 27',
      flag: null,
      href: `/office/${OFFICE_FIXTURES.known.slug}`,
    });
    // The action, the tag and the test id are the caller's.
    expect(Object.keys(row)).not.toContain('action');
    expect(Object.keys(row)).not.toContain('tag');
    expect(Object.keys(row)).not.toContain('testID');
    // An office type this build does not know draws the fallback illustration.
    expect(
      presentOfficeRow({ ...OFFICE_FIXTURES.known, officeTypeId: 'zz-unknown' }, t, ctx)
        .illustration,
    ).toBe('city-council');
  });

  it('payUpTo and president states render the line', () => {
    expect(presentOfficeRow(OFFICE_DEPTH_FIXTURES.payUpTo, t, ctx)).toEqual({
      illustration: 'city-council',
      title: 'County Council, District 2',
      line: 'Fixture Wren County, ZZ · pays up to $12,000 a year',
      win: null,
      deadline: 'Closes Fri, Nov 27',
      flag: null,
      href: '/office/fixture-county-council-district-2',
    });
    expect(presentOfficeRow(OFFICE_DEPTH_FIXTURES.president, t, ctx)).toEqual({
      illustration: 'us-president',
      title: 'President',
      line: 'Fixture Nation, US · pays $400,000 a year',
      win: null,
      deadline: 'Filing closes: date unavailable',
      flag: null,
      href: '/office/fixture-president',
    });
  });

  it('the result is the last result in words', () => {
    const wonBy = presentOfficeRow(LAST_RESULT_FIXTURES.wonBy, t, ctx);
    expect(wonBy.win).toBe('Won by 10.4 points (5,400 votes) in 2024.');
    expect(presentOfficeRow(LAST_RESULT_FIXTURES.unopposed, t, ctx).win).toBe(
      'The winner ran unopposed in 2024.',
    );
    for (const office of [
      ...Object.values(LAST_RESULT_FIXTURES),
      { ...LAST_RESULT_FIXTURES.wonBy, seats: 3 },
      ...Object.values(OFFICE_FIXTURES),
    ]) {
      expect(presentOfficeRow(office, t, ctx).win, office.id).toBe(
        presentLastResult(office, t, ctx),
      );
    }
    // No result on record: no line, and nothing else of the row changes with one.
    for (const office of Object.values(OFFICE_FIXTURES)) {
      expect(presentOfficeRow(office, t, ctx).win, office.id).toBeNull();
    }
    expect({ ...wonBy, win: null }).toEqual(presentOfficeRow(OFFICE_FIXTURES.known, t, ctx));
  });

  it("the win line in the result line's place", () => {
    const civic = presentOfficeRow(WIN_LINE_FIXTURES.civic, t, ctx);
    expect(civic.win).toBe('Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win');
    // The line stands where the last result stood: nothing else of the office changes with it.
    const { win: _line, ...withLine } = civic;
    const { win: _none, ...without } = presentOfficeRow(OFFICE_FIXTURES.known, t, ctx);
    expect(JSON.stringify(withLine)).toBe(JSON.stringify(without));
    // A last result on record gives way to the line: the two are never both said.
    const both = presentOfficeRow({ ...WIN_LINE_FIXTURES.civic, lastResult: WON_BY }, t, ctx);
    expect(both.win).toBe(civic.win);
  });

  it('no win line falls back to the last result', () => {
    // Every clause null: the office says how its last general went, as before.
    expect(presentOfficeRow({ ...OFFICE_FIXTURES.known, lastResult: WON_BY }, t, ctx).win).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
    // Neither a line nor a result: no row.
    expect(presentOfficeRow(OFFICE_FIXTURES.known, t, ctx).win).toBeNull();
    // A line that holds no more than a fee says nothing here, so the result stands.
    const hollow = {
      ...OFFICE_FIXTURES.known,
      lastResult: WON_BY,
      winLine: {
        ...OFFICE_FIXTURES.known.winLine,
        ballot: { deadline: null, feeCents: 5_000, signatures: 25 },
      },
    };
    expect(presentOfficeRow(hollow, t, ctx).win).toBe('Won by 10.4 points (5,400 votes) in 2024.');
  });

  it('a long win line keeps every figure whole', () => {
    expect(presentOfficeRow(WIN_LINE_FIXTURES.long, t, ctx).win).toBe(
      'Won by 3,402 votes in 2024 · 31.0% turnout · 12,100 votes to win',
    );
  });

  it("a holder's money and record are never in the line, whatever the API sends", () => {
    const sent = WIN_LINE_FIXTURES.moneyRecord;
    const told = presentOfficeRow(sent, t, ctx).win;
    expect(told).toContain('Unopposed in 2024');
    expect(told).not.toMatch(/raised|Voted|Dana Okafor/u);
    // With nothing else in the line, the last result stands in its place, else there is no row.
    const alone = {
      ...sent,
      lastResult: null,
      winLine: { ...sent.winLine, result: null, turnout: null, votes: null, ballot: null },
    };
    expect(presentOfficeRow(alone, t, ctx).win).toBeNull();
    expect(presentOfficeRow({ ...alone, lastResult: WON_BY }, t, ctx).win).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
  });

  it('a flag at seven days or fewer', () => {
    const row = presentOfficeRow(OFFICE_FIXTURES.estimate, t, ctx);
    expect(row.flag).toBe('5 days to file');
    expect(row.deadline).toBe('Closes Fri, Nov 20');
    // Twelve days left: the date alone.
    expect(presentOfficeRow(OFFICE_FIXTURES.known, t, ctx).flag).toBeNull();
    // The day count follows ctx.now, never the clock.
    const sixDaysOn = structuredClone(FIXTURE_NOW);
    sixDaysOn.setTime(FIXTURE_NOW.getTime() + 6 * DAY_MS);
    const later = { locale: 'en', now: sixDaysOn };
    expect(presentOfficeRow(OFFICE_FIXTURES.known, t, later).flag).toBe('6 days to file');
  });

  it('never blank', () => {
    const row = presentOfficeRow(OFFICE_FIXTURES.allUnknown, t, ctx);
    expect(row.line).toBe('Fixture Alder, ZZ · pay not known yet');
    expect(row.line.endsWith('· pay not known yet')).toBe(true);
    expect(row.deadline).toBe('Filing closes: date unavailable');
    expect(row.flag).toBeNull();
    // That the next election is not known is said in words too, and a closed window keeps its date.
    expect(presentOfficeRow(OFFICE_FIXTURES.noElection, t, ctx).deadline).toBe(
      'Next election not known yet',
    );
    expect(presentOfficeRow(OFFICE_FIXTURES.noDeadline, t, ctx).deadline).toBe(
      'Filing closes: date unavailable',
    );
    expect(presentOfficeRow(OFFICE_FIXTURES.closed, t, ctx).deadline).toBe('Closed Fri, Nov 6');
    for (const office of Object.values(OFFICE_FIXTURES)) {
      const each = presentOfficeRow(office, t, ctx);
      expect(each.line.trim(), office.id).not.toBe('');
      expect(each.deadline?.trim() ?? '', office.id).not.toBe('');
    }
  });

  it("days in the jurisdiction's zone", () => {
    for (const zone of ZONES) {
      // Node reads the zone again whenever it changes.
      vi.stubEnv('TZ', zone);
      expect(FIXTURE_NOW.getTimezoneOffset() === 0, zone).toBe(zone === 'UTC');
      expectRows();
    }
  });
});
