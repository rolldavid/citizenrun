// Colorado's statewide family (D-950, D-951): its fragment checked alone and validated with the
// family's rules part. Every expected value is written by hand from the fragment and the cited
// sections, never computed by the code under test. The test asserts only on this family's entries.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coHolidays } from '@citizenrun/rules/states/co/holidays';
import { coStatewidePart } from '@citizenrun/rules/states/co/statewide';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'statewide.yaml');

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['co_county_general', 'co_local_odd', 'co_state_primary'],
  trackSets: ['co_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'CO',
  holidays: coHolidays,
  parts: [coStatewidePart, stubSections],
});

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
});

describe('CO statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'CO' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CO',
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
      [...new Set([...coStatewidePart.schedules, ...coStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide entries are the five executive officers and the PERA trustees', () => {
    // Colo. Const. art. IV, sec. 1(1); C.R.S. 24-51-203(1)(b) to (f) and (h).
    expect(
      fragment.template.statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value ?? null,
        entry.schedule,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 'co_state_executive'],
      ['lieutenant-governor', 'statewide-executive-other', 1, 'co_state_executive'],
      ['secretary-of-state', 'secretary-of-state', 1, 'co_state_executive'],
      ['attorney-general', 'attorney-general', 1, 'co_state_executive'],
      ['state-treasurer', 'state-treasurer', 1, 'co_state_executive'],
      ['pera-trustee-state-division', 'pension-board', 3, 'co_pension_board'],
      ['pera-trustee-school-division', 'pension-board', 4, 'co_pension_board'],
      ['pera-trustee-local-government-division', 'pension-board', 1, 'co_pension_board'],
      ['pera-trustee-judicial-division', 'pension-board', 1, 'co_pension_board'],
      ['pera-trustee-retiree', 'pension-board', 2, 'co_pension_board'],
      ['pera-trustee-denver-public-schools', 'pension-board', 1, 'co_pension_board'],
    ]);
    // The twelve member-elected seats of the sixteen trustees.
    const trustees = fragment.template.statewide.filter((e) => e.office_type === 'pension-board');
    expect(trustees.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(12);
  });

  it('the senate groups name every district once', () => {
    // Colo. Const. art. V, sec. 45: 35 senators; the Secretary of State's 2026 offices up for
    // election list the four-year seats of group A.
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      [
        'A',
        [
          '1',
          '3',
          '4',
          '7',
          '8',
          '9',
          '11',
          '15',
          '20',
          '22',
          '24',
          '25',
          '27',
          '30',
          '32',
          '34',
          '35',
        ],
        4,
        2026,
      ],
      [
        'B',
        [
          '2',
          '5',
          '6',
          '10',
          '12',
          '13',
          '14',
          '16',
          '17',
          '18',
          '19',
          '21',
          '23',
          '26',
          '28',
          '29',
          '31',
          '33',
        ],
        4,
        2024,
      ],
    ]);
    const all = (senate?.district_groups ?? []).flatMap((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(all.map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 35 }, (_, i) => i + 1),
    );
  });
});
