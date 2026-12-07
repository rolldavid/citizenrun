// Montana's statewide family (D-950): its fragment checked alone and validated with the family's
// rules part. Every expected value is written by hand from the fragment and the cited sections,
// never computed by the code under test. The test asserts only on this family's entries.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtHolidays } from '@citizenrun/rules/states/mt/holidays';
import { mtStatewidePart } from '@citizenrun/rules/states/mt/statewide';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'statewide.yaml');

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['mt_county_general', 'mt_local_odd', 'mt_state_primary', 'mt_state_general'],
  trackSets: ['mt_nonpartisan', 'mt_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MT',
    holidays: mtHolidays,
    parts: [mtStatewidePart, stubSections],
  });
});

function entry(key: string) {
  const found = fragment.template.statewide.filter((e) => e.key === key);
  expect(found, key).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return only;
}

describe('MT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MT' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MT',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...mtStatewidePart.schedules, ...mtStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide offices', () => {
    // Mont. Const. art. VI, § 1 (1); 69-1-104 (1); 3-2-401.
    expect(
      fragment.template.statewide.map((e) => [e.key, e.office_type, e.schedule, e.track_set]),
    ).toEqual([
      ['governor', 'governor', 'mt_executive', 'mt_partisan'],
      ['lieutenant-governor', 'statewide-executive-other', 'mt_executive', 'mt_partisan'],
      ['secretary-of-state', 'secretary-of-state', 'mt_executive', 'mt_partisan'],
      ['attorney-general', 'attorney-general', 'mt_executive', 'mt_partisan'],
      ['state-auditor', 'statewide-executive-other', 'mt_executive', 'mt_partisan'],
      ['public-service-commissioner-district-1', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-2', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-3', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-4', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-5', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['clerk-of-the-supreme-court', 'statewide-executive-other', 'mt_clerk', 'mt_partisan'],
    ]);
    // Four-year executive terms elected with the presidential elections; the clerk's six years.
    expect(entry('governor').stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 2024 }]);
    expect(entry('clerk-of-the-supreme-court').stagger).toEqual([
      { group: 'A', seats: 1, every: 6, first: 2024 },
    ]);
    expect(entry('clerk-of-the-supreme-court').term_years?.value).toBe(6);
    // The four Open States offices carry no Wikidata position; the others carry theirs.
    expect(
      fragment.template.statewide.map((e) => [e.key, e.wikidata_position]).filter(([, q]) => q),
    ).toEqual([
      ['state-auditor', 'Q55623663'],
      ['public-service-commissioner-district-1', 'Q6904306'],
      ['public-service-commissioner-district-2', 'Q6904306'],
      ['public-service-commissioner-district-3', 'Q6904306'],
      ['public-service-commissioner-district-4', 'Q6904306'],
      ['public-service-commissioner-district-5', 'Q6904306'],
      ['clerk-of-the-supreme-court', 'Q115254796'],
    ]);
  });

  it('the commission is elected by district', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const commissioner = entry(`public-service-commissioner-district-${String(n)}`);
      expect(commissioner.seats.arrangement).toBe('by_district');
      expect(commissioner.seats.district_count?.value).toBe(1);
      expect(commissioner.seats.label_pattern).toBe(
        `Public Service Commission District ${String(n)}`,
      );
      expect(commissioner.stagger).toEqual([]);
      expect(commissioner.term_years?.value).toBe(4);
      expect(commissioner.term_years?.citation).toBe('MCA 69-1-105(1)');
    }
  });

  it('the senate groups follow the holdover assignment', () => {
    // Twenty-five holdover senators assigned for 2025-2026 (group B, elected 2026); the other 25
    // were elected in 2024 (art. V, § 3: "One-half of the senators shall be elected every two years").
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups ?? [];
    expect(groups.map((g) => [g.group, g.every, g.first])).toEqual([
      ['A', 4, 2024],
      ['B', 4, 2026],
    ]);
    const [a, b] = groups;
    const listA = Array.isArray(a?.districts) ? a.districts : [];
    const listB = Array.isArray(b?.districts) ? b.districts : [];
    expect(listB).toEqual([
      '1',
      '4',
      '6',
      '8',
      '9',
      '10',
      '11',
      '12',
      '14',
      '18',
      '19',
      '22',
      '23',
      '25',
      '28',
      '29',
      '31',
      '32',
      '34',
      '41',
      '42',
      '43',
      '48',
      '49',
      '50',
    ]);
    expect(listA).toHaveLength(25);
    expect([...listA, ...listB].map(Number).sort((x, y) => x - y)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(senate?.seats_per_district).toBeNull();
    expect(senate?.term_years?.value).toBe(4);
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect(house?.district_groups).toEqual([
      { group: 'A', districts: 'all', every: 2, first: 2024 },
    ]);
    expect(house?.term_years?.value).toBe(2);
    expect(house?.term_limit_terms?.value).toBe(4);
  });

  it('parties, federal offices and the common eligibility', () => {
    expect(fragment.template.parties_with_primaries).toEqual([
      'democratic',
      'libertarian',
      'republican',
    ]);
    expect(fragment.template.federal.us_house.schedule).toBe('mt_federal');
    expect(fragment.template.federal.us_senate.track_set).toBe('mt_partisan');
    expect(fragment.template.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', 'Mont. Const. art. IV, § 4'],
    ]);
  });
});
