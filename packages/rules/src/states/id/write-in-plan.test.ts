import { describe, it, expect } from 'vitest';
import { idRules } from '../id.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { QUALIFICATIONS } from './party.ts';

const on = '2026-12-20';
const county = [
  'party-precinct-committee',
  'county-commission',
  'county-row-other',
  'county-clerk',
  'county-assessor',
  'county-treasurer',
  'sheriff',
  'district-attorney',
];
const local = [
  'city-council',
  'mayor',
  'community-college-board',
  'school-board',
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'soil-water-conservation-board',
];
function notes(type: string) {
  const plan = idRules.runPlan(type, 'write_in', on);
  if (!plan) throw new Error('missing plan ' + type);
  assertRunPlanTemplate(plan, 'ID');
  return new Map(plan.steps.filter((s) => s.note).map((s) => [s.id, s.note]));
}
describe('Idaho write-in declarations', () => {
  it.each(county)('routes %s to the county clerk before the primary', (type) => {
    const n = notes(type);
    expect(n.get('prepare_declaration')?.ruleCitation).toBe('Idaho Code § 34-702A(1)');
    expect(n.get('file_paperwork')?.ruleCitation).toBe('Idaho Code § 34-702A(3)');
    expect(n.get('file_paperwork')?.quote).toContain(
      'county clerk no later than 5:00 p.m. on the ninth Friday before the primary election',
    );
    if (type === 'party-precinct-committee')
      expect(n.get('check_eligibility')?.quote).toBe(QUALIFICATIONS.quote);
    else expect(n.has('check_eligibility')).toBe(false);
  });
  it.each(local)('routes %s to the subdivision clerk before the election', (type) => {
    const n = notes(type);
    expect(n.get('prepare_declaration')?.quote).toContain('nonpartisan elective office');
    expect(n.get('file_paperwork')?.quote).toContain('clerk of the political subdivision');
    expect(n.get('file_paperwork')?.quote).toContain(
      'ninth Friday before the date of the election',
    );
    expect([...n.values()].every((note) => note?.ruleCitation === 'Idaho Code § 34-1407(1)')).toBe(
      true,
    );
  });
  it('keeps prior reviews, independent routes and ambiguous district types separate', () => {
    for (const type of [...county, ...local]) {
      expect(idRules.runPlan(type, 'write_in', '2026-12-19')).toBeNull();
      expect(notes(type).has('pay_filing_fee')).toBe(false);
      expect(notes(type).has('collect_signatures')).toBe(false);
    }
    for (const type of ['party-committee', 'special-district-other', 'state-education-board'])
      expect(idRules.runPlan(type, 'write_in', on)).toBeNull();
    expect(idRules.runPlan('party-precinct-committee', 'independent', on)).toBeNull();
    expect(
      idRules.runPlan('party-precinct-committee', 'party_primary', on)?.steps[5]?.note,
    ).toBeNull();
  });
});
