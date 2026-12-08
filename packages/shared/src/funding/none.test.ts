import { describe, expect, it } from 'vitest';
import type { MoneyCoverage } from '../schemas/funding.ts';
import { listedCommittee, topicLineInput } from './__fixtures__/topic-lines.ts';
import { ieNoneSafe, noCommitteeMoneySafe } from './none.ts';
import { topicLineToRendered, topicMoneyLine } from './topic-line.ts';

const NOT_COVERED: MoneyCoverage[] = [
  'no_committee_link',
  'no_registration',
  'race_pending',
  'window_gap',
  'not_covered',
  'no_data_source',
];

const committee = (over: Partial<Parameters<typeof noCommitteeMoneySafe>[0]>) =>
  noCommitteeMoneySafe({ coverage: 'covered', committeeMoneyCents: 0, lineHeld: false, ...over });

const spending = (over: Partial<Parameters<typeof ieNoneSafe>[0]>) =>
  ieNoneSafe({
    coverage: 'covered',
    spendingThrough: '2026-10-14',
    listedSpendingRows: 0,
    heldSpendingRows: 0,
    lineHeld: false,
    ...over,
  });

describe('L-money-none', () => {
  it('no committee money prints at zero and below', () => {
    expect(committee({ committeeMoneyCents: 0 })).toBe(true);
    expect(committee({ committeeMoneyCents: -1 })).toBe(true);
    expect(committee({ committeeMoneyCents: 1 })).toBe(false);
    expect(committee({ committeeMoneyCents: null })).toBe(false);
  });

  it.each(NOT_COVERED)('it never prints for an uncovered period: %s', (coverage) => {
    expect(committee({ coverage })).toBe(false);
    expect(spending({ coverage })).toBe(false);
  });

  it('independent spending none needs loaded spending data', () => {
    expect(spending({})).toBe(true);
    expect(spending({ spendingThrough: null })).toBe(false);
  });

  it('a listed spending row blocks the none', () => {
    expect(spending({ listedSpendingRows: 1 })).toBe(false);
  });

  it('a held spending row blocks the none', () => {
    expect(spending({ heldSpendingRows: 1 })).toBe(false);
  });

  it('a held line blocks both', () => {
    expect(committee({ lineHeld: true })).toBe(false);
    expect(spending({ lineHeld: true })).toBe(false);
  });
});

describe('under a topic', () => {
  const giver = listedCommittee('C99000601', 'Fixture Giver', 'reconciled', '2026-09-30');
  const smallGroupRow = {
    entityKey: giver.entityKey,
    channel: 'earmarked_through' as const,
    recipientKind: 'campaign' as const,
    cycle: 2026,
    amountNetCents: null,
    smallGroup: true,
    held: false,
  };
  const NONE_TEMPLATES = ['money.pointer_none', 'money.pointer_none_unchecked'];
  const template = (input: Parameters<typeof topicMoneyLine>[0]) =>
    topicLineToRendered(topicMoneyLine(input), 'Fixture Person')?.line.template;

  it('with every condition met and no qualifying row, the none prints', () => {
    expect(template(topicLineInput({ listed: [giver] }))).toBe('money.pointer_none');
  });

  it('a window_gap period prints neither pointer_none form', () => {
    const input = topicLineInput({ listed: [giver], window: [2024, 2026], loadedCycles: [2026] });
    expect(template(input)).toBe('money.window_gap');
    expect(NONE_TEMPLATES).not.toContain(template(input));
  });

  it('a qualifying small-group row prints names, never none', () => {
    const input = topicLineInput({ listed: [giver], rows: [smallGroupRow] });
    expect(template(input)).toBe('money.pointer');
  });

  it('a held qualifying row gives under_review, never none', () => {
    const input = topicLineInput({ listed: [giver], rows: [{ ...smallGroupRow, held: true }] });
    expect(template(input)).toBe('money.under_review');
  });
});
