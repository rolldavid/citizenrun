import { describe, expect, it } from 'vitest';
import { mnRules } from '../mn.ts';

describe('Minnesota local filing fee alternatives', () => {
  it.each([
    ['township-board', true],
    ['township-officer', true],
    ['mayor', false],
    ['city-council', false],
    ['school-board', false],
  ] as const)('distinguishes optional fee signatures from nomination for %s', (type, town) => {
    const steps = mnRules.runPlan(type, 'nonpartisan', '2026-12-20')?.steps;
    const fee = steps?.find((s) => s.id === 'pay_filing_fee');
    expect(fee?.when).toBe('fee');
    expect(fee?.note?.quote).toContain('may file a petition in place of the filing fees');
    expect(fee?.note?.ruleCitation).toBe(
      type === 'school-board' ? 'Minn. Stat. 205A.06, subd. 4' : 'Minn. Stat. 205.13, subd. 4',
    );
    const papers = steps?.find((s) => s.id === 'file_paperwork');
    expect(papers).toMatchObject({
      when: 'always',
      anchor: 'closes_on',
      formKinds: [],
      note: {
        sourceUrl: 'https://www.revisor.mn.gov/statutes/cite/204B.11',
        ruleCitation: expect.stringContaining('optional petition in place of a filing fee'),
        quote: expect.stringContaining(
          'lesser of 500 signatures or five percent of the total number of votes cast in the municipality, ward, or other election district at the preceding general election at which that office was on the ballot',
        ),
      },
    });
    expect(steps?.find((s) => s.id === 'collect_signatures')?.when).toBe('signatures');
    const audit = steps?.find((s) => s.note?.quote.includes('county auditor'));
    if (town)
      expect(audit).toMatchObject({
        id: 'prepare_declaration',
        note: {
          ruleCitation: 'Minn. Stat. 205.13, subd. 1(a); Minn. Stat. § 204B.06, subd. 1(b)',
          quote: expect.stringContaining(
            'Subject to the approval of the county auditor, the town clerk may authorize',
          ),
        },
      });
    else expect(audit).toBeUndefined();
    expect(mnRules.runPlan(type, 'independent', '2026-12-20')).toBeNull();
    expect(mnRules.runPlan(type, 'nonpartisan', '2015-12-31')).toBeNull();
  });
});
