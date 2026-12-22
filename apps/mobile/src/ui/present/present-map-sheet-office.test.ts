import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_NOW,
  LAST_RESULT_FIXTURES,
  OFFICE_DEPTH_FIXTURES,
  OFFICE_FIXTURES,
} from './office-summary.fixtures';
import { presentLastResult } from './present-last-result';
import { presentMapSheetOffice } from './present-map-sheet-office';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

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
      result: null,
      deadline: { flagLabel: null, text: 'closes Fri, Nov 27' },
      href: '/office/fixture-county-treasurer',
    });
    expect(presentMapSheetOffice(OFFICE_FIXTURES.estimate, t, ctx)).toEqual({
      id: 'fixture-office-3',
      illustration: 'water-district-board',
      issueId: 'water-land',
      issueName: 'Water and land',
      title: 'Water District Board',
      line: 'Fixture Pike Landing, ZZ · pay not known yet',
      result: null,
      deadline: { flagLabel: '5 days to file', text: 'closes Fri, Nov 20' },
      href: '/office/fixture-water-district-board',
    });
    // No date on record: the row still says so.
    expect(presentMapSheetOffice(OFFICE_FIXTURES.noDeadline, t, ctx)).toMatchObject({
      issueId: 'wages-workers',
      issueName: 'Wages',
      line: 'Fixture Alder, ZZ · pays $18,400 a year',
      deadline: { flagLabel: null, text: 'filing deadline not known yet' },
    });
    // No headline issue: the first of the office's issues leads; with none, no tile.
    expect(
      presentMapSheetOffice({ ...OFFICE_FIXTURES.known, headlineIssueId: null }, t, ctx),
    ).toMatchObject({ issueId: 'property-taxes', issueName: 'Property taxes' });
    expect(presentMapSheetOffice(OFFICE_FIXTURES.allUnknown, t, ctx)).toMatchObject({
      issueId: null,
      issueName: null,
      line: 'Fixture Alder, ZZ · pay not known yet',
      deadline: { flagLabel: null, text: 'filing deadline not known yet' },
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
      result: null,
      deadline: { flagLabel: null, text: 'closes Fri, Nov 27' },
      href: '/office/fixture-county-council-district-2',
    });
    expect(presentMapSheetOffice(OFFICE_DEPTH_FIXTURES.president, t, ctx)).toEqual({
      id: 'fixture-office-8',
      illustration: 'us-president',
      issueId: null,
      issueName: null,
      title: 'President',
      line: 'Fixture Nation, US · pays $400,000 a year',
      result: null,
      deadline: { flagLabel: null, text: 'filing deadline not known yet' },
      href: '/office/fixture-president',
    });
  });

  it('the result is the last result in words', () => {
    const wonBy = presentMapSheetOffice(LAST_RESULT_FIXTURES.wonBy, t, ctx);
    expect(wonBy.result).toBe('Won by 10.4 points (5,400 votes) in 2024.');
    expect(presentMapSheetOffice(LAST_RESULT_FIXTURES.unopposed, t, ctx).result).toBe(
      'The winner ran unopposed in 2024.',
    );
    for (const office of [
      ...Object.values(LAST_RESULT_FIXTURES),
      { ...LAST_RESULT_FIXTURES.wonBy, seats: 3 },
      ...Object.values(OFFICE_FIXTURES),
    ]) {
      expect(presentMapSheetOffice(office, t, ctx).result, office.id).toBe(
        presentLastResult(office, t, ctx),
      );
    }
    // No result on record: no line, and nothing else of the row changes with one.
    for (const office of Object.values(OFFICE_FIXTURES)) {
      expect(presentMapSheetOffice(office, t, ctx).result, office.id).toBeNull();
    }
    expect({ ...wonBy, result: null }).toEqual(
      presentMapSheetOffice(OFFICE_FIXTURES.known, t, ctx),
    );
    // An office with no election scheduled still says how its last one went.
    const noElection = presentMapSheetOffice(
      { ...OFFICE_FIXTURES.noElection, lastResult: LAST_RESULT_FIXTURES.unopposed.lastResult },
      t,
      ctx,
    );
    expect(noElection.deadline).toBeNull();
    expect(noElection.result).toBe('The winner ran unopposed in 2024.');
  });

  it('no election, no deadline', () => {
    const row = presentMapSheetOffice(OFFICE_FIXTURES.noElection, t, ctx);
    expect(row.deadline).toBeNull();
    expect(row.line).toBe('Fixture Wren County, ZZ · pays $52,900 a year');
    // A closed window keeps its line.
    expect(presentMapSheetOffice(OFFICE_FIXTURES.closed, t, ctx).deadline).toEqual({
      flagLabel: null,
      text: 'closed Fri, Nov 6',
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
