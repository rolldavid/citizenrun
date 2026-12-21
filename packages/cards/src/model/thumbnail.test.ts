import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeSummary, TFunction } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  NO_PHOTO_OPTIONS,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import { DEADLINE_FIXTURES } from '../__fixtures__/deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { POSTER_FIXTURES } from '../__fixtures__/poster.fixtures.ts';
import {
  KIND_THUMBNAIL_FIXTURES,
  THUMBNAIL_FIXTURES,
  THUMBNAIL_NOW,
} from '../__fixtures__/thumbnail.fixtures.ts';
import type { CardContext } from '../feed.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { deadlineOn, t } from '../regions/testing/support.ts';
import { canDraw } from '../text/fold.ts';
import type { DeadlineData } from './card-data.ts';
import { buildDeadlineModel } from './deadline.ts';
import { countText, moneyText } from './figures.ts';
import {
  buildSpotlightTitleModel,
  altTextSentences as spotlightAltSentences,
} from './issue-spotlight.ts';
import { buildStoryModel } from './nationwide-story.ts';
import { buildNewFilingModel } from './new-filing.ts';
import { officePay } from './office-facts.ts';
import { altTextSentences as paidAltSentences } from './paid-offices.ts';
import { buildResultsModel } from './results.ts';
import { buildRunAgainstModel } from './run-against.ts';
import type { RunAgainstData } from './run-against.ts';
import { buildSleeperModel } from './sleeper-win.ts';
import {
  buildOfficeThumb,
  THUMB_LINE_STYLE,
  THUMB_LINE_WIDTH,
  thumbFitProblems,
} from './thumbnail.ts';
import type { OfficeThumbModel } from './thumbnail.ts';
import {
  buildDeadlineThumb,
  buildPosterThumb,
  buildStatementThumb,
  buildStoryThumb,
  buildTitleThumb,
} from './thumbnail-kinds.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx: CardContext = { locale: 'en', now: THUMBNAIL_NOW };

function thumbOf(data: RunAgainstData, translate: TFunction = t): OfficeThumbModel {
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

  it('a daily rate keeps its unit', () => {
    const daily = thumbOf(
      dataWith({
        payKind: 'stipend',
        payAnnualCents: null,
        payAmountCents: 12000,
        payPeriod: 'day',
        fieldMeta: { payAmountCents: PROOF.high },
      }),
    );
    expect(daily.big).toMatchObject({ value: '$120', caption: 'per day served' });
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
      'captionDay',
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
    expect(Object.keys(cards.thumb)).toHaveLength(11);
  });
});

describe('buildPosterThumb', () => {
  it('a sleeper win takes its poster’s statement, office, drawing and outline', () => {
    const input = POSTER_FIXTURES.sleeperUncontested;
    const thumb = buildPosterThumb(input, t, ctx);
    expect(thumb).toEqual({
      kind: 'poster',
      issueId: 'data-centers-ai',
      statement: 'Nobody ran last time.',
      office: 'County Treasurer',
      illustrationId: 'county-treasurer',
      outline: input.data.office.outline,
    });
    expect(thumb.outline).not.toBeNull();
    // Nothing is computed again: each part is the poster's own.
    if (input.kind !== 'sleeper_win') {
      throw new Error('The fixture is a sleeper win.');
    }
    const poster = buildSleeperModel(input.data, t, ctx);
    expect(thumb).toEqual({
      kind: 'poster',
      issueId: poster.kicker.issueId,
      statement: poster.statement,
      office: poster.office,
      illustrationId: poster.illustrationId,
      outline: poster.outline,
    });
    expect(buildPosterThumb(KIND_THUMBNAIL_FIXTURES.poster, t, ctx)).toEqual(thumb);
  });

  it('a result takes the results poster’s statement', () => {
    const input = POSTER_FIXTURES.results;
    const thumb = buildPosterThumb(input, t, ctx);
    expect(thumb.statement).toBe('Won by 312 votes.');
    expect(thumb.office).toBe('County Treasurer');
    if (input.kind !== 'results') {
      throw new Error('The fixture is a result.');
    }
    const poster = buildResultsModel(input.data, t, ctx);
    expect(thumb.statement).toBe(poster.statement);
    expect(thumb.issueId).toBe(poster.kicker.issueId);
    expect(buildPosterThumb(POSTER_FIXTURES.sleeperClose, t, ctx).statement).toBe(
      'Won by 61 votes.',
    );
  });

  it('with no outline the drawing stands in', () => {
    const thumb = buildPosterThumb(POSTER_FIXTURES.noOutline, t, ctx);
    expect(thumb.outline).toBeNull();
    expect(thumb.illustrationId).toBe('county-treasurer');
    // An outline that is no path data a canvas may draw is no outline.
    const { data } = POSTER_FIXTURES.sleeperUncontested;
    const bad = buildPosterThumb(
      {
        kind: 'results',
        data: {
          office: { ...data.office, outline: { svg: 'M0 0 C1 1 2 2 3 3 Z', bbox: [0, 0, 3, 3] } },
          result: data.result,
        },
      },
      t,
      ctx,
    );
    expect(bad.outline).toBeNull();
  });

  it('an office with no lead issue has no tile', () => {
    const { data } = POSTER_FIXTURES.results;
    const thumb = buildPosterThumb(
      {
        kind: 'results',
        data: { ...data, office: { ...data.office, headlineIssueId: null, issues: [] } },
      },
      t,
      ctx,
    );
    expect(thumb.issueId).toBeNull();
  });

  it('a title the face cannot draw gives the office type’s name', () => {
    const { data } = POSTER_FIXTURES.results;
    const thumb = buildPosterThumb(
      {
        kind: 'results',
        data: { ...data, office: { ...data.office, title: 'Fixture Treasurer of Kaʻū' } },
      },
      t,
      ctx,
    );
    expect(thumb.office).toBe('County Treasurer');
  });
});

/** A deadline card whose election's filing closes on `date`; null for no deadline. */
function deadlineData(date: string | null): DeadlineData {
  const base = DEADLINE_FIXTURES.twelveDays;
  return {
    ...base,
    election: { ...base.election, filingDeadline: date === null ? null : deadlineOn(date) },
  };
}

describe('buildDeadlineThumb', () => {
  it('the count, what it counts, the closing date and the office', () => {
    const thumb = buildDeadlineThumb(DEADLINE_FIXTURES.twelveDays, t, ctx);
    expect(thumb).toEqual({
      kind: 'deadline',
      days: 12,
      caption: 'days left to file',
      closes: 'Closes Fri, Nov 27',
      office: 'County Treasurer',
    });
    const card = buildDeadlineModel(DEADLINE_FIXTURES.twelveDays, t, ctx);
    expect(thumb).toMatchObject({ days: card?.days, caption: card?.caption, office: card?.office });
    expect(buildDeadlineThumb(KIND_THUMBNAIL_FIXTURES.deadline, t, ctx)).toEqual(thumb);
  });

  it('null for a deadline yesterday, and for none', () => {
    expect(buildDeadlineThumb(deadlineData('2026-11-14'), t, ctx)).toBeNull();
    expect(buildDeadlineThumb(deadlineData(null), t, ctx)).toBeNull();
    // Exactly where the Deadline canvas is not drawn.
    expect(buildDeadlineModel(deadlineData('2026-11-14'), t, ctx)).toBeNull();
    expect(buildDeadlineModel(deadlineData(null), t, ctx)).toBeNull();
  });

  it('a day count never goes without its date', () => {
    const tomorrow = buildDeadlineThumb(deadlineData('2026-11-16'), t, ctx);
    expect(tomorrow).toMatchObject({
      days: 1,
      caption: 'day left to file',
      closes: 'Closes Mon, Nov 16',
    });
    const today = buildDeadlineThumb(deadlineData('2026-11-15'), t, ctx);
    expect(today).toMatchObject({ days: 0, closes: 'Closes Sun, Nov 15' });
    for (const data of Object.values(DEADLINE_FIXTURES)) {
      const thumb = buildDeadlineThumb(data, t, ctx);
      expect(thumb?.closes).toMatch(/^Closes \w{3}, \w{3} \d{1,2}$/);
    }
    // A closing hour is the card's to print; the thumbnail keeps to the date.
    expect(buildDeadlineThumb(DEADLINE_FIXTURES.closingTime, t, ctx)?.closes).toBe(
      'Closes Fri, Nov 27',
    );
  });

  it('the day count is the jurisdiction’s, from ctx.now alone', () => {
    const later: CardContext = { locale: 'en', now: new Date('2026-11-20T17:00:00.000Z') };
    expect(buildDeadlineThumb(DEADLINE_FIXTURES.twelveDays, t, later)?.days).toBe(7);
    // At 06:00 UTC on the 16th it is still the 15th in the fixtures' zone.
    const late: CardContext = { locale: 'en', now: new Date('2026-11-16T06:00:00.000Z') };
    expect(buildDeadlineThumb(DEADLINE_FIXTURES.twelveDays, t, late)?.days).toBe(12);
  });
});

describe('buildTitleThumb', () => {
  it('a spotlight: the first alt sentence over the issue’s own tile', () => {
    const data = HEADLINE_FIXTURES.spotlightTitle;
    const thumb = buildTitleThumb({ kind: 'issue_spotlight', data }, t, ctx);
    expect(thumb).toEqual({
      kind: 'titlePage',
      sentence: '5 offices that can move Data centers.',
      iconIssueId: 'data-centers-ai',
      fill: 'issue',
    });
    expect(thumb?.sentence).toBe(spotlightAltSentences(data, t, ctx)[0]);
    expect(buildTitleThumb(KIND_THUMBNAIL_FIXTURES.titlePage, t, ctx)).toEqual(thumb);
    // One office is counted in the singular.
    const [first] = data.offices;
    if (first === undefined) {
      throw new Error('The fixture has offices.');
    }
    expect(
      buildTitleThumb({ kind: 'issue_spotlight', data: { ...data, offices: [first] } }, t, ctx)
        ?.sentence,
    ).toBe('1 office that can move Data centers.');
  });

  it('paid offices: the threshold’s sentence over the banknote on the brand’s tile', () => {
    const data = HEADLINE_FIXTURES.paidTitle;
    const thumb = buildTitleThumb({ kind: 'paid_offices', data }, t, ctx);
    expect(thumb).toEqual({
      kind: 'titlePage',
      sentence: 'Offices that pay $40,000 or more a year.',
      iconIssueId: 'money-in-politics',
      fill: 'text',
    });
    expect(thumb?.sentence).toBe(paidAltSentences(data, t, ctx)[0]);
  });

  it('null for an issue this build does not know', () => {
    const data = { ...HEADLINE_FIXTURES.spotlightTitle, issueId: 'not-an-issue' };
    expect(buildTitleThumb({ kind: 'issue_spotlight', data }, t, ctx)).toBeNull();
    expect(buildSpotlightTitleModel(data, t, ctx)).toBeNull();
  });

  it('the sentences are drawable in the title face', () => {
    const cards = createI18n().getResourceBundle('en', 'cards') as {
      alt: Record<string, string>;
    };
    for (const key of ['spotlight_one', 'spotlight_other', 'paid']) {
      const bare = (cards.alt[key] ?? '').replace(/\{\{[^}]*\}\}/g, '');
      expect(bare, key).not.toBe('');
      expect(canDraw(bare, 'title'), key).toBe(true);
    }
  });
});

describe('buildStatementThumb and buildStoryThumb', () => {
  it('a filing: that someone filed for the office, with its lead issue and drawing', () => {
    const { office, candidacy } = HEADLINE_FIXTURES.newFiling;
    const thumb = buildStatementThumb({ office, candidacy }, t, ctx);
    expect(thumb).toEqual({
      kind: 'statement',
      issueId: 'property-taxes',
      statement: 'Someone filed for County Treasurer.',
      illustrationId: 'county-treasurer',
    });
    // The same statement, issue and drawing as the filing's card.
    const card = buildNewFilingModel(HEADLINE_FIXTURES.newFiling, t, ctx);
    if (card === null || card.top.kind !== 'statement' || card.middle.kind !== 'person') {
      throw new Error('The fixture is a filing.');
    }
    expect(thumb.statement).toBe(card.top.text);
    expect(thumb.issueId).toBe(card.kicker.issueId);
    expect(thumb.illustrationId).toBe(card.middle.illustrationId);
    expect(buildStatementThumb(KIND_THUMBNAIL_FIXTURES.statement, t, ctx)).toEqual(thumb);
  });

  it('a filing for an office with no issue or an undrawable title', () => {
    const { office, candidacy } = HEADLINE_FIXTURES.newFiling;
    const bare = buildStatementThumb(
      {
        office: {
          ...office,
          headlineIssueId: null,
          issues: [],
          title: 'Fixture Treasurer of Kaʻū',
          officeTypeId: 'not-a-type',
        },
        candidacy,
      },
      t,
      ctx,
    );
    expect(bare).toEqual({
      kind: 'statement',
      issueId: null,
      statement: 'Someone filed for County office.',
      illustrationId: 'city-council',
    });
  });

  it('a story: its statement, the lead issue of its first office, the office type’s drawing', () => {
    const data = HEADLINE_FIXTURES.storyWithFacts;
    const thumb = buildStoryThumb(data, t, ctx);
    expect(thumb).toEqual({
      kind: 'statement',
      issueId: 'utility-bills',
      statement: 'Utility regulators are on the ballot in 11 states this year.',
      illustrationId: 'utility-commission',
    });
    const card = buildStoryModel(data, t, ctx);
    if (card === null || card.top.kind !== 'statement') {
      throw new Error('The fixture is a story.');
    }
    expect(thumb?.statement).toBe(card.top.text);
    expect(buildStoryThumb(KIND_THUMBNAIL_FIXTURES.storyStatement, t, ctx)).toEqual(thumb);
    // With no office to lead it, the story has no tile.
    expect(buildStoryThumb({ ...data, offices: [] }, t, ctx)?.issueId).toBeNull();
  });

  it('null for an office type with no story', () => {
    const data = HEADLINE_FIXTURES.storyWithFacts;
    const unknown = { ...data, officeType: { ...data.officeType, id: 'not-a-type' } };
    expect(buildStoryThumb(unknown, t, ctx)).toBeNull();
    expect(buildStoryModel(unknown, t, ctx)).toBeNull();
  });
});
