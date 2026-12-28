import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { winLineOf } from '@/lib/view-models/win';

import { WIN_LINE_BUDGET } from './office-win-line';
import {
  FIXTURE_NOW,
  LAST_RESULT_FIXTURES,
  OFFICE_DEPTH_FIXTURES,
  OFFICE_FIXTURES,
  WIN_LINE_FIXTURES,
} from './office-summary.fixtures';
import { presentLastResult } from './present-last-result';
import { presentMapSheetOffice } from './present-map-sheet-office';
import { presentWinLine } from './present-win';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

/** What stands between two clauses of a win line. */
const SEPARATOR = ' · ';
/** A contested general on record. */
const WON_BY = LAST_RESULT_FIXTURES.wonBy.lastResult;

afterEach(() => {
  vi.useRealTimers();
});

describe('presentMapSheetOffice', () => {
  it('an office as a sheet row', () => {
    expect(presentMapSheetOffice(OFFICE_FIXTURES.known, t, ctx)).toEqual({
      id: 'fixture-office-1',
      illustration: 'county-treasurer',
      issueId: 'property-taxes',
      issueName: 'Property taxes',
      title: 'County Treasurer',
      line: 'Fixture Wren County, ZZ · pays $52,900 a year',
      win: null,
      deadline: { flagLabel: null, text: 'Closes Fri, Nov 27' },
      href: '/office/fixture-county-treasurer',
    });
    expect(presentMapSheetOffice(OFFICE_FIXTURES.estimate, t, ctx)).toEqual({
      id: 'fixture-office-3',
      illustration: 'water-district-board',
      issueId: 'water-land',
      issueName: 'Water and land',
      title: 'Water District Board',
      line: 'Fixture Pike Landing, ZZ · pay not known yet',
      win: null,
      deadline: { flagLabel: '5 days to file', text: 'Closes Fri, Nov 20' },
      href: '/office/fixture-water-district-board',
    });
    // No date on record: the row still says so.
    expect(presentMapSheetOffice(OFFICE_FIXTURES.noDeadline, t, ctx)).toMatchObject({
      issueId: 'wages-workers',
      issueName: 'Wages',
      line: 'Fixture Alder, ZZ · pays $18,400 a year',
      deadline: { flagLabel: null, text: 'Filing deadline not known yet' },
    });
    // No headline issue: the first of the office's issues leads; with none, no tile.
    expect(
      presentMapSheetOffice({ ...OFFICE_FIXTURES.known, headlineIssueId: null }, t, ctx),
    ).toMatchObject({ issueId: 'property-taxes', issueName: 'Property taxes' });
    expect(presentMapSheetOffice(OFFICE_FIXTURES.allUnknown, t, ctx)).toMatchObject({
      issueId: null,
      issueName: null,
      line: 'Fixture Alder, ZZ · pay not known yet',
      deadline: { flagLabel: null, text: 'Filing deadline not known yet' },
    });
    // An issue this build has no short name for keeps its tile and loses the label.
    expect(
      presentMapSheetOffice({ ...OFFICE_FIXTURES.known, headlineIssueId: 'zz-unknown' }, t, ctx),
    ).toMatchObject({ issueId: 'zz-unknown', issueName: null });
    // An office type this build does not know draws the fallback illustration.
    expect(
      presentMapSheetOffice({ ...OFFICE_FIXTURES.known, officeTypeId: 'zz-unknown' }, t, ctx)
        .illustration,
    ).toBe('city-council');
  });

  it('payUpTo and president states render the line', () => {
    expect(presentMapSheetOffice(OFFICE_DEPTH_FIXTURES.payUpTo, t, ctx)).toEqual({
      id: 'fixture-office-7',
      illustration: 'city-council',
      issueId: 'property-taxes',
      issueName: 'Property taxes',
      title: 'County Council, District 2',
      line: 'Fixture Wren County, ZZ · pays up to $12,000 a year',
      win: null,
      deadline: { flagLabel: null, text: 'Closes Fri, Nov 27' },
      href: '/office/fixture-county-council-district-2',
    });
    expect(presentMapSheetOffice(OFFICE_DEPTH_FIXTURES.president, t, ctx)).toEqual({
      id: 'fixture-office-8',
      illustration: 'us-president',
      issueId: null,
      issueName: null,
      title: 'President',
      line: 'Fixture Nation, US · pays $400,000 a year',
      win: null,
      deadline: { flagLabel: null, text: 'Filing deadline not known yet' },
      href: '/office/fixture-president',
    });
  });

  it('the result is the last result in words', () => {
    const wonBy = presentMapSheetOffice(LAST_RESULT_FIXTURES.wonBy, t, ctx);
    expect(wonBy.win).toBe('Won by 10.4 points (5,400 votes) in 2024.');
    expect(presentMapSheetOffice(LAST_RESULT_FIXTURES.unopposed, t, ctx).win).toBe(
      'The winner ran unopposed in 2024.',
    );
    for (const office of [
      ...Object.values(LAST_RESULT_FIXTURES),
      { ...LAST_RESULT_FIXTURES.wonBy, seats: 3 },
      ...Object.values(OFFICE_FIXTURES),
    ]) {
      expect(presentMapSheetOffice(office, t, ctx).win, office.id).toBe(
        presentLastResult(office, t, ctx),
      );
    }
    // No result on record: no line, and nothing else of the row changes with one.
    for (const office of Object.values(OFFICE_FIXTURES)) {
      expect(presentMapSheetOffice(office, t, ctx).win, office.id).toBeNull();
    }
    expect({ ...wonBy, win: null }).toEqual(presentMapSheetOffice(OFFICE_FIXTURES.known, t, ctx));
    // An office with no next election known still says how its last one went.
    const noElection = presentMapSheetOffice(
      { ...OFFICE_FIXTURES.noElection, lastResult: LAST_RESULT_FIXTURES.unopposed.lastResult },
      t,
      ctx,
    );
    expect(noElection.deadline).toBeNull();
    expect(noElection.win).toBe('The winner ran unopposed in 2024.');
  });

  it("the win line in the result line's place", () => {
    const civic = presentMapSheetOffice(WIN_LINE_FIXTURES.civic, t, ctx);
    expect(civic.win).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · $50 fee · 0 signatures',
    );
    // The line stands where the last result stood: nothing else of the office changes with it.
    const { win: _line, ...withLine } = civic;
    const { win: _none, ...without } = presentMapSheetOffice(OFFICE_FIXTURES.known, t, ctx);
    expect(JSON.stringify(withLine)).toBe(JSON.stringify(without));
    // A last result on record gives way to the line: the two are never both said.
    const both = presentMapSheetOffice({ ...WIN_LINE_FIXTURES.civic, lastResult: WON_BY }, t, ctx);
    expect(both.win).toBe(civic.win);
  });

  it('no win line falls back to the last result', () => {
    // Every clause null: the office says how its last general went, as before.
    expect(
      presentMapSheetOffice({ ...OFFICE_FIXTURES.known, lastResult: WON_BY }, t, ctx).win,
    ).toBe('Won by 10.4 points (5,400 votes) in 2024.');
    // Neither a line nor a result: no row.
    expect(presentMapSheetOffice(OFFICE_FIXTURES.known, t, ctx).win).toBeNull();
    // A ballot clause with nothing in it says nothing, so the result stands.
    const hollow = {
      ...OFFICE_FIXTURES.known,
      lastResult: WON_BY,
      winLine: {
        ...OFFICE_FIXTURES.known.winLine,
        ballot: { deadline: null, feeCents: null, signatures: null },
      },
    };
    expect(presentMapSheetOffice(hollow, t, ctx).win).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
  });

  it('a long win line keeps every figure whole', () => {
    const whole = presentWinLine(winLineOf(WIN_LINE_FIXTURES.long), t, ctx.locale) ?? '';
    const clauses = whole.split(SEPARATOR);
    const drawn = presentMapSheetOffice(WIN_LINE_FIXTURES.long, t, ctx).win ?? '';
    const kept = drawn.split(SEPARATOR);
    // Shorter than the whole line, within its room, and made of whole clauses in their order.
    expect(drawn.length).toBeLessThan(whole.length);
    expect(drawn.length).toBeLessThanOrEqual(WIN_LINE_BUDGET.row);
    expect(drawn).not.toMatch(/…|\.\.\./u);
    expect(kept.every((clause) => clauses.includes(clause))).toBe(true);
    expect(kept).toEqual(clauses.filter((clause) => kept.includes(clause)));
    // Clauses leave from the end; the ballot clause, the last of the line, is the last to go.
    expect(drawn.startsWith('Won by 3,402 votes in 2024 · 31.0% turnout')).toBe(true);
    expect(drawn.endsWith('$1,250 fee · 1,500 signatures')).toBe(true);
    expect(drawn).not.toMatch(/Voted yes|raised/u);
    // A line of one clause is never shortened to nothing, whatever its length.
    const lone = {
      ...WIN_LINE_FIXTURES.long,
      winLine: {
        ...WIN_LINE_FIXTURES.long.winLine,
        result: null,
        turnout: null,
        votes: null,
        ballot: null,
        record: null,
      },
    };
    expect(presentMapSheetOffice(lone, t, ctx).win).toBe(
      'Carolina Wynn-Abernathy Featherstonehaugh raised $1,152,000 (winners: about $980,000)',
    );
  });

  it('money and record clauses are drawn when sent and absent when null', () => {
    const sent = WIN_LINE_FIXTURES.moneyRecord;
    const roomy = {
      ...sent,
      winLine: { ...sent.winLine, turnout: null, votes: null, ballot: null },
    };
    // As the API sends it, in the line's order; the record clause, the later of the two, has no room.
    expect(presentMapSheetOffice(roomy, t, ctx).win).toBe(
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
    );
    const recordOnly = { ...roomy, winLine: { ...roomy.winLine, money: null } };
    expect(presentMapSheetOffice(recordOnly, t, ctx).win).toBe(
      'Unopposed in 2024 · Voted yes on Fixture Ord. 2026-14 (Housing costs)',
    );
    const moneyOnly = { ...roomy, winLine: { ...roomy.winLine, record: null } };
    expect(presentMapSheetOffice(moneyOnly, t, ctx).win).toBe(
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
    );
    // Switched off or held: sent null, and nothing of them is drawn.
    expect(presentMapSheetOffice(WIN_LINE_FIXTURES.civic, t, ctx).win).not.toMatch(
      /raised|Voted|Dana Okafor/u,
    );
  });

  it('a party seat says where it is filled in place of a closing date', () => {
    const seat = { ...OFFICE_FIXTURES.noElection, partySelection: 'caucus' } as const;
    expect(presentMapSheetOffice(seat, t, ctx).deadline).toEqual({
      flagLabel: null,
      text: 'Filled at a party caucus',
    });
  });

  it('no election, no deadline', () => {
    const row = presentMapSheetOffice(OFFICE_FIXTURES.noElection, t, ctx);
    expect(row.deadline).toBeNull();
    expect(row.line).toBe('Fixture Wren County, ZZ · pays $52,900 a year');
    // A closed window keeps its line.
    expect(presentMapSheetOffice(OFFICE_FIXTURES.closed, t, ctx).deadline).toEqual({
      flagLabel: null,
      text: 'Closed Fri, Nov 6',
    });
  });

  it('pure', () => {
    // The clock of the machine is never read: the same context gives the same row at any time.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2020-01-01T00:00:00.000Z'));
    const early = Object.values(OFFICE_FIXTURES).map((office) =>
      presentMapSheetOffice(office, t, ctx),
    );
    vi.setSystemTime(new Date('2031-07-04T12:00:00.000Z'));
    const late = Object.values(OFFICE_FIXTURES).map((office) =>
      presentMapSheetOffice(office, t, ctx),
    );
    expect(late).toEqual(early);
    // And the fixtures are not changed by it.
    expect(OFFICE_FIXTURES.known.filingDeadline?.date).toBe('2026-11-27');
  });
});
