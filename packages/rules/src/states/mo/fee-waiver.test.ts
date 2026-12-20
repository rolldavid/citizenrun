import { describe, expect, it } from 'vitest';
import { moRules } from '../mo.ts';

describe('Missouri conditional primary filing fee relief', () => {
  it.each([
    ['governor', 'pay_filing_fee', '0.5%'],
    ['state-senate', 'pay_filing_fee', '1%'],
    ['state-house', 'pay_filing_fee', '1%'],
    ['trial-judge', 'pay_filing_fee', '1%'],
    ['party-precinct-committee', 'pay_filing_fee', '1%'],
    ['sheriff', 'prepare_declaration', '1%'],
  ] as const)('shows the condition and applicable vote base for %s', (type, id, rate) => {
    const plan = moRules.runPlan(type, 'party_primary', '2026-12-20');
    const step = plan?.steps.find((s) => s.id === id);
    expect(step?.when).toBe(id === 'pay_filing_fee' ? 'fee' : 'always');
    expect(step?.note).toMatchObject({
      sourceUrl: 'https://revisor.mo.gov/main/OneSection.aspx?section=115.357',
      ruleCitation: expect.stringContaining('115.357.3'),
      quote: expect.stringContaining('cannot pay the fee'),
    });
    expect(step?.note?.quote).toContain(
      'declaration of inability to pay and a petition with his declaration of candidacy',
    );
    expect(step?.note?.ruleCitation).toContain(
      `at least ${rate} of votes cast for the office at the last election in which a candidate ran`,
    );
    for (const other of ['independent', 'write_in', null] as const) {
      const otherPlan = moRules.runPlan(type, other, '2026-12-20');
      expect(
        otherPlan?.steps.some((s) => s.note?.quote.includes('cannot pay the fee')) ?? false,
      ).toBe(false);
    }
  });
});
