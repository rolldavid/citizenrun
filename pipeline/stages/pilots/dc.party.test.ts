// The District of Columbia's party family (D-950, D-951) checked as its own fragment, before the
// state's folder has state.yaml: the fragment checked alone, merged and validated with the family's
// rules part. Every expected value is written by hand from data/templates/dc/party.yaml.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcPartyPart } from '@citizenrun/rules/states/dc/party';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'party.yaml');
const PARTY_KEYS = ['democratic-committee-member', 'republican-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature
 * and the federal block), which the part does not export: a stand-in part gives them no contest and
 * no track, so the merged fragment validates and expands with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [...legislature, federal.us_house, federal.us_senate];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      dcPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      dcPartyPart.trackSets,
    ),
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
    holidays: (year) => ({ state: 'DC', year, holidays: [] }),
    parts: [dcPartyPart, stubPart(fragment)],
  });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

function entry(key: string): OfficeEntry {
  return only(fragment.template.party_committee.offices.filter((office) => office.key === key));
}

describe('District of Columbia party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'DC' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'DC',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['democratic-committee-member', 'dc_party_democratic_committee', 'dc_party_primary'],
      ['republican-committee-member', 'dc_party_republican_committee', 'dc_party_primary'],
    ]);
    for (const id of [...dcPartyPart.schedules, ...dcPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it("each party's committee is chosen on its primary ballot at the party's request", () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('D.C. Code § 1-1001.10(a)(1)');
    expect(committee.unit).toBe('ward');
    expect(committee.seats_rule.citation).toBe('D.C. Code § 1-1001.08(l)(1)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // Each party's plan sets its seats for each election: the entries count none (5.6 rule 2) and
    // each is narrowed to its own party's jurisdictions, which elect in different years.
    expect(entry('democratic-committee-member').applies_to?.name_pattern).toBe(
      '^.* Democratic Party$',
    );
    expect(entry('republican-committee-member').applies_to?.name_pattern).toBe(
      '^.* Republican Party$',
    );
    for (const key of PARTY_KEYS) {
      const office = entry(key);
      expect(office.placeholder).toBe(true);
      expect([
        office.seats.arrangement,
        office.seats.count,
        office.seats.district_count,
        office.seats.label_pattern,
        office.body_size,
        office.stagger,
        office.term_years,
      ]).toEqual(['at_large', null, null, null, null, [], null]);
      expect(office.office_type).toBe('party-committee');
      expect(office.partisan?.value).toBe(true);
    }
  });
});
