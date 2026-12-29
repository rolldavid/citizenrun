import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeSummary, TFunction } from '@citizenrun/shared';
import { createElement, Fragment } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { closingLineText } from '@/ui/components/deadline-line';
import type { ClosingInput } from '@/ui/components/deadline-line';

import {
  officePayMaximum,
  officeRowClosing,
  officeRowLine,
  officeRowPlace,
} from './office-row-parts';
import { FIXTURE_NOW, OFFICE_DEPTH_FIXTURES, OFFICE_FIXTURES } from './office-summary.fixtures';
import { presentOfficeCard } from './present-office-card';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the functions pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };
const ZONE = 'America/Los_Angeles';

const noop = (): void => undefined;

function proof(confidence: FieldMeta['confidence']): FieldMeta {
  return {
    sourceUrl: null,
    quote: null,
    confidence,
    checkedAt: '2026-11-09T15:00:00.000Z',
    ruleCitation: null,
    asOf: '2026-11-09',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

function office(over: Partial<OfficeSummary> = {}): OfficeSummary {
  return { ...OFFICE_FIXTURES.known, ...over };
}

/** The closing state behind an office card's closing line: the one state whose line the card shows. */
function cardClosingState(of: OfficeSummary): ClosingInput['state'] {
  const line = presentOfficeCard(
    {
      office: of,
      href: `/office/${of.slug}`,
      actions: {
        runState: 'idle',
        runUnavailable: null,
        following: false,
        bookmarked: false,
        onRun: noop,
        onToggleFollow: noop,
        onToggleBookmark: noop,
      },
      itemKey: `office:${of.id}`,
    },
    { element: createElement(Fragment), altText: 'A fixture canvas.' },
    t,
    ctx,
    {
      reason: 'Near you',
      viewerIssueIds: [],
      onOpenSources: noop,
      onOpenEffort: noop,
      testID: 'probe.card',
    },
  ).closingLine;
  if (line === null) throw new Error('A card whose canvas states no date has its closing line.');
  // The words of the two date-free states, and the opening words of the three that name a date.
  const DATE = '\u0000';
  // A closing day reads the same whether filing is known to be open or not.
  const states: ClosingInput['state'][] = ['open', 'opens', 'closed', 'unknown', 'none'];
  const matches = states.filter((state) => {
    // Closed can be said without a day.
    if (state === 'closed' && line === closingLineText({ state, date: null, time: null }, t)) {
      return true;
    }
    const [head = ''] = closingLineText({ state, date: DATE, time: null }, t).split(DATE);
    return line.startsWith(head);
  });
  expect(matches, line).toHaveLength(1);
  return matches[0] ?? 'unknown';
}

describe('officeRowPlace', () => {
  it('place', () => {
    expect(officeRowPlace(OFFICE_FIXTURES.known, t)).toBe('Fixture Wren County, ZZ');
    expect(officeRowPlace(OFFICE_FIXTURES.noDeadline, t)).toBe('Fixture Alder, ZZ');
    // A state is its own place: its name alone.
    expect(
      officeRowPlace(
        office({
          jurisdiction: {
            ...OFFICE_FIXTURES.known.jurisdiction,
            name: 'Fixture State',
            kind: 'state',
          },
        }),
        t,
      ),
    ).toBe('Fixture State');
  });
});

describe('officeRowLine', () => {
  it('row lines', () => {
    const line = (over: Partial<OfficeSummary>): string => officeRowLine(office(over), t, ctx);
    const none = { payAnnualCents: null, payAmountCents: null, payPeriod: null, payKind: null };

    expect(officeRowLine(OFFICE_FIXTURES.known, t, ctx)).toBe(
      'Fixture Wren County, ZZ · pays $52,900 a year',
    );
    expect(officeRowLine(OFFICE_FIXTURES.noDeadline, t, ctx)).toBe(
      'Fixture Alder, ZZ · pays $18,400 a year',
    );
    expect(
      officeRowLine(
        { ...OFFICE_FIXTURES.noDeadline, fieldMeta: { payAnnualCents: proof('low') } },
        t,
        ctx,
      ),
    ).toBe('Fixture Alder, ZZ · pays about $18,400 a year');
    expect(line({ fieldMeta: { payAnnualCents: proof('low') } })).toBe(
      'Fixture Wren County, ZZ · pays about $52,900 a year',
    );
    expect(line({ fieldMeta: { payAnnualCents: proof('medium') } })).toBe(
      'Fixture Wren County, ZZ · pays $52,900 a year',
    );

    // No yearly figure: the amount is written for the period its source gives, never multiplied.
    expect(line({ ...none, payKind: 'salary', payAmountCents: 4400000, payPeriod: 'year' })).toBe(
      'Fixture Wren County, ZZ · pays $44,000 a year',
    );
    expect(
      line({
        ...none,
        payKind: 'salary',
        payAmountCents: 4400000,
        payPeriod: 'year',
        fieldMeta: { payAmountCents: proof('low') },
      }),
    ).toBe('Fixture Wren County, ZZ · pays about $44,000 a year');
    expect(line({ ...none, payKind: 'stipend', payAmountCents: 45000, payPeriod: 'month' })).toBe(
      'Fixture Wren County, ZZ · pays $450 a month',
    );
    expect(
      line({
        ...none,
        payKind: 'stipend',
        payAmountCents: 45000,
        payPeriod: 'month',
        fieldMeta: { payAmountCents: proof('low') },
      }),
    ).toBe('Fixture Wren County, ZZ · pays about $450 a month');
    expect(
      line({ ...none, payKind: 'per_meeting', payAmountCents: 15000, payPeriod: 'meeting' }),
    ).toBe('Fixture Wren County, ZZ · pays $150 per meeting');
    expect(
      line({
        ...none,
        payKind: 'per_meeting',
        payAmountCents: 15000,
        payPeriod: 'meeting',
        fieldMeta: { payAmountCents: proof('low') },
      }),
    ).toBe('Fixture Wren County, ZZ · pays about $150 per meeting');

    expect(line({ ...none, payKind: 'stipend', payAmountCents: 12000, payPeriod: 'day' })).toBe(
      'Fixture Wren County, ZZ · pays $120 per day of service',
    );
    expect(
      line({
        ...none,
        payKind: 'stipend',
        payAmountCents: 12000,
        payPeriod: 'day',
        fieldMeta: { payAmountCents: proof('low') },
      }),
    ).toBe('Fixture Wren County, ZZ · pays about $120 per day of service');

    // Unpaid wins over any amount; nothing known is said plainly.
    expect(line({ payKind: 'none' })).toBe('Fixture Wren County, ZZ · unpaid');
    expect(line({ ...none, payKind: 'none' })).toBe('Fixture Wren County, ZZ · unpaid');
    expect(line(none)).toBe('Fixture Wren County, ZZ · pay not known yet');
    expect(line({ ...none, payKind: 'salary', payAmountCents: 7500 })).toBe(
      'Fixture Wren County, ZZ · pay not known yet',
    );
    expect(officeRowLine(OFFICE_FIXTURES.estimate, t, ctx)).toBe(
      'Fixture Pike Landing, ZZ · pay not known yet',
    );
    // A proof at low confidence with no amount says nothing about an amount.
    expect(line({ ...none, fieldMeta: { payAnnualCents: proof('low') } })).toBe(
      'Fixture Wren County, ZZ · pay not known yet',
    );
  });
});

describe('a pay known only as its maximum', () => {
  const none = { payAnnualCents: null, payAmountCents: null, payPeriod: null, payKind: null };

  it('payUpTo and president states render the line', () => {
    expect(officeRowLine(OFFICE_DEPTH_FIXTURES.payUpTo, t, ctx)).toBe(
      'Fixture Wren County, ZZ · pays up to $12,000 a year',
    );
    expect(officePayMaximum(OFFICE_DEPTH_FIXTURES.payUpTo)).toEqual({
      cents: 1_200_000,
      period: 'year',
    });
    // The President's pay is known: the line is the pay's, and there is no maximum to say.
    expect(officeRowLine(OFFICE_DEPTH_FIXTURES.president, t, ctx)).toBe(
      'Fixture Nation, US · pays $400,000 a year',
    );
    expect(officePayMaximum(OFFICE_DEPTH_FIXTURES.president)).toBeNull();
  });

  it('a pay known only as its minimum gives it as the law’s, never as the pay', () => {
    expect(officeRowLine(OFFICE_DEPTH_FIXTURES.payAtLeast, t, ctx)).toBe(
      'Fixture Wren County, ZZ · pay by law at least $30,000 a year',
    );
    const least = { ...none, payMinCents: 15_000 };
    const line = (payMinPeriod: OfficeSummary['payMinPeriod']): string =>
      officeRowLine(office({ ...least, payMinPeriod }), t, ctx);
    expect(line('month')).toMatch(/· pay by law at least \$150 a month$/);
    expect(line('meeting')).toMatch(/· pay by law at least \$150 per meeting$/);
    expect(line('day')).toMatch(/· pay by law at least \$150 per day of service$/);
    // A maximum, a pay and an unpaid office each win over it.
    const over = { ...least, payMinPeriod: 'year' as const };
    const says = (more: Partial<OfficeSummary>): string =>
      officeRowLine(office({ ...over, ...more }), t, ctx);
    expect(says({ payMaxCents: 1_200_000, payMaxPeriod: 'year' })).toContain('up to $12,000');
    expect(says({ payAnnualCents: 5_290_000, payKind: 'salary' })).toContain('pays $52,900 a year');
    expect(says({ payKind: 'none' })).toContain('unpaid');
  });

  it('an answer without the minimum’s fields says the pay is not known', () => {
    const {
      payMinCents: _cents,
      payMinPeriod: _period,
      ...older
    } = OFFICE_DEPTH_FIXTURES.payAtLeast;
    expect(officeRowLine(older as OfficeSummary, t, ctx)).toBe(
      'Fixture Wren County, ZZ · pay not known yet',
    );
  });

  it('the maximum keeps the period its source gives', () => {
    const line = (payMaxPeriod: OfficeSummary['payMaxPeriod']): string =>
      officeRowLine(office({ ...none, payMaxCents: 15_000, payMaxPeriod }), t, ctx);
    expect(line('year')).toBe('Fixture Wren County, ZZ · pays up to $150 a year');
    expect(line('month')).toBe('Fixture Wren County, ZZ · pays up to $150 a month');
    expect(line('meeting')).toBe('Fixture Wren County, ZZ · pays up to $150 per meeting');
    expect(line('day')).toBe('Fixture Wren County, ZZ · pays up to $150 per day of service');
    // A maximum with no period is not said.
    expect(line(null)).toBe('Fixture Wren County, ZZ · pay not known yet');
  });

  it('a pay that is known beats its maximum', () => {
    const max = { payMaxCents: 6_000_000, payMaxPeriod: 'year' } as const;
    expect(officeRowLine(office(max), t, ctx)).toBe(
      'Fixture Wren County, ZZ · pays $52,900 a year',
    );
    expect(officePayMaximum(office(max))).toBeNull();
    expect(
      officeRowLine(
        office({ ...none, ...max, payAmountCents: 10_000, payPeriod: 'meeting' }),
        t,
        ctx,
      ),
    ).toBe('Fixture Wren County, ZZ · pays $100 per meeting');
    // An office that pays nothing is known to: it never reads "up to".
    expect(officeRowLine(office({ ...none, ...max, payKind: 'none' }), t, ctx)).toBe(
      'Fixture Wren County, ZZ · unpaid',
    );
    expect(officePayMaximum(office({ ...none, ...max, payKind: 'none' }))).toBeNull();
    // With no maximum the pay is not known, as before.
    expect(officeRowLine(office(none), t, ctx)).toBe('Fixture Wren County, ZZ · pay not known yet');
  });
});

const RETIRED_AT = '2026-10-01T00:00:00.000Z';

describe('officeRowClosing', () => {
  // This file also runs with TZ set to America/Los_Angeles and to Pacific/Honolulu: the deadline is
  // read in its own zone, so every answer here is the same on any machine.
  it('closing', () => {
    const now = { locale: 'en', now: new Date('2026-11-15T17:00:00Z') };
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-20', time: null, timezone: ZONE } }),
        t,
        now,
      ),
    ).toEqual({ state: 'open', text: 'Closes Fri, Nov 20', flagLabel: '5 days to file' });
    // The last day is said and not counted, and says so where nobody states its hour.
    const last = (time: string | null, inLine = false): ReturnType<typeof officeRowClosing> =>
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-15', time, timezone: ZONE } }),
        t,
        now,
        inLine,
      );
    expect(last(null)).toEqual({
      state: 'open',
      text: 'Closes Sun, Nov 15, hour not known',
      flagLabel: 'Closes today',
    });
    expect(last(null, true).text).toBe('closes Sun, Nov 15, hour not known');
    expect(last('17:00')).toEqual({
      state: 'open',
      text: 'Closes Sun, Nov 15 at 5:00 pm Pacific',
      flagLabel: 'Closes today',
    });
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-27', time: null, timezone: ZONE } }),
        t,
        now,
      ),
    ).toEqual({ state: 'open', text: 'Closes Fri, Nov 27', flagLabel: null });
    // Seven days left is flagged, eight is not.
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-22', time: null, timezone: ZONE } }),
        t,
        now,
      ).flagLabel,
    ).toBe('7 days to file');
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-23', time: null, timezone: ZONE } }),
        t,
        now,
      ).flagLabel,
    ).toBeNull();
    // The deadline's zone falls back to the jurisdiction's.
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-20', time: null, timezone: null } }),
        t,
        now,
      ),
    ).toEqual({ state: 'open', text: 'Closes Fri, Nov 20', flagLabel: '5 days to file' });
    // A closing hour is said only where a source states one.
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-20', time: '17:00', timezone: ZONE } }),
        t,
        now,
      ),
    ).toEqual({
      state: 'open',
      text: 'Closes Fri, Nov 20 at 5:00 pm Pacific',
      flagLabel: '5 days to file',
    });
    expect(
      officeRowClosing(office({ filingStatus: 'no_election', filingDeadline: null }), t, now),
    ).toEqual({ state: 'none', text: 'Next election not known yet', flagLabel: null });
    expect(
      officeRowClosing(
        office({
          filingStatus: 'closed',
          filingDeadline: { date: '2026-11-06', time: null, timezone: ZONE },
        }),
        t,
        now,
      ),
    ).toEqual({ state: 'closed', text: 'Closed Fri, Nov 6', flagLabel: null });
    // A date that has passed is closed whatever the stored status says.
    expect(
      officeRowClosing(
        office({ filingDeadline: { date: '2026-11-06', time: null, timezone: ZONE } }),
        t,
        now,
      ),
    ).toEqual({ state: 'closed', text: 'Closed Fri, Nov 6', flagLabel: null });
    // Closed with no date to name, and no date to name while it is not closed.
    expect(
      officeRowClosing(office({ filingStatus: 'closed', filingDeadline: null }), t, now),
    ).toEqual({ state: 'closed', text: 'Filing closed', flagLabel: null });
    expect(
      officeRowClosing(office({ filingStatus: 'open', filingDeadline: null }), t, now),
    ).toEqual({ state: 'unknown', text: 'Filing closes: date unavailable', flagLabel: null });
  });

  it('closing states', () => {
    const closing = (of: OfficeSummary) => officeRowClosing(of, t, ctx);
    expect(closing(OFFICE_FIXTURES.known)).toEqual({
      state: 'open',
      text: 'Closes Fri, Nov 27',
      flagLabel: null,
    });
    expect(closing(OFFICE_FIXTURES.estimate)).toEqual({
      state: 'open',
      text: 'Closes Fri, Nov 20',
      flagLabel: '5 days to file',
    });
    expect(closing(OFFICE_FIXTURES.noDeadline)).toEqual({
      state: 'unknown',
      text: 'Filing closes: date unavailable',
      flagLabel: null,
    });
    expect(closing(OFFICE_FIXTURES.allUnknown)).toEqual({
      state: 'unknown',
      text: 'Filing closes: date unavailable',
      flagLabel: null,
    });
    expect(closing(OFFICE_FIXTURES.noElection)).toEqual({
      state: 'none',
      text: 'Next election not known yet',
      flagLabel: null,
    });
    expect(closing(OFFICE_FIXTURES.closed)).toEqual({
      state: 'closed',
      text: 'Closed Fri, Nov 6',
      flagLabel: null,
    });
  });

  it('an office whose government has ended: its place alone, then the day', () => {
    const ended = office({ endedOn: '2026-06-30' });
    expect(officeRowLine(ended, t, ctx)).toBe(officeRowPlace(ended, t));
    expect(officeRowClosing(ended, t, ctx)).toEqual({
      state: 'none',
      text: 'Government ended Jun 30, 2026',
      flagLabel: null,
    });
  });

  it('an office that is no longer listed has no next election looked for', () => {
    const retiredAt = RETIRED_AT;
    expect(officeRowClosing({ ...OFFICE_FIXTURES.noElection, retiredAt }, t, ctx)).toEqual({
      state: 'none',
      text: 'No longer listed',
      flagLabel: null,
    });
    // A date on file is said as before.
    expect(officeRowClosing({ ...OFFICE_FIXTURES.closed, retiredAt }, t, ctx).text).toBe(
      'Closed Fri, Nov 6',
    );
  });

  it('a party seat that no one files for says where it is filled', () => {
    for (const [partySelection, text] of [
      ['caucus', 'Filled at a party caucus'],
      ['party_meeting', 'Filled at a party meeting'],
    ] as const) {
      for (const fixture of [OFFICE_FIXTURES.noElection, OFFICE_FIXTURES.noDeadline]) {
        const said = officeRowClosing({ ...fixture, partySelection }, t, ctx);
        expect(said).toEqual({ state: 'none', text, flagLabel: null });
      }
      // A date on file is said as before, and an office no longer listed says that.
      expect(officeRowClosing({ ...OFFICE_FIXTURES.known, partySelection }, t, ctx).text).toBe(
        'Closes Fri, Nov 27',
      );
      // With an election on file only the closing date is not known.
      const { nextElection } = OFFICE_FIXTURES.known;
      const dated = { ...OFFICE_FIXTURES.noDeadline, nextElection };
      expect(officeRowClosing({ ...dated, partySelection }, t, ctx)).toEqual(
        officeRowClosing(dated, t, ctx),
      );
      const retired = { ...OFFICE_FIXTURES.noElection, partySelection, retiredAt: RETIRED_AT };
      expect(officeRowClosing(retired, t, ctx).text).toBe('No longer listed');
    }
    expect(
      officeRowClosing({ ...OFFICE_FIXTURES.noElection, partySelection: 'primary_ballot' }, t, ctx)
        .text,
    ).toBe('Next election not known yet');
  });

  it('after other words in one line the text begins with a small letter', () => {
    const caucus = { ...OFFICE_FIXTURES.noElection, partySelection: 'caucus' } as const;
    const meeting = { ...OFFICE_FIXTURES.noElection, partySelection: 'party_meeting' } as const;
    const offices = [
      ...Object.values(OFFICE_FIXTURES),
      office({ endedOn: '2026-06-30' }),
      { ...OFFICE_FIXTURES.noElection, retiredAt: RETIRED_AT },
      caucus,
      meeting,
    ];
    for (const each of offices) {
      const alone = officeRowClosing(each, t, ctx).text;
      expect(alone).toMatch(/^[A-Z]/u);
      expect(officeRowClosing(each, t, ctx, true).text).toBe(
        alone.charAt(0).toLowerCase() + alone.slice(1),
      );
    }
  });

  it('an answer without the last day of the government reads as an office that stands', () => {
    const standing = office({});
    const older = structuredClone(standing);
    Reflect.deleteProperty(older, 'endedOn');
    expect(officeRowLine(older, t, ctx)).toBe(officeRowLine(standing, t, ctx));
    expect(officeRowClosing(older, t, ctx)).toEqual(officeRowClosing(standing, t, ctx));
  });

  it('same closing state as the office card', () => {
    const offices: OfficeSummary[] = [
      ...Object.values(OFFICE_FIXTURES),
      // A closed status with no date, a passed date under an open status, a date in another year.
      office({ filingStatus: 'closed', filingDeadline: null }),
      office({ filingDeadline: { date: '2026-11-06', time: null, timezone: ZONE } }),
      office({ filingDeadline: { date: '2027-02-05', time: '17:00', timezone: null } }),
      office({ filingStatus: 'not_open_yet' }),
      office({ filingStatus: 'not_open_yet', filingOpens: '2026-11-20' }),
      office({ filingStatus: 'opens_not_known', filingDeadline: null }),
    ];
    for (const of of offices) {
      const { state } = officeRowClosing(of, t, ctx);
      expect(state === 'closes' ? 'open' : state, `${of.title} ${of.filingStatus}`).toBe(
        cardClosingState(of),
      );
    }
  });
});
