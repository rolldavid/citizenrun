// Montana's municipal family (D-950): the fragment `data/templates/mt/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part. Every expected
// value below is written by hand from the fragment and its cited sections (MCA 7-3-201, 7-4-4101,
// 7-4-4302, 7-4-4402), never computed by the code under test. Only this family's offices are
// asserted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  MT_MUNI_MUNICIPAL,
  MT_MUNI_NONPARTISAN,
  MT_MUNI_UNANCHORED,
  mtMunicipalPart,
} from '@citizenrun/rules/states/mt/municipal';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'municipal.yaml');

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'MT',
  holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
  parts: [mtMunicipalPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
});

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

describe('Montana municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'MT' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'MT',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      municipalTypes().flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...mtMunicipalPart.schedules, ...mtMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('mt_muni_'), id).toBe(true);
    }
  });

  it('writes the municipality type only, with a mayor and the council placeholder', () => {
    // Montana's municipalities are cities and towns (7-1-4111); no township government exists.
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.offices.map((o) => o.key),
      ]),
    ).toEqual([['municipality', 'city', [2], true, ['mayor', 'city-council']]]);
    const [type] = municipalTypes();
    const [mayor, council] = type?.offices ?? [];
    // 7-3-201: one elected executive, the mayor, elected at large; 7-4-4302: a term of 4 years.
    expect([
      mayor?.office_type,
      mayor?.applies_to,
      mayor?.seats.arrangement,
      mayor?.seats.count?.value,
      mayor?.term_years?.value,
      mayor?.schedule,
      mayor?.track_set,
      mayor?.partisan,
      mayor?.placeholder,
    ]).toEqual([
      'mayor',
      null,
      'at_large',
      1,
      4,
      MT_MUNI_UNANCHORED,
      MT_MUNI_NONPARTISAN,
      null,
      undefined,
    ]);
    expect(mayor?.eligibility.map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['min_age', '21', 'MCA 7-4-4301(1)(a)'],
      ['residency', 'resident of the state for at least 3 years', 'MCA 7-4-4301(1)(b)'],
      [
        'residency',
        'resident of the city or town for at least 2 years preceding the election',
        'MCA 7-4-4301(1)(c)',
      ],
      ['other', 'a citizen of the United States', 'MCA 7-4-4104(1)'],
    ]);
    // The council's size is each municipality's (7-3-113(2), 7-3-223, 7-5-4401): the body is the
    // placeholder entry of 08 section 5.6 rule 2, with its 4-year term (7-4-4402(1)) and no count.
    expect([
      council?.office_type,
      council?.applies_to,
      council?.placeholder,
      council?.seats,
      council?.body_size,
      council?.stagger,
      council?.term_years?.value,
      council?.schedule,
      council?.pay,
    ]).toEqual([
      'city-council',
      null,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      4,
      MT_MUNI_MUNICIPAL,
      null,
    ]);
  });

  it('the calendar page is on a county election host', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({
        url: 'https://flatheadcounty.gov/department-directory/election/candidate-filling',
        scope: 'city',
      }),
    ]);
  });
});
