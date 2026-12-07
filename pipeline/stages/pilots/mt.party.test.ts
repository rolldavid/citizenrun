// Montana's party family (the male and female precinct committee representatives) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/mt/party.yaml, MCA 13-1-107, 13-10-201, 13-38-201 and 13-38-202 and the
// family's part.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtPartyPart } from '@citizenrun/rules/states/mt/party';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'party.yaml');
const SOURCE = 'https://mca.legmt.gov/bills/mca/title_0130/chapter_0380/part_0020/';
const MALE_KEY = 'precinct-committee-male';
const FEMALE_KEY = 'precinct-committee-female';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Montana
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates with the family's part.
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
  const own = (id: string) => id.startsWith('mt_party_');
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
    state: 'MT',
    holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
    parts: [mtPartyPart, stubPart(fragment)],
  });
}, 60_000);

describe('Montana party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MT' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...mtPartyPart.schedules, ...mtPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('mt_party_')).toBe(true);
    }
  });

  it('party committees follow the code, with the skip rule in seats_rule', () => {
    // 13-38-201(3)(b): a party that elects its representatives may elect them in the primary.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('MCA 13-38-201(3)(b)');
    // 13-38-201(4)(a): the seat's election may not be held where the candidates do not exceed the
    // positions; the contest still comes from the schedule (D-318).
    expect(committee.seats_rule.quote).toContain(
      'is less than or equal to the number of positions to be elected, the election administrator may give notice',
    );
    expect(committee.seats_rule.quote).toContain('may not be held in that precinct');
    expect(committee.seats_rule.source_url).toBe(`${SOURCE}section_0010/0130-0380-0020-0010.html`);
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('MCA 13-38-202(4)');
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.count?.value ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.citation ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        MALE_KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committee Representative (Male)',
        1,
        2,
        'mt_party_primary',
        'mt_party_precinct_committee',
        'MCA 13-38-201(4)(a)(i)',
        false,
      ],
      [
        FEMALE_KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committee Representative (Female)',
        1,
        2,
        'mt_party_primary',
        'mt_party_precinct_committee',
        'MCA 13-38-201(4)(a)(ii)',
        false,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['residency', 'MCA 13-38-201(1)'],
        ['registered_voter', 'MCA 13-38-201(1)'],
      ],
      [
        ['residency', 'MCA 13-38-201(1)'],
        ['registered_voter', 'MCA 13-38-201(1)'],
      ],
    ]);
  });
});
