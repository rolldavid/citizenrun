import type { OfficeSummary } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { CANVAS } from '../canvas.ts';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  runAgainstPayUpTo,
  runAgainstPresident,
} from '../__fixtures__/office.fixtures.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { layoutBigNumber } from '../regions/big-number.tsx';
import { FACT_COLUMNS, layoutFact } from '../regions/facts.tsx';
import { officeWith, t } from '../regions/testing/support.ts';
import {
  bigNumberPrefix,
  electoralVotesIn,
  electoralVotesWords,
  factLabelFits,
  overflowsBigSlot,
  payUpTo,
  upToWord,
} from './figures.ts';
import { officeFigures, officePay } from './office-facts.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

/** The fixture office with its pay not known and `max` the most the law allows. */
function maximumOnly(max: Partial<OfficeSummary> = {}): OfficeSummary {
  return { ...runAgainstPayUpTo.office, ...max };
}

/** The pay maximum a canvas of `office` says. */
function upToOf(office: OfficeSummary): ReturnType<typeof payUpTo> {
  return payUpTo(office, officePay(office));
}

describe('a pay maximum', () => {
  it('up to before the pay figure', () => {
    const office = maximumOnly();
    expect(upToOf(office)).toEqual({ cents: 1_200_000, period: 'year' });

    const { big, facts } = officeFigures(office, t, FIXTURE_CTX);
    expect(big).toEqual({
      kind: 'figure',
      value: '$12,000',
      aboutWord: 'up to',
      caption: 'a year · about 20 hours a week',
    });
    // The pay's slot is taken, so the other two numbers are the facts, as beside a pay.
    expect(facts.map((fact) => fact.label)).toEqual(['Votes to win', 'Days to file']);

    // The word stands where the estimate word stands: before the figure, on its baseline.
    const layout = layoutBigNumber(big);
    const word = upToWord(t);
    expect(word).toBe('up to');
    expect(layout.about).toMatchObject({ text: 'up to' });
    expect(layout.about?.x).toBeLessThan(layout.figure?.x ?? 0);
    expect(bigNumberPrefix(word)).toBeGreaterThan(
      measureText(word, { face: 'medium', size: CANVAS.type.heroAbout }),
    );
    expect(overflowsBigSlot('$12,000', word)).toBe(false);
  });

  it('the maximum keeps its own period', () => {
    const perMeeting = maximumOnly({
      payMaxCents: 15_000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: null,
    });
    expect(upToOf(perMeeting)).toEqual({ cents: 15_000, period: 'meeting' });
    expect(officeFigures(perMeeting, t, FIXTURE_CTX).big).toEqual({
      kind: 'figure',
      value: '$150',
      aboutWord: 'up to',
      caption: 'per meeting · about 20 hours a week',
    });
    expect(
      officeFigures(maximumOnly({ payMaxPeriod: 'month', hoursPerWeek: null }), t, FIXTURE_CTX).big,
    ).toMatchObject({ aboutWord: 'up to', caption: 'a month' });
    expect(
      officeFigures(maximumOnly({ payMaxPeriod: 'day', hoursPerWeek: null }), t, FIXTURE_CTX).big,
    ).toMatchObject({ aboutWord: 'up to', caption: 'per day served' });
  });

  it('a maximum too wide for the tile is written compact', () => {
    const wide = maximumOnly({ payMaxCents: 123_456_789_00, payMaxAnnualCents: 123_456_789_00 });
    const { big } = officeFigures(wide, t, FIXTURE_CTX);
    expect(big).toMatchObject({ kind: 'figure', value: '$123M', aboutWord: 'up to' });
    expect(overflowsBigSlot('$123,456,789', 'up to')).toBe(true);
  });

  it('pay beats maximum', () => {
    // A pay that is known is the figure, with no word before it, whatever the law's ceiling.
    const both = officeWith({
      payMaxCents: 6_000_000,
      payMaxPeriod: 'year',
      payMaxAnnualCents: 6_000_000,
    });
    expect(upToOf(both)).toBeNull();
    expect(officeFigures(both, t, FIXTURE_CTX).big).toEqual({
      kind: 'figure',
      value: '$52,900',
      aboutWord: null,
      caption: 'a year · about 20 hours a week',
    });
    // An office that pays nothing is known to: it never reads "up to".
    const unpaid = officeWith({
      payKind: 'none',
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
      payMaxCents: 6_000_000,
      payMaxPeriod: 'year',
    });
    expect(upToOf(unpaid)).toBeNull();
    expect(officeFigures(unpaid, t, FIXTURE_CTX).big).toMatchObject({ value: '$0' });
  });

  it('no maximum, or one with no period, is not said', () => {
    expect(upToOf(maximumOnly({ payMaxCents: null }))).toBeNull();
    expect(upToOf(maximumOnly({ payMaxPeriod: null }))).toBeNull();
    const { big, facts } = officeFigures(maximumOnly({ payMaxCents: null }), t, FIXTURE_CTX);
    // As before: the votes take the figure tile and the pay is a fact, as not known.
    expect(big).toMatchObject({ value: '2,100', caption: 'votes to win' });
    expect(facts[0]).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Pay',
      dateLine: null,
    });
  });
});

describe('electoral votes', () => {
  const president = runAgainstPresident.office;
  const PAY_NOT_KNOWN: Partial<OfficeSummary> = {
    payAnnualCents: null,
    payKind: null,
    payAmountCents: null,
    payPeriod: null,
    fieldMeta: {},
  };

  it('the count that wins the office', () => {
    expect(electoralVotesIn('big', president, t)).toBe(270);
    expect(electoralVotesIn('big', FIXTURE_OFFICE, t)).toBeNull();
    expect(
      electoralVotesIn(
        'big',
        {
          ...president,
          electoral: {
            electionDate: null,
            totalElectors: null,
            electoralVotesToWin: null,
            last: null,
          },
        },
        t,
      ),
    ).toBeNull();
  });

  it('in the figure tile under its words', () => {
    const { big, facts } = officeFigures({ ...president, ...PAY_NOT_KNOWN }, t, FIXTURE_CTX);
    expect(big).toEqual({
      kind: 'figure',
      value: '270',
      aboutWord: null,
      caption: 'electoral votes win it',
    });
    expect(facts.map((fact) => fact.label)).toEqual(['Pay', 'Days to file']);
    expect(layoutBigNumber(big).caption.cut).toBe(false);
  });

  it('electoral votes stand in place of votes to win', () => {
    // An office with both counts states the electoral one.
    const both = { ...president, ...PAY_NOT_KNOWN, votesToWin: 2100, votesEstimated: false };
    expect(officeFigures(both, t, FIXTURE_CTX).big).toMatchObject({
      value: '270',
      caption: 'electoral votes win it',
    });
  });

  it('a fact tile draws the words only where they fit its label', () => {
    const words = electoralVotesWords(t);
    expect(words).toBe('electoral votes win it');
    // The label of a fact has a budget and a column; these words are over both.
    expect(Array.from(words).length).toBeGreaterThan(CANVAS.budget.factLabel);
    expect(factLabelFits(words)).toBe(false);
    expect(factLabelFits('Votes to win')).toBe(true);
    expect(electoralVotesIn('fact', president, t)).toBeNull();
    // So beside a known pay the tile keeps the votes to win, whole.
    const { big, facts } = officeFigures(president, t, FIXTURE_CTX);
    expect(big).toMatchObject({ value: '$400,000' });
    expect(facts[0]).toMatchObject({ label: 'Votes to win' });
    expect(layoutFact(facts[0], FACT_COLUMNS[0]).label.cut).toBe(false);
  });

  it('a label within the budget that is too wide does not fit', () => {
    // Seventeen wide characters keep to the budget and leave the column.
    const wide = 'W'.repeat(CANVAS.budget.factLabel);
    expect(factLabelFits(wide)).toBe(false);
    expect(factLabelFits('W'.repeat(CANVAS.budget.factLabel + 1))).toBe(false);
  });
});
