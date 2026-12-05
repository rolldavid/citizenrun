import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeSummary, TFunction } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  NO_PHOTO_OPTIONS,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import { THUMBNAIL_FIXTURES, THUMBNAIL_NOW } from '../__fixtures__/thumbnail.fixtures.ts';
import type { CardContext } from '../feed.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { deadlineOn, t } from '../regions/testing/support.ts';
import { canDraw } from '../text/fold.ts';
import { countText, moneyText } from './figures.ts';
import { officePay } from './office-facts.ts';
import { buildRunAgainstModel } from './run-against.ts';
import type { RunAgainstData } from './run-against.ts';
import {
  buildOfficeThumb,
  THUMB_LINE_STYLE,
  THUMB_LINE_WIDTH,
  thumbFitProblems,
} from './thumbnail.ts';
import type { ThumbModel } from './thumbnail.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx: CardContext = { locale: 'en', now: THUMBNAIL_NOW };

function thumbOf(data: RunAgainstData, translate: TFunction = t): ThumbModel {
  return buildOfficeThumb(data, translate, ctx);
}

/** The data of a thumbnail for the known fixture's office with some of its fields replaced. */
function dataWith(overrides: Partial<OfficeSummary>): RunAgainstData {
  const { known } = THUMBNAIL_FIXTURES;
  return { ...known, office: { ...known.office, ...overrides } };
}

/** No pay on record. */
const NO_PAY = {
  payKind: null,
  payAnnualCents: null,
  payAmountCents: null,
  payPeriod: null,
} as const;
/** No pay and no votes on record. */
const NO_PAY_NO_VOTES = { ...NO_PAY, votesToWin: null, votesEstimated: null } as const;
/** Nothing a thumbnail could count. */
const NOTHING_KNOWN: Partial<OfficeSummary> = {
  ...NO_PAY_NO_VOTES,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  fieldMeta: {},
};

const PROOF: Readonly<Record<'high' | 'low', FieldMeta>> = {
  high: {
    sourceUrl: 'https://elections.wrencounty.example/budget-2026',
    quote: null,
    confidence: 'high',
    checkedAt: '2026-11-09T15:00:00Z',
    ruleCitation: null,
    asOf: '2026-11-09',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  },
  low: {
    sourceUrl: null,
    quote: null,
    confidence: 'low',
    checkedAt: '2026-11-09T15:00:00Z',
    ruleCitation: null,
    asOf: '2026-11-09',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  },
};

describe('buildOfficeThumb', () => {
  it('known', () => {
    expect(thumbOf(THUMBNAIL_FIXTURES.known)).toEqual({
      kind: 'office',
      issueId: 'property-taxes',
      title: 'County Treasurer',
      illustrationId: 'county-treasurer',
      big: { kind: 'figure', value: '$52,900', aboutWord: null, caption: 'a year' },
      lastLine: '12 days · Fri, Nov 27',
    });
  });

  it('noDeadline', () => {
    const model = thumbOf(THUMBNAIL_FIXTURES.noDeadline);
    expect(model).toMatchObject({
      issueId: 'wages-workers',
      title: 'City Council, Ward 3',
      illustrationId: 'city-council',
      big: { kind: 'figure', value: '$18,400', aboutWord: null, caption: 'a year' },
      lastLine: 'Fixture Alder, ZZ',
    });
  });

  it('estimate', () => {
    const model = thumbOf(THUMBNAIL_FIXTURES.estimate);
    expect(model.issueId).toBe('water-land');
    expect(model.big).toEqual({
      kind: 'figure',
      value: '2,100',
      aboutWord: 'about',
      caption: 'votes to win',
    });
    expect(model.lastLine).toBe('5 days · Fri, Nov 20');
  });

  it('the lead issue', () => {
    expect(thumbOf(THUMBNAIL_FIXTURES.known).issueId).toBe('property-taxes');
    expect(
      thumbOf(dataWith({ headlineIssueId: null, issues: [{ issueId: 'schools', relevance: 2 }] }))
        .issueId,
    ).toBe('schools');
    expect(thumbOf(dataWith({ headlineIssueId: null, issues: [] })).issueId).toBeNull();
  });

  it('days as the big number', () => {
    const twelve = thumbOf(dataWith(NO_PAY_NO_VOTES));
    expect(twelve.big).toEqual({
      kind: 'figure',
      value: '12',
      aboutWord: null,
      caption: 'days to file',
    });
    expect(twelve.lastLine).toBe('12 days · Fri, Nov 27');

    const tomorrow = thumbOf(
      dataWith({ ...NO_PAY_NO_VOTES, filingDeadline: deadlineOn('2026-11-16') }),
    );
    expect(tomorrow.big).toEqual({
      kind: 'figure',
      value: '1',
      aboutWord: null,
      caption: 'day to file',
    });
    expect(tomorrow.lastLine).toBe('1 day · Mon, Nov 16');
  });

  it('the day count is the jurisdiction’s, not the clock’s', () => {
    // At 06:00 UTC on the 16th it is still the 15th in the fixtures' zone.
    const late: CardContext = { locale: 'en', now: new Date('2026-11-16T06:00:00.000Z') };
    expect(buildOfficeThumb(THUMBNAIL_FIXTURES.known, t, late).lastLine).toBe(
      '12 days · Fri, Nov 27',
    );
    // A deadline today still counts: zero days, with its date.
    expect(thumbOf(dataWith({ filingDeadline: deadlineOn('2026-11-15') })).lastLine).toBe(
      '0 days · Sun, Nov 15',
    );
  });

  it('unpaid', () => {
    const model = thumbOf(
      dataWith({ payKind: 'none', payAnnualCents: null, payAmountCents: null, payPeriod: null }),
    );
    expect(model.big).toMatchObject({ kind: 'figure', value: '$0', caption: 'unpaid' });
  });

  it('per meeting and per month', () => {
    const perMeeting = thumbOf(
      dataWith({
        payKind: 'per_meeting',
        payAnnualCents: null,
        payAmountCents: 15000,
        payPeriod: 'meeting',
        fieldMeta: { payAmountCents: PROOF.high },
      }),
    );
    // The amount as stated: never multiplied into a yearly figure.
    expect(perMeeting.big).toEqual({
      kind: 'figure',
      value: '$150',
      aboutWord: null,
      caption: 'per meeting',
    });
    const perMonth = thumbOf(
      dataWith({
        payKind: 'stipend',
        payAnnualCents: null,
        payAmountCents: 15000,
        payPeriod: 'month',
        fieldMeta: { payAmountCents: PROOF.high },
      }),
    );
    expect(perMonth.big).toMatchObject({ value: '$150', caption: 'a month' });
  });

  it('nothing known', () => {
    const model = thumbOf(dataWith(NOTHING_KNOWN));
    expect(model.big).toEqual({ kind: 'unknown', phrase: 'not known yet', caption: 'pay' });
    expect(model.lastLine).toBe('Fixture Wren County, ZZ');
  });

  it('compact only when too wide', () => {
    const wide = thumbOf(
      dataWith({ payAnnualCents: 125000000, fieldMeta: { payAnnualCents: PROOF.low } }),
    );
    expect(wide.big).toMatchObject({ kind: 'figure', value: '$1.3M', aboutWord: 'about' });
    const whole = thumbOf(
      dataWith({ payAnnualCents: 13100000, fieldMeta: { payAnnualCents: PROOF.high } }),
    );
    expect(whole.big).toMatchObject({ kind: 'figure', value: '$131,000', aboutWord: null });
    expect(thumbFitProblems(wide)).toEqual([]);
    expect(thumbFitProblems(whole)).toEqual([]);
  });

  it('a far deadline carries its year', () => {
    // 400 days after the fixtures' day.
    const far = thumbOf(dataWith({ filingDeadline: deadlineOn('2027-12-20') }));
    expect(far.lastLine).toBe('400 days · Dec 20, 2027');
    // One day short of the year form, the weekday stays.
    const near = thumbOf(dataWith({ filingDeadline: deadlineOn('2027-10-10') }));
    expect(near.lastLine).toBe('329 days · Sun, Oct 10');
    const first = thumbOf(dataWith({ filingDeadline: deadlineOn('2027-10-11') }));
    expect(first.lastLine).toBe('330 days · Oct 11, 2027');
  });

  it('the date alone when the line is too wide', () => {
    const wide: TFunction = (key, vars) =>
      key === 'cards:thumb.daysDate' ? 'x'.repeat(30) : t(key, vars);
    expect(measureText('x'.repeat(30), THUMB_LINE_STYLE)).toBeGreaterThan(THUMB_LINE_WIDTH);
    const model = thumbOf(THUMBNAIL_FIXTURES.known, wide);
    expect(model.lastLine).toBe('Fri, Nov 27');
    // Falling back to the date is the rule working, not a problem.
    expect(thumbFitProblems(model)).toEqual([]);
  });

  it('a past or closed deadline gives the place', () => {
    const past = thumbOf(dataWith({ filingDeadline: deadlineOn('2026-11-14') }));
    expect(past.lastLine).toBe('Fixture Wren County, ZZ');
    const closed = thumbOf(dataWith({ filingDeadline: null, filingStatus: 'closed' }));
    expect(closed.lastLine).toBe('Fixture Wren County, ZZ');
    // Closed is closed, whatever the date says: the last day is closed after its closing hour.
    const closedToday = thumbOf(dataWith({ filingStatus: 'closed' }));
    expect(closedToday.lastLine).toBe('Fixture Wren County, ZZ');
    const noElection = thumbOf(dataWith({ filingDeadline: null, filingStatus: 'no_election' }));
    expect(noElection.lastLine).toBe('Fixture Wren County, ZZ');
    // With pay and votes unknown too, a closed deadline is never the figure.
    expect(thumbOf(dataWith({ ...NO_PAY_NO_VOTES, filingStatus: 'closed' })).big.kind).toBe(
      'unknown',
    );
  });

  it('the place of a state stands alone, and a long place is cut', () => {
    const state = thumbOf(
      dataWith({
        filingDeadline: null,
        filingStatus: 'dates_not_known',
        jurisdiction: { ...FIXTURE_OFFICE.jurisdiction, name: 'Fixture State', kind: 'state' },
      }),
    );
    expect(state.lastLine).toBe('Fixture State');
    const long = thumbOf(
      dataWith({
        filingDeadline: null,
        filingStatus: 'dates_not_known',
        jurisdiction: {
          ...FIXTURE_OFFICE.jurisdiction,
          name: 'Fixture Upper Tamarack Valley Conservation District',
        },
      }),
    );
    expect(long.lastLine.endsWith('…')).toBe(true);
    expect(measureText(long.lastLine, THUMB_LINE_STYLE)).toBeLessThanOrEqual(THUMB_LINE_WIDTH);
    // A place cut on the last line is data, and no problem.
    expect(thumbFitProblems(long)).toEqual([]);
  });

  it('title like the run-against card', () => {
    const data = dataWith({ title: 'Fixture Treasurer of Kaʻū' });
    const card = buildRunAgainstModel(data, t, ctx, NO_PHOTO_OPTIONS);
    expect(thumbOf(data).title).toBe(card.top.title);
    expect(thumbOf(data).title).toBe('County Treasurer');
    // An office type this build does not know has no short name: the level label stands in.
    const unknownType = dataWith({
      title: 'Fixture Treasurer of Kaʻū',
      officeTypeId: 'not-a-type',
    });
    expect(thumbOf(unknownType).title).toBe(
      buildRunAgainstModel(unknownType, t, ctx, NO_PHOTO_OPTIONS).top.title,
    );
    expect(thumbOf(unknownType).title).toBe('County office');
  });

  it('same choice as the run-against card', () => {
    const cases: readonly RunAgainstData[] = [
      ...Object.values(THUMBNAIL_FIXTURES),
      RUN_AGAINST_FIXTURES.allUnknown,
      RUN_AGAINST_FIXTURES.lowConfidence,
    ];
    let figures = 0;
    for (const data of cases) {
      const thumb = thumbOf(data).big;
      const card = buildRunAgainstModel(data, t, ctx, NO_PHOTO_OPTIONS).big;
      expect(thumb.kind, data.office.id).toBe(card.kind);
      if (thumb.kind !== 'figure' || card.kind !== 'figure') {
        continue;
      }
      expect(thumb.aboutWord, data.office.id).toBe(card.aboutWord);
      // The figure in full, as each fixture's first known number is written.
      const pay = officePay(data.office);
      const full =
        pay === null
          ? countText(data.office.votesToWin ?? Number.NaN, ctx)
          : moneyText(pay.cents, ctx);
      expect(thumb.value, data.office.id).toBe(full);
      expect(card.value, data.office.id).toBe(full);
      figures += 1;
    }
    expect(figures).toBe(4);
    expect(thumbOf(RUN_AGAINST_FIXTURES.lowConfidence).big).toMatchObject({ aboutWord: 'about' });
    // The fixtures of the card are built at the same instant as the thumbnail's.
    expect(FIXTURE_CTX.now.getTime()).toBe(THUMBNAIL_NOW.getTime());
  });

  it('pure', () => {
    for (const data of Object.values(THUMBNAIL_FIXTURES)) {
      expect(thumbOf(data)).toEqual(thumbOf(data));
    }
    // The day comes from ctx.now alone: a later instant gives a smaller count.
    const later: CardContext = { locale: 'en', now: new Date('2026-11-20T17:00:00.000Z') };
    expect(buildOfficeThumb(THUMBNAIL_FIXTURES.known, t, later).lastLine).toBe(
      '7 days · Fri, Nov 27',
    );
  });

  it('no line leaves its slot', () => {
    for (const [name, data] of Object.entries(THUMBNAIL_FIXTURES)) {
      expect(thumbFitProblems(thumbOf(data)), name).toEqual([]);
    }
    expect(thumbFitProblems(thumbOf(dataWith(NOTHING_KNOWN)))).toEqual([]);
  });

  it('a line that leaves its slot is named', () => {
    const base = thumbOf(THUMBNAIL_FIXTURES.known);
    expect(
      thumbFitProblems({
        ...base,
        big: { kind: 'figure', value: '$1,250,000', aboutWord: null, caption: 'a year' },
      }),
    ).toEqual(['big number "$1,250,000" does not fit the measure']);
    expect(
      thumbFitProblems({
        ...base,
        big: { kind: 'figure', value: '12', aboutWord: 'roughly', caption: 'days to file today' },
      }),
    ).toEqual([
      'estimate word "roughly" is over 6 characters',
      'caption "days to file today" is over 14 characters',
    ]);
    expect(
      thumbFitProblems({
        ...base,
        big: { kind: 'figure', value: '12', aboutWord: null, caption: 'WWWWWWWWWWWWWW' },
      }),
    ).toEqual(['caption "WWWWWWWWWWWWWW" does not fit the measure']);
    expect(
      thumbFitProblems({
        ...base,
        big: { kind: 'unknown', phrase: 'not known yet at all, anywhere', caption: 'pay' },
      }),
    ).toEqual(['unknown phrase "not known yet at all, anywhere" does not fit the measure']);
    expect(thumbFitProblems({ ...base, lastLine: '12 days · Friday, November 27' })).toEqual([
      'thumbnail line "12 days · Friday, November 27" does not fit its pill',
    ]);
  });

  it('thumbnail captions fit', () => {
    const cards = createI18n().getResourceBundle('en', 'cards') as {
      thumb: Record<string, string>;
      run: Record<string, string>;
    };
    const captions = Object.entries(cards.thumb).filter(([key]) => key.startsWith('caption'));
    expect(captions.map(([key]) => key)).toEqual([
      'captionYear',
      'captionMonth',
      'captionMeeting',
      'captionUnpaid',
      'captionVotes',
      'captionDays_one',
      'captionDays_other',
    ]);
    for (const [key, value] of [...captions, ['captionPayOnly', cards.run.captionPayOnly ?? '']]) {
      expect(Array.from(value ?? '').length, key).toBeGreaterThan(0);
      expect(Array.from(value ?? '').length, key).toBeLessThanOrEqual(14);
    }
  });

  it('thumbnail strings are drawable', () => {
    const cards = createI18n().getResourceBundle('en', 'cards') as {
      thumb: Record<string, string>;
    };
    // Every string of a thumbnail is set in SemiBold, around the values a builder puts in it.
    for (const [key, value] of Object.entries(cards.thumb)) {
      const bare = value.replace(/\{\{[^}]*\}\}/g, '');
      expect(canDraw(bare, 'medium'), key).toBe(true);
    }
    expect(Object.keys(cards.thumb)).toHaveLength(9);
  });
});
