import { createI18n } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { FIXTURE_NOW, OFFICE_FIXTURES } from './office-summary.fixtures';
import { presentMapPlaceOffice } from './present-map-place-office';

// The closing text is pure; the parts that draw it load modules only a page or a phone can.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };
const COUNTY = 'Fixture Wren County';
const { known } = OFFICE_FIXTURES;

const row = (office: OfficeSummary, chosen: string | null = COUNTY) =>
  presentMapPlaceOffice(office, chosen, t, ctx);

describe('presentMapPlaceOffice', () => {
  it('says what the office pays and when filing closes, with no place, mark, issue or win line', () => {
    expect(row(known)).toEqual({
      id: 'fixture-office-1',
      illustration: 'county-treasurer',
      issueId: null,
      issueName: null,
      title: 'County Treasurer',
      line: 'Pays $52,900 a year',
      win: null,
      deadline: { flagLabel: null, text: 'closes Nov\u00a027', inline: true },
      href: '/office/fixture-county-treasurer',
    });
  });

  it('names the office place where it is not the place chosen', () => {
    expect(row(known, 'Fixture State').line).toBe('Fixture Wren County, ZZ · Pays $52,900 a year');
  });

  it('does not name the place again under a title that is the place', () => {
    const board: OfficeSummary = { ...known, title: 'Fixture Wren County' };
    expect(row(board, 'Fixture State').line).toBe('Pays $52,900 a year');
  });

  it('leaves out what is not known, and never guesses it', () => {
    const office = OFFICE_FIXTURES.allUnknown;
    expect(row(office, office.jurisdiction.name)).toMatchObject({ line: '', deadline: null });
  });

  it('a closing date that begins the line has a capital, and one after a flag has not', () => {
    const payUnknown: OfficeSummary = {
      ...known,
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
    };
    const filingDeadline = { date: '2027-12-17', time: '12:00', timezone: 'America/New_York' };
    expect(row(payUnknown)).toMatchObject({ line: '', deadline: { text: 'Closes Nov\u00a027' } });
    expect(row({ ...payUnknown, filingDeadline }).deadline?.text).toBe(
      'Closes Dec\u00a017,\u00a02027 at 12:00 noon Eastern',
    );
    const close = OFFICE_FIXTURES.estimate;
    const flagged: OfficeSummary = { ...payUnknown, filingDeadline: close.filingDeadline };
    expect(row(flagged).deadline).toMatchObject({
      flagLabel: '5 days to file',
      text: 'closes Nov\u00a020',
    });
  });

  it('an unpaid office says so', () => {
    const unpaid: OfficeSummary = {
      ...known,
      payKind: 'none',
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
    };
    expect(row(unpaid).line).toBe('Unpaid');
  });

  it.each([
    ['month', 'Pays $450 a month'],
    ['meeting', 'Pays $450 per meeting'],
    ['day', 'Pays $450 per day of service'],
  ] as const)('pay by the %s keeps the period its source gives', (payPeriod, line) => {
    expect(row({ ...known, payAnnualCents: null, payAmountCents: 45000, payPeriod }).line).toBe(
      line,
    );
  });

  it('the most the law allows is not written as what is paid', () => {
    const capped: OfficeSummary = {
      ...known,
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
      payMaxCents: 1200000,
      payMaxPeriod: 'year',
    };
    expect(row(capped).line).toBe('Pays up to $12,000 a year');
  });

  it('the least the law allows is said as the law’s', () => {
    const base: OfficeSummary = {
      ...known,
      payAnnualCents: null,
      payKind: null,
      payAmountCents: null,
      payPeriod: null,
      payMinCents: 3000000,
      payMinPeriod: 'year',
    };
    expect(row(base).line).toBe('Pay by law at least $30,000 a year');
    expect(row({ ...base, payMinPeriod: 'month' }).line).toBe(
      'Pay by law at least $30,000 a month',
    );
    expect(row({ ...base, payMinPeriod: 'meeting' }).line).toBe(
      'Pay by law at least $30,000 per meeting',
    );
    expect(row({ ...base, payMinPeriod: 'day' }).line).toBe(
      'Pay by law at least $30,000 per day of service',
    );
    expect(row({ ...base, payMaxCents: 6000000, payMaxPeriod: 'year' }).line).toBe(
      'Pays up to $60,000 a year',
    );
  });

  it('an answer without the minimum’s fields reads as a pay not known', () => {
    const unknown: OfficeSummary = {
      ...known,
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
    };
    const { payMinCents: _cents, payMinPeriod: _period, ...older } = unknown;
    expect(row(older as OfficeSummary)).toEqual(row(unknown));
  });

  it('an approximate place is said last', () => {
    const office: OfficeSummary = {
      ...known,
      district: { ...known.district, geometryQuality: 'county_approx' },
    };
    expect(row(office).line).toBe('Pays $52,900 a year · Placed approximately');
  });

  it('seven days or fewer keep the flag, and a date in another year says its year', () => {
    const close = OFFICE_FIXTURES.estimate;
    expect(row(close, close.jurisdiction.name).deadline).toMatchObject({
      flagLabel: '5 days to file',
      text: 'closes Nov\u00a020',
    });
    const later: OfficeSummary = {
      ...known,
      filingDeadline: { date: '2027-01-08', time: null, timezone: 'America/New_York' },
    };
    expect(row(later).deadline?.text).toBe('closes Jan\u00a08,\u00a02027');
  });
});
