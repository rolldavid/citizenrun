// Hawaii's statewide family (D-950, D-951): its fragment checked alone, and merged with the
// fixture template's smallest sections and validated with the family's rules part on Hawaii's
// state holidays. Every expected value below is written by hand from the fragment and the cited
// sections. The test asserts only on this family's entries.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiHolidays } from '@citizenrun/rules/states/hi/holidays';
import { hiStatewidePart } from '@citizenrun/rules/states/hi/statewide';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'statewide.yaml');

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a county and a
 * city type, special districts and the party committee) that the part does not export, answered
 * with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: [
    'hi_county_general',
    'hi_local_odd',
    'hi_retention',
    'hi_state_general',
    'hi_state_primary',
  ],
  trackSets: ['hi_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'HI',
  holidays: hiHolidays,
  parts: [hiStatewidePart, stubSections],
});

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
});

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('HI statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'HI' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'HI',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('statewide offices: the Governor, the Lieutenant Governor, the trustees', async () => {
    // Haw. Const. art. V, §§ 1 and 2; art. XII, § 5 (an island seat each for Oahu, Kauai, Maui,
    // Molokai and Hawaii); the at-large seats in the two groups the Office of Elections publishes;
    // the retirement system's member trustees. Every department head is appointed (art. V, § 6).
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.map((e) => [e.key, e.office_type, e.schedule, e.track_set])).toEqual([
      ['governor', 'governor', 'hi_primary_general', 'hi_partisan'],
      ['lieutenant-governor', 'statewide-executive-other', 'hi_primary_general', 'hi_partisan'],
      ['oha-trustee-hawaii-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-kauai-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-maui-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-molokai-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-oahu-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-at-large', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-at-large-2024', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['ers-member-trustee', 'pension-board', 'hi_pension_board', 'hi_pension_board'],
    ]);
    // Trustees by residency seat: each island seat has one seat and its island in eligibility,
    // not a district; the groups elect in 2022 and 2024, every four years.
    const trustees = statewide.filter((e) => e.key.startsWith('oha-trustee-'));
    expect(
      trustees.map((e) => [
        e.key,
        e.seats.count?.value,
        e.stagger.map((g) => `${String(g.seats)}/${String(g.first)}/${String(g.every)}`),
        e.eligibility.map((x) => x.value),
        e.district,
        e.partisan?.value,
      ]),
    ).toEqual([
      [
        'oha-trustee-hawaii-resident',
        1,
        ['1/2024/4'],
        ['a resident of the island of Hawaii'],
        null,
        false,
      ],
      [
        'oha-trustee-kauai-resident',
        1,
        ['1/2024/4'],
        ['a resident of the island of Kauai'],
        null,
        false,
      ],
      [
        'oha-trustee-maui-resident',
        1,
        ['1/2022/4'],
        ['a resident of the island of Maui'],
        null,
        false,
      ],
      [
        'oha-trustee-molokai-resident',
        1,
        ['1/2024/4'],
        ['a resident of the island of Molokai'],
        null,
        false,
      ],
      [
        'oha-trustee-oahu-resident',
        1,
        ['1/2022/4'],
        ['a resident of the island of Oahu'],
        null,
        false,
      ],
      ['oha-trustee-at-large', 3, ['3/2022/4'], [], null, false],
      ['oha-trustee-at-large-2024', 1, ['1/2024/4'], [], null, false],
    ]);
    // Holders: the Lieutenant Governor from Wikidata, the trustees from the board's roster.
    expect(statewide.map((e) => [e.key, e.wikidata_position, e.roster_url !== null])).toEqual([
      ['governor', null, false],
      ['lieutenant-governor', 'Q912560', false],
      ...trustees.map((e) => [e.key, null, true]),
      ['ers-member-trustee', null, true],
    ]);
  });

  it('the chambers and the Senate groups', async () => {
    // Haw. Const. art. III, §§ 2 to 4; art. IV, §§ 7 and 8: 25 senators in two groups (13 and 12
    // districts), 51 representatives every two years.
    const own = await ownFragment();
    const chambers = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const [senate, house] = chambers;
    expect(senate?.office_type).toBe('state-senate');
    expect(senate?.term_years).toBeNull();
    expect(senate?.schedule).toBe('hi_senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      ['A', ['2', '5', '8', '9', '10', '11', '13', '14', '15', '17', '20', '21', '25'], 2, 2022],
      ['B', ['1', '3', '4', '6', '7', '12', '16', '18', '19', '22', '23', '24'], 2, 2022],
    ]);
    const all = senate?.district_groups.flatMap((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(new Set(all).size).toBe(25);
    expect([house?.office_type, house?.term_years?.value, house?.schedule]).toEqual([
      'state-house',
      2,
      'hi_primary_general',
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(hiStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(hiStatewidePart.trackSets));
    for (const id of [...hiStatewidePart.schedules, ...hiStatewidePart.trackSets]) {
      expect(id).toMatch(/^hi_/);
    }
  });
});
