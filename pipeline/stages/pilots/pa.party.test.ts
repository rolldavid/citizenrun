// Pennsylvania's party family (D-950, D-951) checked as its own fragment, before the state's folder
// has state.yaml: the fragment checked alone and validated with the family's rules part. Every
// expected value is written by hand from data/templates/pa/party.yaml, the Election Code sections
// it cites and the part.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paPartyPart } from '@citizenrun/rules/states/pa/party';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'party.yaml');
const COUNTY_KEY = 'county-committee-member';
const STATE_KEY = 'state-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Pennsylvania part of this family exports: a stand-in part gives them no contest and no track, so
 * the merged fragment validates with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const t = fragment.template;
  const entries = [
    ...t.legislature,
    t.federal.us_house,
    t.federal.us_senate,
    ...t.statewide,
    ...t.government_types.flatMap((g) => g.offices),
    ...t.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('pa_party_');
  return {
    family: 'fixture-sections',
    schedules: [...new Set(entries.map((e) => e.schedule).filter((id) => !own(id)))],
    trackSets: [...new Set(entries.map((e) => e.track_set).filter((id) => !own(id)))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragmentText: string;
let committee: PartyCommittee;
let fragment: FragmentTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'PA',
    holidays: (year) => ({ state: 'PA', year, holidays: federalHolidays(year) }),
    parts: [paPartyPart, stubPart(fragment)],
  });
}, 60_000);

describe('Pennsylvania party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'PA' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'PA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...paPartyPart.schedules, ...paPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('pa_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // Election Code § 807: county committee members elected at the spring primary, or appointed,
    // as the party's rules in the county provide; § 812: the members of each election district.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Election Code § 807, 25 P.S. § 2837');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('Election Code § 812, 25 P.S. § 2842');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        COUNTY_KEY,
        'party-precinct-committee',
        null,
        null,
        'pa_party_county_committee',
        'pa_party_county_committee',
        true,
      ],
      [
        STATE_KEY,
        'party-committee',
        null,
        4,
        'pa_party_state_committee',
        'pa_party_state_committee',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [['party_member', 'Election Code § 802, 25 P.S. § 2832']],
      [['party_member', 'Election Code § 802, 25 P.S. § 2832']],
    ]);
  });
});
