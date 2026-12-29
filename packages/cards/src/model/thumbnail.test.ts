import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeSort, OfficeSummary, TFunction } from '@citizenrun/shared';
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
  CANDIDATE_THUMBNAIL_FIXTURES,
  KIND_THUMBNAIL_FIXTURES,
  THUMBNAIL_FIXTURES,
  THUMBNAIL_NOW,
} from '../__fixtures__/thumbnail.fixtures.ts';
import { locatePlace } from '../art/locate-place.ts';
import { CANVAS } from '../canvas.ts';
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
  DATE_WIDTH,
  figureSize,
  figureWordsWidth,
  thumbFitProblems,
  TILE_MEASURE,
  TILE_WORDS,
} from './thumbnail.ts';
import type { OfficeThumbModel } from './thumbnail.ts';
import { buildCandidateThumb } from './thumbnail-candidate.ts';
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
/** Nothing a thumbnail could count. */
const NOTHING_KNOWN: Partial<OfficeSummary> = {
  ...NO_PAY,
  votesToWin: null,
  votesEstimated: null,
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
      picture: { kind: 'drawing', illustrationId: 'county-treasurer' },
      tint: 'tintViolet',
      date: { text: '12 days · Nov 27', soon: false },
      title: 'County Treasurer',
      level: 'county',
      place: 'Fixture Wren County, ZZ',
      open: null,
      figure: { before: null, value: '$52,900', after: 'a year' },
      fact: null,
    });
  });

  it('says the day of the next vote in place of the filing day where it is asked to', () => {
    const vote = { electionDate: '2027-04-06', kind: 'general', expected: false } as const;
    const pillOf = (nextVote: OfficeSummary['nextVote']): OfficeThumbModel['date'] => {
      const model = buildOfficeThumb(dataWith({ nextVote }), t, ctx, 'opportunity', 'vote');
      expect(thumbFitProblems(model)).toEqual([]);
      return model.date;
    };
    expect(pillOf(vote)).toEqual({ text: 'Votes Apr 6', soon: false });
    expect(pillOf({ ...vote, expected: true })?.text).toBe('Vote expected Apr 6');
    // A primary and a runoff are named: neither is taken for the vote that fills the seat.
    expect(pillOf({ ...vote, kind: 'primary' })?.text).toBe('Primary Apr 6');
    expect(pillOf({ ...vote, kind: 'primary_runoff' })?.text).toBe('Primary runoff Apr 6');
    expect(pillOf({ ...vote, kind: 'general_runoff' })?.text).toBe('Runoff Apr 6');
    expect(pillOf({ ...vote, kind: 'special' })?.text).toBe('Votes Apr 6');
    // Where the whole words are wider than the pill, what must not be missed stays.
    expect(pillOf({ ...vote, electionDate: '2027-05-25', kind: 'primary_runoff' })?.text).toBe(
      'Runoff May 25',
    );
    expect(pillOf({ ...vote, electionDate: '2027-05-25', expected: true })?.text).toBe(
      'Expected May 25',
    );
    // Every day of two years, in every kind: pillOf measures each.
    const from = Date.parse('2026-11-16');
    for (let more = 0; more < 730; more += 1) {
      const electionDate = new Date(from + more * 86_400_000).toISOString().slice(0, 10);
      for (const kind of ['primary', 'primary_runoff', 'general_runoff', 'general'] as const) {
        pillOf({ ...vote, electionDate, kind });
      }
      expect(pillOf({ ...vote, electionDate, expected: true })?.text).toMatch(/xpected /);
    }
    // A vote a year off names its year.
    expect(pillOf({ ...vote, electionDate: '2027-11-02' })?.text).toBe('Votes Nov 2, 2027');
    expect(pillOf(null)).toBeNull();
    expect(thumbOf(dataWith({ nextVote: vote })).date?.text).not.toContain('Votes');
  });

  it('an open seat is said only where a source states it, never where it is only likely', () => {
    const openOf = (openSeat: OfficeSummary['openSeat']): string | null =>
      thumbOf(dataWith({ openSeat })).open;
    expect(openOf('vacant')).toBe('Open seat');
    expect(openOf('term_limited')).toBeNull();
    expect(openOf('not_running')).toBeNull();
    expect(openOf(null)).toBeNull();
    expect(thumbFitProblems(thumbOf(dataWith({ openSeat: 'vacant' })))).toEqual([]);
  });

  describe('the value of the order the grid is in', () => {
    const footOf = (
      sort: OfficeSort,
      overrides: Partial<OfficeSummary>,
    ): Pick<OfficeThumbModel, 'figure' | 'fact'> => {
      const model = buildOfficeThumb(dataWith(overrides), t, ctx, sort);
      expect(thumbFitProblems(model), sort).toEqual([]);
      return { figure: model.figure, fact: model.fact };
    };
    const figure = (before: string | null, value: string, after: string | null) => ({
      figure: { before, value, after },
      fact: null,
    });
    // What the order goes by is not known: the strongest figure that is stands in its place.
    const payAYear = figure(null, '$52,900', 'a year');

    it('pay over a term, with "about" where a proof is weak', () => {
      const term = { payAnnualCents: 5290000, termPayCents: 21160000 };
      expect(footOf('pay_term', term)).toEqual(figure(null, '$211,600', 'a term'));
      for (const fieldMeta of [{ payAnnualCents: PROOF.low }, { termYears: PROOF.low }]) {
        expect(footOf('pay_term', { ...term, fieldMeta })).toEqual(
          figure('about', '$211,600', 'a term'),
        );
      }
      expect(footOf('pay_term', { termPayCents: null })).toEqual(payAYear);
      expect(footOf('pay_term', { termPayCents: 0 })).toEqual(figure(null, 'Unpaid', null));
    });

    it('pay per hour is always "about", in whole dollars', () => {
      // The hours are an estimate, so the best proof of the pay makes it no more exact.
      const fieldMeta = { payAnnualCents: PROOF.high, hoursPerWeek: PROOF.high };
      const hourly = (cents: number | null) =>
        footOf('pay_hourly', { effectiveHourlyCents: cents, fieldMeta });
      expect(hourly(2543)).toEqual(figure('about', '$25', 'an hour'));
      expect(hourly(2550)).toEqual(figure('about', '$26', 'an hour'));
      expect(hourly(40)).toEqual(figure('about', '$0.40', 'an hour'));
      expect(hourly(null)).toEqual(payAYear);
    });

    it('an unpaid office is unpaid in every order by pay, its term and hours known or not', () => {
      const unpaid = {
        payKind: 'none',
        payAnnualCents: 0,
        payAmountCents: null,
        payPeriod: null,
      } as const;
      for (const [term, hour] of [
        [null, null],
        [0, 0],
      ] as const) {
        const office = { ...unpaid, termPayCents: term, effectiveHourlyCents: hour };
        for (const sort of ['pay', 'pay_term', 'pay_hourly'] as const) {
          expect(footOf(sort, office)).toEqual(figure(null, 'Unpaid', null));
        }
      }
    });

    it('an answer from before the fields were sent shows the pay a year', () => {
      const older = dataWith({});
      const office: Partial<OfficeSummary> = { ...older.office };
      delete office.termPayCents;
      delete office.effectiveHourlyCents;
      const data = { ...older, office: office as OfficeSummary };
      for (const sort of ['pay_term', 'pay_hourly'] as const) {
        expect(buildOfficeThumb(data, t, ctx, sort)).toMatchObject(payAYear);
      }
    });

    it('pay a year keeps the office’s own figure, else the most the law allows', () => {
      expect(footOf('pay', {})).toEqual(figure(null, '$52,900', 'a year'));
      const none = { ...NO_PAY, fieldMeta: {} };
      expect(footOf('pay', { ...none, paySort: { cents: 240000, basis: 'up_to' } })).toEqual(
        figure('up to', '$2,400', 'a year'),
      );
      // The votes to win say what they are, so they pass for no pay.
      expect(footOf('pay', { ...none, paySort: { cents: null, basis: null } })).toEqual(
        footOf('opportunity', none),
      );
      expect(footOf('pay', none).figure?.after).toBe('votes to win');
    });

    it('a score is named and out of 100', () => {
      const scores = { impactMode: 'personal', overall: 62, impact: 40, ease: 71 } as const;
      expect(footOf('overall', scores)).toEqual(figure('Overall', '62', 'of 100'));
      expect(footOf('impact', scores)).toEqual(figure('Impact', '40', 'of 100'));
      expect(footOf('ease', scores)).toEqual(figure('Ease', '71', 'of 100'));
      expect(footOf('overall', { ...scores, overall: null })).toEqual(payAYear);
      // Zero is a score.
      expect(footOf('impact', { ...scores, impact: 0 })).toEqual(figure('Impact', '0', 'of 100'));
      // With no issue on file it is none: nothing says what the office decides.
      for (const sort of ['overall', 'impact'] as const) {
        expect(footOf(sort, { ...scores, overall: 0, impact: 0, issues: [] })).toEqual(payAYear);
      }
      expect(footOf('ease', { ...scores, issues: [] })).toEqual(figure('Ease', '71', 'of 100'));
    });

    it('with no figure known says the next vote, unless the pill says it, and else nothing', () => {
      const bare = { ...NO_PAY, votesToWin: null, fieldMeta: {} };
      const nextVote = { electionDate: '2027-04-06', kind: 'general', expected: false } as const;
      expect(footOf('pay', { ...bare, nextVote })).toEqual({ figure: null, fact: 'Votes Apr 6' });
      expect(footOf('pay', { ...bare, nextVote: null })).toEqual({ figure: null, fact: null });
      const model = buildOfficeThumb(dataWith({ ...bare, nextVote }), t, ctx, 'pay', 'vote');
      expect(model).toMatchObject({ date: { text: 'Votes Apr 6' }, figure: null, fact: null });
      // Beside a figure no other fact is said.
      expect(footOf('pay', { nextVote })).toEqual(payAYear);
    });

    it('a score by one issue is not what the list goes by, so it is not shown as it', () => {
      const scores = { impactMode: 'single_issue', overall: 62, impact: 40 } as const;
      for (const sort of ['overall', 'impact'] as const) {
        expect(footOf(sort, scores)).toEqual(footOf('opportunity', scores));
      }
    });
  });

  it('noDeadline', () => {
    expect(thumbOf(THUMBNAIL_FIXTURES.noDeadline)).toMatchObject({
      issueId: 'wages-workers',
      picture: { kind: 'drawing', illustrationId: 'city-council' },
      date: null,
      title: 'City Council, Ward 3',
      place: 'Fixture Alder, ZZ',
      figure: { before: null, value: '$18,400', after: 'a year' },
    });
  });

  it('the estimated votes to win take the figure when the pay is not known', () => {
    const model = thumbOf(THUMBNAIL_FIXTURES.estimate);
    expect(model.figure).toEqual({ before: 'about', value: '2,100', after: 'votes to win' });
    expect(model.date).toEqual({ text: '5 days · Nov 20', soon: true });
    // Votes known exactly have no estimate word.
    expect(
      thumbOf(dataWith({ ...NO_PAY, votesToWin: 2100, votesEstimated: false })).figure,
    ).toEqual({ before: null, value: '2,100', after: 'votes to win' });
  });

  it('the lead issue', () => {
    expect(thumbOf(THUMBNAIL_FIXTURES.known).issueId).toBe('property-taxes');
    expect(
      thumbOf(dataWith({ headlineIssueId: null, issues: [{ issueId: 'schools', relevance: 2 }] }))
        .issueId,
    ).toBe('schools');
    expect(thumbOf(dataWith({ headlineIssueId: null, issues: [] })).issueId).toBeNull();
  });

  it('its own drawing, else its place in its state, else the drawing its type is lent', () => {
    const { outline, state } = THUMBNAIL_FIXTURES.farDeadline.office;
    expect(outline).not.toBeNull();
    // A type with a drawing of its own keeps it, outline or not.
    expect(thumbOf(dataWith({ outline, state })).picture).toEqual({
      kind: 'drawing',
      illustrationId: 'county-treasurer',
    });
    expect(thumbOf(THUMBNAIL_FIXTURES.farDeadline).picture).toEqual({
      kind: 'place',
      place: locatePlace(THUMBNAIL_FIXTURES.farDeadline.office),
      illustrationId: 'legislature',
    });
    // With no outline, with one the canvas would not draw, or out of its state, the drawing it is lent.
    const lent = { officeTypeId: 'state-house', level: 'state', state } as const;
    for (const each of [
      { outline: null },
      { outline: { svg: 'M0 0 <script>', bbox: outline?.bbox ?? [0, 0, 1, 1] } },
      { outline, state: 'OK' },
    ] as Partial<OfficeSummary>[]) {
      expect(thumbOf(dataWith({ ...lent, ...each })).picture.kind).toBe('drawing');
    }
    // A type this build does not know is drawn as every canvas draws it.
    expect(thumbOf(dataWith({ officeTypeId: 'not-a-type' })).picture.kind).toBe('drawing');
  });

  it('the date is the count with its day, coral in the last seven days', () => {
    const dateOn = (date: string): OfficeThumbModel['date'] =>
      thumbOf(dataWith({ filingDeadline: deadlineOn(date) })).date;
    // The last day is said and not counted, as today only where its hour is known.
    expect(dateOn('2026-11-15')).toEqual({ text: 'Closes Nov 15', soon: true });
    const timed = { ...deadlineOn('2026-11-15'), time: '17:00' };
    expect(thumbOf(dataWith({ filingDeadline: timed })).date).toEqual({
      text: 'Today · Nov 15',
      soon: true,
    });
    expect(dateOn('2026-11-16')).toEqual({ text: '1 day · Nov 16', soon: true });
    expect(dateOn('2026-11-22')).toEqual({ text: '7 days · Nov 22', soon: true });
    expect(dateOn('2026-11-23')).toEqual({ text: '8 days · Nov 23', soon: false });
    // From 330 days the day could be this year's or the next one's, so the year is said,
    // and the date with its year leaves the count no room.
    expect(dateOn('2027-10-10')?.text).toBe('329 days · Oct 10');
    expect(dateOn('2027-10-11')?.text).toBe('Oct 11, 2027');
    // Past a year a count says nothing: the month and its year, alone.
    expect(dateOn('2027-11-15')?.text).toBe('Nov 15, 2027');
    expect(dateOn('2027-11-16')).toEqual({ text: 'Nov 2027', soon: false });
    // That one is not known to be open: the day has its word.
    expect(thumbOf(THUMBNAIL_FIXTURES.farDeadline).date).toEqual({
      text: 'Closes Aug 2029',
      soon: false,
    });
  });

  it('no count while filing is not known to be open: the day it opens, or the day it closes', () => {
    const dateOf = (over: Partial<OfficeSummary>): OfficeThumbModel['date'] =>
      thumbOf(dataWith({ filingDeadline: deadlineOn('2026-11-19'), ...over })).date;
    expect(dateOf({ filingStatus: 'not_open_yet', filingOpens: '2026-11-17' })).toEqual({
      text: 'Opens Nov 17',
      soon: false,
    });
    expect(dateOf({ filingStatus: 'opens_not_known' })).toEqual({
      text: 'Closes Nov 19',
      soon: false,
    });
    expect(dateOf({ filingStatus: 'not_open_yet' })).toEqual({
      text: 'Closes Nov 19',
      soon: false,
    });
    // The law sets no opening.
    expect(dateOf({ filingStatus: 'open', filingOpens: null })).toEqual({
      text: '4 days · Nov 19',
      soon: true,
    });
    // The longest of them, with its year, fits the pill whole.
    const longest = dateOf({
      filingStatus: 'opens_not_known',
      filingDeadline: deadlineOn('2027-10-28'),
    });
    expect(longest?.text).toBe('Closes Oct 28, 2027');
    expect(measureText(longest?.text ?? '', TILE_WORDS)).toBeLessThanOrEqual(DATE_WIDTH);
  });

  it('the day count is the jurisdiction’s, not the clock’s', () => {
    // At 06:00 UTC on the 16th it is still the 15th in the fixtures' zone.
    const late: CardContext = { locale: 'en', now: new Date('2026-11-16T06:00:00.000Z') };
    expect(buildOfficeThumb(THUMBNAIL_FIXTURES.known, t, late).date?.text).toBe('12 days · Nov 27');
  });

  it('the date alone when the count does not fit with it', () => {
    const wide: TFunction = (key, vars) =>
      key === 'cards:thumb.daysDate' ? 'x'.repeat(30) : t(key, vars);
    expect(measureText('x'.repeat(30), TILE_WORDS)).toBeGreaterThan(DATE_WIDTH);
    const model = thumbOf(THUMBNAIL_FIXTURES.known, wide);
    expect(model.date?.text).toBe('Nov 27');
    // Falling back to the date is the rule working, not a problem.
    expect(thumbFitProblems(model)).toEqual([]);
  });

  it('a past, closed or unknown deadline has no date', () => {
    expect(thumbOf(dataWith({ filingDeadline: deadlineOn('2026-11-14') })).date).toBeNull();
    expect(thumbOf(dataWith({ filingDeadline: null, filingStatus: 'closed' })).date).toBeNull();
    // Closed is closed, whatever the date says: the last day is closed after its closing hour.
    expect(thumbOf(dataWith({ filingStatus: 'closed' })).date).toBeNull();
    expect(
      thumbOf(dataWith({ filingDeadline: null, filingStatus: 'no_election' })).date,
    ).toBeNull();
  });

  it('unpaid is said in a word', () => {
    expect(thumbOf(THUMBNAIL_FIXTURES.unpaid).figure).toEqual({
      before: null,
      value: 'Unpaid',
      after: null,
    });
  });

  it('a rate keeps its unit and is never multiplied into a year', () => {
    const paid = (payPeriod: 'day' | 'meeting' | 'month'): unknown =>
      thumbOf(
        dataWith({
          payKind: payPeriod === 'meeting' ? 'per_meeting' : 'stipend',
          payAnnualCents: null,
          payAmountCents: 15000,
          payPeriod,
          fieldMeta: { payAmountCents: PROOF.high },
        }),
      ).figure;
    expect(paid('day')).toEqual({ before: null, value: '$150', after: 'per day served' });
    expect(paid('meeting')).toEqual({ before: null, value: '$150', after: 'per meeting' });
    expect(paid('month')).toEqual({ before: null, value: '$150', after: 'a month' });
  });

  it('nothing known is left off, never said', () => {
    const model = thumbOf(THUMBNAIL_FIXTURES.nothingKnown);
    expect(model).toMatchObject({ issueId: null, date: null, figure: null });
    expect(model.place).toBe('Fixture Wren County, ZZ');
    expect(thumbOf(dataWith(NOTHING_KNOWN)).figure).toBeNull();
  });

  it('compact only when too wide for its line', () => {
    const wide = thumbOf(
      dataWith({ payAnnualCents: 123456789000, fieldMeta: { payAnnualCents: PROOF.low } }),
    );
    expect(wide.figure).toMatchObject({ before: 'about', value: '$1.2B' });
    const whole = thumbOf(
      dataWith({ payAnnualCents: 13100000, fieldMeta: { payAnnualCents: PROOF.high } }),
    );
    expect(whole.figure).toMatchObject({ before: null, value: '$131,000' });
    expect(thumbOf(THUMBNAIL_FIXTURES.largeFigure).figure?.value).toBe('1.2M');
    const tiny = thumbOf(dataWith({ ...NO_PAY, votesToWin: 1, votesEstimated: false }));
    expect(tiny.figure?.value).toBe('1');
    for (const model of [wide, whole, tiny]) {
      expect(thumbFitProblems(model)).toEqual([]);
    }
  });

  it('the figure stands on one line with its words', () => {
    for (const [name, data] of Object.entries(THUMBNAIL_FIXTURES)) {
      const { figure } = thumbOf(data);
      if (figure === null) {
        continue;
      }
      const size = figureSize(figure);
      expect(size, name).toBeLessThanOrEqual(CANVAS.type.gridTile.figure.max);
      expect(size, name).toBeGreaterThanOrEqual(CANVAS.type.gridTile.figure.min);
      const width = measureText(figure.value, { face: 'bold', size });
      expect(width + figureWordsWidth(figure), name).toBeLessThanOrEqual(TILE_MEASURE);
    }
  });

  it('the place of a state stands alone, and with nothing to draw the level stands in', () => {
    expect(thumbOf(THUMBNAIL_FIXTURES.farDeadline).place).toBe('Fixture State');
    const unnamed = thumbOf(
      dataWith({ jurisdiction: { ...FIXTURE_OFFICE.jurisdiction, name: '' } }),
    );
    expect(unnamed.place).toBe('County office');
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

  it('the same figure as the run-against card', () => {
    const cases: readonly RunAgainstData[] = [
      THUMBNAIL_FIXTURES.known,
      THUMBNAIL_FIXTURES.noDeadline,
      THUMBNAIL_FIXTURES.estimate,
      RUN_AGAINST_FIXTURES.lowConfidence,
    ];
    for (const data of cases) {
      const { figure } = thumbOf(data);
      const { big } = buildRunAgainstModel(data, t, ctx, NO_PHOTO_OPTIONS);
      if (figure === null || big?.kind !== 'figure') {
        throw new Error('Both canvases have a figure.');
      }
      expect(figure.before, data.office.id).toBe(big.aboutWord);
      expect(figure.value, data.office.id).toBe(big.value);
      const pay = officePay(data.office);
      expect(figure.value, data.office.id).toBe(
        pay === null
          ? countText(data.office.votesToWin ?? Number.NaN, ctx)
          : moneyText(pay.cents, ctx),
      );
    }
    // Where the card says that nothing is known, the thumbnail says nothing.
    expect(thumbOf(RUN_AGAINST_FIXTURES.allUnknown).figure).toBeNull();
    // The fixtures of the card are built at the same instant as the thumbnail's.
    expect(FIXTURE_CTX.now.getTime()).toBe(THUMBNAIL_NOW.getTime());
  });

  it('pure', () => {
    for (const data of Object.values(THUMBNAIL_FIXTURES)) {
      expect(thumbOf(data)).toEqual(thumbOf(data));
    }
    // The day comes from ctx.now alone: a later instant gives a smaller count.
    const later: CardContext = { locale: 'en', now: new Date('2026-11-20T17:00:00.000Z') };
    expect(buildOfficeThumb(THUMBNAIL_FIXTURES.known, t, later).date).toEqual({
      text: '7 days · Nov 27',
      soon: true,
    });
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
        date: { text: '12 days · Friday, November 27', soon: false },
        figure: { before: 'about', value: '$1,250,000,000', after: 'votes to win' },
      }),
    ).toEqual([
      'thumbnail date "12 days · Friday, November 27" does not fit its pill',
      'thumbnail figure "$1,250,000,000" does not fit with its words',
    ]);
  });

  it('every word after a figure leaves the figure its room', () => {
    const cards = createI18n().getResourceBundle('en', 'cards') as {
      thumb: Record<string, string>;
    };
    const captions = Object.entries(cards.thumb).filter(([key]) => key.startsWith('caption'));
    expect(captions.map(([key]) => key)).toEqual([
      'captionYear',
      'captionMonth',
      'captionMeeting',
      'captionDay',
      'captionVotes',
      'captionTerm',
      'captionHour',
      'captionScore',
      'captionYears_one',
      'captionYears_other',
    ]);
    for (const [key, after] of captions) {
      // The widest figure each unit is written with, after the estimate word.
      const value = {
        captionYear: '$999.9K',
        captionMonth: '$99,999',
        captionVotes: '99.9M',
        captionTerm: '$9,999,999',
        captionHour: '$9,999',
        captionScore: '100',
        captionYears_one: '1',
        captionYears_other: '99',
      }[key];
      const figure = { before: t('common:about'), value: value ?? '$999', after };
      const width = measureText(figure.value, { face: 'bold', size: figureSize(figure) });
      expect(width + figureWordsWidth(figure), key).toBeLessThanOrEqual(TILE_MEASURE);
    }
  });

  it('thumbnail strings are drawable', () => {
    const cards = createI18n().getResourceBundle('en', 'cards') as {
      thumb: Record<string, string>;
    };
    for (const [key, value] of Object.entries(cards.thumb)) {
      const bare = value.replace(/\{\{[^}]*\}\}/g, '');
      const face = key === 'unpaid' ? 'bold' : key === 'candidate' ? 'label' : 'medium';
      expect(canDraw(face === 'label' ? bare.toLocaleUpperCase('en-US') : bare, face), key).toBe(
        true,
      );
    }
    expect(Object.keys(cards.thumb)).toHaveLength(29);
  });
});

describe('buildCandidateThumb', () => {
  const candidateOf = (
    name: keyof typeof CANDIDATE_THUMBNAIL_FIXTURES,
  ): ReturnType<typeof buildCandidateThumb> =>
    buildCandidateThumb(CANDIDATE_THUMBNAIL_FIXTURES[name], t);

  it('a photo, the status, the name and the office with its place', () => {
    expect(candidateOf('candidatePhoto')).toEqual({
      kind: 'candidate',
      photoHref: 'https://media.fixture.test/photo.jpg',
      initials: 'FO',
      tag: 'Filed',
      name: 'Fixture Dana Okafor',
      line: 'City Council, Ward 3 · Fixture Alder',
      word: 'Candidate',
    });
  });

  it('initials without a photo, and no tag for a status that is no filing', () => {
    expect(candidateOf('candidateInitials')).toMatchObject({
      photoHref: null,
      initials: 'FM',
      tag: 'On ballot',
    });
    expect(candidateOf('candidateLongName')).toMatchObject({ initials: 'FJ', tag: null });
    const { office, candidacy } = CANDIDATE_THUMBNAIL_FIXTURES.candidateInitials;
    const named = (name: string): string =>
      buildCandidateThumb(
        { office, candidacy: { ...candidacy, person: { ...candidacy.person, name } } },
        t,
      ).initials;
    // One word gives one letter, and a letter the faces draw folded is folded here too.
    expect(named('Fixture')).toBe('F');
    expect(named('émile ōta')).toHaveLength(2);
  });

  it('the office alone when its place cannot be named', () => {
    const { office, candidacy } = CANDIDATE_THUMBNAIL_FIXTURES.candidateInitials;
    const unnamed = { ...office, jurisdiction: { ...office.jurisdiction, name: '' } };
    expect(buildCandidateThumb({ office: unnamed, candidacy }, t).line).toBe(
      'City Council, Ward 3',
    );
  });
});

describe('buildPosterThumb', () => {
  it('a sleeper win takes its poster’s statement, office and drawing', () => {
    const input = POSTER_FIXTURES.sleeperUncontested;
    const thumb = buildPosterThumb(input, t, ctx);
    expect(thumb).toEqual({
      kind: 'poster',
      issueId: 'data-centers-ai',
      statement: 'Nobody else ran.',
      office: 'County Treasurer',
      illustrationId: 'county-treasurer',
      place: null,
    });
    const seat = buildPosterThumb(POSTER_FIXTURES.inItsState, t, ctx);
    expect(seat.place).toMatchObject({ kind: 'area', state: 'KS' });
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
      place: poster.place,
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
    expect(thumb.place).toBeNull();
    expect(thumb.illustrationId).toBe('county-treasurer');
    // An outline that is no path data a canvas may draw is no outline.
    const { data } = POSTER_FIXTURES.inItsState;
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
    expect(bad.place).toBeNull();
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
      today: null,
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
    expect(today).toMatchObject({
      today: 'Today',
      caption: 'last day to file',
      closes: 'Closes Sun, Nov 15',
    });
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
