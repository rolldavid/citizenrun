// The District of Columbia's courts family (D-950): its fragment checked alone and merged with the
// fixture template's sections, with the family's part. The voters elect no judge of the District, so
// the fragment holds no office, county set or calendar page, writes no government type, statewide
// entry or special-district block, and has no unit of its own to save (PIPE-state-pilots).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcCourtsPart } from '@citizenrun/rules/states/dc/courts';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'courts.yaml');
const COURT_TYPES = FAMILY_OFFICE_TYPES.courts;

/** The federal holidays, as a family other than the statewide one is run (D-950). */
const holidays = (year: number) => ({ state: 'DC', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the council
 * chamber and the federal block), which the part does not export: a stand-in part gives them no
 * contest and no track, so the merged fragment validates with the part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  return {
    family: 'fixture-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DC',
    holidays,
    parts: [dcCourtsPart, stubPart(fragment)],
  });
});

describe('District of Columbia courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'DC' })).toEqual({ ok: true });
    // The fragment is its header alone: no court office, county set or calendar page.
    expect(parseYaml(text)).toEqual({ schema_version: 1, state: 'DC' });
    const validated = validateTemplateText(fragment.text, {
      state: 'DC',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every section came from the fixture template; the fragment added no government type.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'county_sets',
        'eligibility_common',
        'federal',
        'government_types',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
        'statewide',
      ].sort(),
    );
    // The part declares no id, and so the fragment names none.
    expect(dcCourtsPart.schedules).toEqual([]);
    expect(dcCourtsPart.trackSets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // The fragment writes no unit kind, so no unit of the District gets a court office from it: the
    // merged template holds no office of a court type in any section and no court county set, and
    // the part gives no contest, track or run plan to a court office type.
    const entries = [
      ...fragment.template.statewide,
      ...fragment.template.legislature,
      ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
    ];
    expect(entries.filter((e) => COURT_TYPES.includes(e.office_type))).toEqual([]);
    expect(fragment.template.county_sets.filter((set) => set.id.startsWith('court-'))).toEqual([]);
    expect(fragment.template.calendar_pages).toEqual([]);
    for (const officeTypeId of COURT_TYPES) {
      expect(rules.runPlan(officeTypeId, null, '2026-01-05')).toBeNull();
    }
  });
});
