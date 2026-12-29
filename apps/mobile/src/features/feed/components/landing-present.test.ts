import { runAgainstAltText } from '@citizenrun/cards';
import { createI18n, sentenceRuns } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';

import { presentLandingCard, presentPromise } from './landing-present';

// The presenter's closing text is pure and lives in C-DeadlineLine's file. The parts that draw the
// line load modules only a page or a phone can, and this project has neither.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-11-15T17:00:00.000Z') };

const TREASURER = fixtureOfficeSummary({
  title: 'County Treasurer',
  level: 'county',
  state: 'ZZ',
  payKind: 'salary',
  payAnnualCents: 5290000,
  hoursPerWeek: 20,
  headlineIssueId: 'property-taxes',
  impact: 86,
  impactMode: 'single_issue',
  impactIssueId: 'property-taxes',
  votesToWin: 2100,
  filingStatus: 'open',
  filingDeadline: { date: '2026-11-27', time: null, timezone: 'America/Chicago' },
  fieldMeta: {},
});

function said(overrides: Partial<OfficeSummary>): string {
  return presentPromise({ ...TREASURER, ...overrides }, t, 'en')
    .sentence.map((run) => run.text)
    .join('');
}

describe('sentenceRuns', () => {
  it('splits a sentence at its tags and keeps every word', () => {
    expect(sentenceRuns('Get paid <n>$1</n> a year.')).toEqual([
      { text: 'Get paid ', tag: null },
      { text: '$1', tag: 'n' },
      { text: ' a year.', tag: null },
    ]);
    expect(sentenceRuns('No tag, and 2 < 3.')).toEqual([{ text: 'No tag, and 2 < 3.', tag: null }]);
  });
});

describe('presentPromise', () => {
  it('says what one office pays, asks and decides, with its figures marked', () => {
    const promise = presentPromise(TREASURER, t, 'en');
    expect(promise.sentence.map((run) => run.text).join('')).toBe(
      'Get paid $52,900 a year, for about 20 hours a week, to have high impact on property taxes. It takes about 2,100 votes\u00a0to\u00a0win.',
    );
    expect(promise.sentence.filter((run) => run.tag === 'n').map((run) => run.text)).toEqual([
      '$52,900',
      '2,100',
    ]);
    // No source is recorded for its pay, so none is claimed.
    expect(promise.source).toEqual([
      { text: 'That is County Treasurer, Fixture County, ZZ.', tag: null },
    ]);
    expect(promise.sourcesPath).toBeNull();
  });

  it('keeps the way to its sources on one line', () => {
    const proof = {
      sourceUrl: 'https://example.test/pay',
      sourceLabel: null,
      confidence: 'high',
      verified: true,
      asOf: '2026-11-09',
      quote: null,
    } as unknown as NonNullable<OfficeSummary['fieldMeta']['payAnnualCents']>;
    const office = { ...TREASURER, fieldMeta: { payAnnualCents: proof, filingDeadline: proof } };
    const link = presentPromise(office, t, 'en').source?.find((run) => run.tag !== null);
    expect(link?.text).toBe('See\u00a0pay\u00a0and\u00a0deadline\u00a0sources');
  });

  it('leaves out the clause of each part that is not known', () => {
    expect(said({ hoursPerWeek: null })).toBe(
      'Get paid $52,900 a year, to have high impact on property taxes. It takes about 2,100 votes\u00a0to\u00a0win.',
    );
    expect(said({ votesToWin: null, impact: null })).toBe(
      'Get paid $52,900 a year, for about 20 hours a week.',
    );
    expect(said({ hoursPerWeek: null, impact: null, votesToWin: null })).toBe(
      'Get paid $52,900 a year.',
    );
  });

  it('says impact on an issue only where the score is about that issue', () => {
    expect(said({ impactMode: 'personal', impactIssueId: null })).not.toContain('impact');
    expect(said({ impactIssueId: 'schools' })).not.toContain('impact');
    expect(
      said({ headlineIssueId: 'medicare-for-all', impactIssueId: 'medicare-for-all' }),
    ).toContain('high impact on Medicare for All.');
  });

  it('says the pay as its source gives it', () => {
    const monthly = { payAnnualCents: null, payAmountCents: 30000 } as const;
    expect(said({ ...monthly, payPeriod: 'month' })).toContain('Get paid $300 a month');
    expect(said({ ...monthly, payPeriod: 'meeting' })).toContain('Get paid $300 per meeting');
    expect(
      said({
        fieldMeta: {
          payAnnualCents: {
            sourceUrl: null,
            sourceLabel: null,
            confidence: 'low',
            verified: false,
            asOf: null,
            quote: null,
          } as unknown as NonNullable<OfficeSummary['fieldMeta']['payAnnualCents']>,
        },
      }),
    ).toContain('Get paid about $52,900 a year');
  });

  it('says what the product shows where there is no office or no pay on record', () => {
    const plain = t('feed:landing.promisePlain');
    for (const promise of [
      presentPromise(null, t, 'en'),
      presentPromise({ ...TREASURER, payKind: 'none', payAnnualCents: 0 }, t, 'en'),
      presentPromise(
        { ...TREASURER, payAnnualCents: null, payAmountCents: null, payPeriod: null },
        t,
        'en',
      ),
    ]) {
      expect(promise).toEqual({
        sentence: [{ text: plain, tag: null }],
        source: null,
        sourcesPath: null,
      });
    }
  });
});

describe('presentLandingCard', () => {
  it('leads with the days left to file, then the level and the state, and the canvas has the place', () => {
    const { model, alt, line, place } = presentLandingCard(TREASURER, t, ctx);
    expect(line).toBe('Filing closes in 12 days');
    // A state the catalog names is said by its name, and another by its letters.
    expect(place).toBe('County office · ZZ');
    expect(presentLandingCard({ ...TREASURER, state: 'WI' }, t, ctx).place).toBe(
      'County office · Wisconsin',
    );
    expect(model).toMatchObject({ top: { place: TREASURER.jurisdiction.name } });
    expect(alt).toContain(`${TREASURER.jurisdiction.name}, ZZ`);
  });

  it('says today on the last day, and where filing stands on any other', () => {
    const today = { date: '2026-11-15', time: null, timezone: 'America/Chicago' };
    expect(presentLandingCard({ ...TREASURER, filingDeadline: today }, t, ctx).line).toBe(
      'Filing closes today, hour not known',
    );
    const unknown = { filingDeadline: null, filingStatus: 'dates_not_known' } as const;
    expect(presentLandingCard({ ...TREASURER, ...unknown }, t, ctx).line).toMatch(
      /date unavailable/u,
    );
  });

  it('draws the run-against canvas with no photo and no sticker, named by its alt text', () => {
    const open: OfficeSummary = { ...TREASURER, openSeat: 'vacant' };
    const { model, alt } = presentLandingCard(open, t, ctx);
    expect(model.top.sticker).toBeNull();
    expect(model.top.photoHref).toBeNull();
    expect(alt).toBe(
      runAgainstAltText({ office: open, featuredPerson: null, lastResult: null }, t, ctx),
    );
  });
});

describe('what the landing page says of filing', () => {
  // Noon on Sunday, January 3, in New York; filing closes on Thursday at five.
  const NOW = new Date('2027-01-03T17:00:00.000Z');
  const CLOSES = 'Closes Thu, Jan 7 at 5:00 pm Eastern';
  const said = (over: Partial<OfficeSummary>, now = NOW) => {
    const filingDeadline = { date: '2027-01-07', time: '17:00', timezone: 'America/New_York' };
    const office = { ...TREASURER, filingOpens: null, filingDeadline, ...over };
    const { line, alt } = presentLandingCard(office, t, { locale: 'en', now });
    return { line, alt };
  };

  it('counts the days in its line and its name only while filing is open', () => {
    const open = said({ filingStatus: 'open' });
    expect(open.line).toBe('Filing closes in 4 days');
    expect(open.alt).toMatch(/4 days/u);

    const words = [
      [{ filingStatus: 'not_open_yet', filingOpens: '2027-01-05' }, 'Opens Tue, Jan 5'],
      // An older server sends the status and no opening day.
      [{ filingStatus: 'not_open_yet' }, CLOSES],
      [{ filingStatus: 'opens_not_known' }, CLOSES],
      [{ filingStatus: 'closed' }, 'Closed Thu, Jan 7'],
    ] as const;
    for (const [over, line] of words) {
      const drawn = said(over);
      expect(drawn.line).toBe(line);
      expect(drawn.alt, line).not.toMatch(/\b\d+ days?\b/u);
    }
  });

  it('is closed at its hour, whatever its status was', () => {
    const at = new Date('2027-01-07T22:00:00.000Z');
    for (const filingStatus of ['open', 'not_open_yet', 'opens_not_known'] as const) {
      expect(said({ filingStatus }, at).line, filingStatus).toBe('Closed Thu, Jan 7');
    }
  });
});
