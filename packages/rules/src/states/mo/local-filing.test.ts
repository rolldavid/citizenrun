import { expect, it } from 'vitest';
import { moRules } from '../mo.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { moCountiesPart } from './counties.ts';
import { moMunicipalPart } from './municipal.ts';
import { moSchoolsPart } from './schools.ts';
import { moSpecialDistrictsPart } from './special-districts.ts';

const declarations = [
  ...moMunicipalPart.runPlanOfficeTypes,
  ...moSchoolsPart.runPlanOfficeTypes,
  ...moSpecialDistrictsPart.runPlanOfficeTypes,
];

it.each(declarations)('cites the tax affidavit separately for a current %s declaration', (type) => {
  const plan = moRules.runPlan(type, 'nonpartisan', '2026-08-28');
  if (!plan) throw new Error('missing plan');
  assertRunPlanTemplate(plan, 'MO');
  expect(plan.validFrom).toBe('2026-08-28');
  const prepare = plan.steps.find((step) => step.id === 'prepare_declaration');
  expect(prepare?.formKinds).toEqual(['declaration']);
  expect(prepare?.note?.sourceUrl).toBe(
    'https://revisor.mo.gov/main/OneSection.aspx?section=115.306',
  );
  expect(prepare?.note?.quote).toContain(
    'except candidates for a county or city committee of a political party',
  );
  expect(prepare?.note?.quote).toContain(
    'include a copy of the affidavit with the declaration of candidacy required under section 115.349',
  );
  const place = plan.steps.find((step) => step.id === 'file_paperwork')?.note;
  if (type === 'community-college-board') expect(place?.ruleCitation).toBe('RSMo 178.840.2');
  else if (moSpecialDistrictsPart.runPlanOfficeTypes.includes(type))
    expect(place?.quote).toContain('the thirteenth Tuesday');
  else expect(place?.quote).toContain('the proper place for filing');
  expect(plan.steps.find((step) => step.id === 'pay_filing_fee')?.when).toBe('fee');
  expect(plan.steps.find((step) => step.id === 'collect_signatures')?.when).toBe('signatures');
  expect(
    moRules
      .runPlan(type, 'nonpartisan', '2026-08-27')
      ?.steps.find((step) => step.id === 'prepare_declaration')?.note,
  ).toBeNull();
});

it.each([
  ...moCountiesPart.runPlanOfficeTypes,
  ...moMunicipalPart.runPlanOfficeTypes,
  ...moSchoolsPart.runPlanOfficeTypes,
])('keeps the %s write-in intent and election authority separate from ordinary filing', (type) => {
  const plan = moRules.runPlan(type, 'write_in', '2027-02-07');
  if (!plan) throw new Error('missing plan');
  assertRunPlanTemplate(plan, 'MO');
  expect(plan.steps.find((step) => step.id === 'check_eligibility')?.note?.quote).toContain(
    'without withdrawing as provided by law',
  );
  expect(plan.steps.find((step) => step.id === 'file_paperwork')?.note?.quote).toContain(
    'with the proper election authority',
  );
  expect(plan.steps.find((step) => step.id === 'prepare_declaration')?.note).toBeNull();
});

it('keeps the original versions, party offices, unknown tracks and unsupported write-ins out', () => {
  expect(moRules.runPlan('sheriff', 'write_in', '2026-08-27')).toBeNull();
  expect(moRules.runPlan('school-board', 'write_in', '2026-08-27')).toBeNull();
  expect(moRules.runPlan('school-board', null, '2027-01-01')).toBeNull();
  expect(moRules.runPlan('water-district-board', 'write_in', '2027-01-01')).toBeNull();
  expect(
    moRules
      .runPlan('party-precinct-committee', 'party_primary', '2027-01-01')
      ?.steps.some((step) => step.note?.ruleCitation?.includes('5120')) ?? false,
  ).toBe(false);
});
