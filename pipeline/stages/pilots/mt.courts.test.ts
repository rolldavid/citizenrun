// Montana's courts family (D-950): its fragment checked alone and validated, merged with the
// fixture template's other sections, against the family's rules part. Every expected value is
// written by hand from data/templates/mt/courts.yaml and the sections it cites.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtCourtsPart } from '@citizenrun/rules/states/mt/courts';
import { beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'courts.yaml');

/** Montana's 56 counties by GEOID (the Census listing's 54 county governments, Deer Lodge 30023 and Silver Bow 30093). */
const COUNTY_GEOIDS = [
  '30001', '30003', '30005', '30007', '30009', '30011', '30013', '30015', '30017', '30019',
  '30021', '30023', '30025', '30027', '30029', '30031', '30033', '30035', '30037', '30039',
  '30041', '30043', '30045', '30047', '30049', '30051', '30053', '30055', '30057', '30059',
  '30061', '30063', '30065', '30067', '30069', '30071', '30073', '30075', '30077', '30079',
  '30081', '30083', '30085', '30087', '30089', '30091', '30093', '30095', '30097', '30099',
  '30101', '30103', '30105', '30107', '30109', '30111',
]; // prettier-ignore

/** MCA 3-5-102: the judges of each judicial district, one office per department (MCA 13-14-211(2)). */
const JUDGES_PER_DISTRICT: Readonly<Record<number, number>> = {
  1: 4, 2: 2, 3: 1, 4: 5, 5: 1, 6: 1, 7: 2, 8: 4, 9: 1, 10: 1, 11: 5,
  12: 1, 13: 10, 14: 1, 15: 1, 16: 2, 17: 1, 18: 4, 19: 1, 20: 2, 21: 2, 22: 1,
}; // prettier-ignore

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'MT',
  holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
  parts: [mtCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the courts
 * part does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates with the part.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let fragment: FragmentTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MT',
    holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
    parts: [mtCourtsPart, stubPart(fragment, PART_RULES)],
  });
}, 60_000);

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

describe('Montana courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'MT' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = courtEntries();
    // The chief justice, six numbered justices, 53 district departments and the justice of the peace.
    expect(entries).toHaveLength(61);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...mtCourtsPart.schedules, ...mtCourtsPart.trackSets])].sort(),
    );
  });

  it('the supreme court: a chief justice and six numbered justices, voted on statewide', () => {
    const justices = fragment.template.statewide.filter(
      (e) => e.office_type === 'state-appellate-judge',
    );
    expect(
      justices.map((e) => [e.key, e.seats.count?.value, e.district, e.wikidata_position]),
    ).toEqual([
      ['supreme-court-chief-justice', 1, null, 'Q127692059'],
      ['supreme-court-justice-1', 1, null, 'Q14704738'],
      ['supreme-court-justice-2', 1, null, 'Q14704738'],
      ['supreme-court-justice-3', 1, null, 'Q14704738'],
      ['supreme-court-justice-4', 1, null, 'Q14704738'],
      ['supreme-court-justice-5', 1, null, 'Q14704738'],
      ['supreme-court-justice-6', 1, null, 'Q14704738'],
    ]);
    expect(
      justices.every((e) => e.term_years?.value === 8 && e.schedule === 'mt_court_supreme'),
    ).toBe(true);
  });

  it('district judges sit on their county unions, one office per department', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 22 }, (_, i) => `court-district-${String(i + 1)}`),
    );
    const members = sets.flatMap((s) => s.counties);
    expect(members).toHaveLength(56);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    const judges = fragment.template.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(judges).toHaveLength(53);
    for (const [district, count] of Object.entries(JUDGES_PER_DISTRICT)) {
      const keys = judges
        .filter((e) => e.district?.county_union === `court-district-${district}`)
        .map((e) => e.key);
      expect(keys).toEqual(
        Array.from(
          { length: count },
          (_, i) => `district-court-judge-${district}-${String(i + 1)}`,
        ),
      );
    }
    expect(
      judges.every(
        (e) =>
          e.seats.count?.value === 1 &&
          e.term_years?.value === 6 &&
          e.schedule === 'mt_court_district' &&
          e.wikidata_position === null,
      ),
    ).toBe(true);
    // Every judge stands on the nonpartisan judicial ballot (MCA 13-14-111).
    expect(courtEntries().every((e) => e.partisan?.value === false)).toBe(true);
  });

  it('a justice of the peace is the county type entry of a body each county sets', () => {
    const county = fragment.template.government_types.find((t) => t.key === 'county');
    const jp = county?.offices.find((o) => o.key === 'justice-of-the-peace');
    expect(jp).toMatchObject({
      office_type: 'trial-judge',
      applies_to: null,
      title: '{jurisdiction} Justice of the Peace',
      seats: { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      body_size: null,
      stagger: [],
      schedule: 'mt_court_jp',
      track_set: 'mt_court_judicial',
      placeholder: true,
    });
    expect(jp?.term_years?.value).toBe(4);
    expect(jp?.term_start?.value).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
  });

  it('the department elected in 2026 is next elected in 2032, and a department no source dates has no contest', () => {
    const office = {
      state: 'MT',
      officeTypeId: 'trial-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'mt_court_district',
      trackSet: 'mt_court_judicial',
      staggerGroup: null,
      termYears: 6,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(
      rules
        .contests({ office: { ...office, templateKey: 'district-court-judge-13-4' }, year: 2032 })
        .map((c) => [c.date, c.kind]),
    ).toEqual([
      ['2032-06-08', 'primary'],
      ['2032-11-02', 'general'],
    ]);
    expect(
      rules.contests({
        office: { ...office, templateKey: 'district-court-judge-13-1' },
        year: 2028,
      }),
    ).toEqual([]);
  });
});
