import type { SpendingLineRead, SpendingPayeeRead } from '@citizenrun/db/records';
import { SPENDING_PURPOSES } from '@citizenrun/shared/funding';
import { describe, expect, it } from 'vitest';
import { waysToWorkOut } from '../../testing/few-people.ts';
import { periodSpendingOf } from './spending.ts';

// INV-75 over many campaigns: beside the organisations paid, no total of the answer, and no
// difference of its totals, is what fewer than five people were paid. Every name and amount is made
// up by a generator that always gives the same ones.

const CYCLE = 2026;
const CAMPAIGNS = 400;

/** A generator of the same numbers on every run (mulberry32). */
function generator(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

type Campaign = {
  scope: string;
  lines: SpendingLineRead[];
  payees: SpendingPayeeRead[];
  /** What each line paid its people, where they were fewer than five. */
  few: number[];
  fiveOrMore: boolean;
};

function campaign(seed: number): Campaign {
  const next = generator(seed);
  // Large odd amounts, so that no two sums meet by chance.
  const cents = () => 1 + 2 * next(2_000_000_000);
  const scope = next(2) === 0 ? 'federal' : 'WA';
  const made: Campaign = { scope, lines: [], payees: [], few: [], fiveOrMore: false };
  for (let filer = 0; filer <= next(3); filer += 1) {
    const filerId = `FIXTURE-${String(filer)}`;
    const ofFiler: SpendingLineRead[] = [];
    for (const purpose of SPENDING_PURPOSES.filter(() => next(3) === 0)) {
      const key = `${filerId}:${purpose}`;
      const organisations = Array.from({ length: next(3) }, cents);
      const people = (['none', 'few', 'five_or_more'] as const)[next(3)] ?? 'none';
      const peopleCents = people === 'none' ? 0 : cents();
      // A state's file may hold a payee it cannot class.
      const notClassed = scope === 'WA' && next(4) === 0 ? cents() : 0;
      const amountCents = organisations.reduce((sum, c) => sum + c, peopleCents + notClassed);
      if (amountCents === 0) {
        continue;
      }
      if (people === 'few') {
        made.few.push(peopleCents);
      }
      made.fiveOrMore ||= people === 'five_or_more';
      ofFiler.push({
        key,
        cycle: CYCLE,
        filerId,
        purpose,
        basis: next(2) === 0 ? 'filed_code' : 'purpose_map',
        amountCents,
        count: 9,
        filerItemisedCents: 0,
        secondSourceCents: null,
        totalsAgreement: 'no_second_source',
        through: '2026-06-30',
        sourceUrl: `https://money.example.test/${filerId}`,
        individualPayeesCents: people === 'five_or_more' ? peopleCents : null,
        individualPayeesFew: people === 'few',
      });
      for (const [at, amount] of organisations.entries()) {
        made.payees.push({
          key: `${key}:${String(at)}`,
          lineKey: key,
          cycle: CYCLE,
          purpose,
          // One of the names is the person's own other committee: that money moved.
          payeeName: next(5) === 0 ? 'Fixture Victory' : `Fixture Shop ${String(next(4))}`,
          amountCents: amount,
          count: 1,
          latestDate: '2026-06-01',
          sourceUrl: `https://money.example.test/${filerId}`,
        });
      }
    }
    const itemised = ofFiler.reduce((sum, l) => sum + l.amountCents, 0);
    const stated = (['none', 'same', 'other'] as const)[next(3)] ?? 'none';
    made.lines.push(
      ...ofFiler.map((l) => ({
        ...l,
        filerItemisedCents: itemised,
        secondSourceCents:
          stated === 'none' ? null : stated === 'same' ? itemised : itemised + 7_654_321_098,
        totalsAgreement:
          stated === 'none' ? 'no_second_source' : stated === 'same' ? 'agrees' : 'conflict',
      })),
    );
  }
  return made;
}

const answerOf = (c: Campaign) =>
  periodSpendingOf(
    {
      name: 'Fixture Person',
      cycle: CYCLE,
      scope: c.scope,
      committees: [
        { filerId: 'FIXTURE-0', name: 'Fixture for Mayor' },
        { filerId: null, name: 'FIXTURE VICTORY' },
      ],
    },
    c.lines,
    c.payees,
  );

/** Every sum of one or more of the amounts, by a name. */
function sumsOf(amounts: readonly number[]): Record<string, number> {
  const sums: Record<string, number> = {};
  for (let chosen = 1; chosen < 2 ** Math.min(amounts.length, 6); chosen += 1) {
    const taken = amounts.filter((_, at) => at < 6 && (chosen & (1 << at)) !== 0);
    sums[taken.join(' and ')] = taken.reduce((sum, c) => sum + c, 0);
  }
  return sums;
}

describe('what fewer than five people were paid', () => {
  const campaigns = Array.from({ length: CAMPAIGNS }, (_, seed) => campaign(seed + 1));

  it('is no total of any campaign, and no difference of its totals', () => {
    const found = campaigns.flatMap((c, seed) =>
      waysToWorkOut(answerOf(c), sumsOf(c.few)).map(
        (way) => `campaign ${String(seed + 1)}: ${way}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it('is looked for in answers that say what was spent', () => {
    const hiding = campaigns.filter((c) => c.few.length > 0);
    const answers = hiding.map(answerOf);
    expect(answers.filter((a) => a.ownSpending !== null).length).toBeGreaterThan(100);
    expect(answers.filter((a) => a.ownSpending?.joined != null).length).toBeGreaterThan(100);
    expect(answers.filter((a) => a.ownSpending?.conflict != null).length).toBeGreaterThan(20);
    expect(answers.filter((a) => a.spending?.people != null).length).toBeGreaterThan(20);
    // Where nobody was paid as one of five, there is no total at all.
    expect(hiding.filter((c) => !c.fiveOrMore && answerOf(c).ownSpending !== null)).toEqual([]);
  });
});
