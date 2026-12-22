import { describe, expect, it } from 'vitest';
import { ksRules } from '../ks.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
const on = '2026-12-20';
const covered = [
  ...['secretary-of-state', 'attorney-general', 'state-treasurer', 'insurance-commissioner'].map(
    (type) => ({ type, rule: 'f' }),
  ),
  ...['state-house', 'state-senate', 'state-education-board'].map((type) => ({ type, rule: 'g' })),
  ...[
    'trial-judge',
    'district-attorney',
    'county-commission',
    'county-clerk',
    'county-treasurer',
    'county-row-other',
    'sheriff',
  ].map((type) => ({ type, rule: 'h' })),
];
describe('Kansas write-in affidavits', () => {
  it.each(covered)('limits $type to its own filing office and deadline', ({ type, rule }) => {
    expect(ksRules.runPlan(type, 'write_in', '2026-12-19')).toBeNull();
    const plan = ksRules.runPlan(type, 'write_in', on);
    if (!plan) throw new Error('expected an affidavit plan');
    assertRunPlanTemplate(plan, 'KS');
    const notes = plan.steps.filter((s) => s.note);
    expect(notes.map((s) => s.id)).toEqual(['prepare_declaration', 'file_paperwork']);
    expect(notes[0]?.note?.ruleCitation).toBe('K.S.A. 25-3002(b)(7)');
    expect(notes[0]?.note?.quote).toContain('unless the candidate has filed an affidavit');
    const file = notes[1]?.note;
    expect(file?.ruleCitation).toBe('K.S.A. 25-305(' + rule + ')');
    expect(file?.quote).toContain(
      rule === 'h' ? 'appropriate county election office' : 'secretary of state',
    );
    expect(file?.quote).toContain('12:00 noon on the fourth Monday');
    expect(file?.quote).toContain('seeks nomination or election');
  });
  it('keeps governor tickets, federal filings, local schools, townships and retention separate', () => {
    for (const type of [
      'governor',
      'statewide-executive-other',
      'us-house',
      'us-senate',
      'school-board',
      'community-college-board',
      'township-board',
      'township-officer',
      'state-appellate-judge',
      'city-council',
    ]) {
      expect(ksRules.runPlan(type, 'write_in', on), type).toBeNull();
    }
    for (const track of ['party_primary', 'independent', null] as const) {
      const ordinary = ksRules.runPlan('trial-judge', track, on);
      expect(ordinary).not.toBeNull();
      expect(
        ordinary?.steps.some((step) => step.note?.ruleCitation === 'K.S.A. 25-3002(b)(7)'),
      ).toBe(false);
    }
  });
});
