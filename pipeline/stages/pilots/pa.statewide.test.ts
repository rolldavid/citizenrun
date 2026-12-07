// Pennsylvania's statewide family (D-950, D-951): its fragment checked alone and validated as a
// whole template with the family's rules part on Pennsylvania's legal holidays. Every expected
// value below is written by hand from the fragment and the cited sections, never computed by the
// code under test. The test asserts only on this family's offices.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paHolidays } from '@citizenrun/rules/states/pa/holidays';
import { paStatewidePart } from '@citizenrun/rules/states/pa/statewide';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'statewide.yaml');

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['pa_local_odd', 'pa_state_general', 'pa_state_primary'],
  trackSets: ['pa_nonpartisan', 'pa_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'PA',
  holidays: paHolidays,
  parts: [paStatewidePart, stubSections],
});

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('PA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'PA' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const fragment = await fragmentTemplateForTest(FRAGMENT);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'PA',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of [
      'statewide',
      'legislature',
      'federal',
      'calendar_pages',
      'parties_with_primaries',
    ]) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('the statewide offices of the constitution and the retirement code', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // Pa. Const. art. IV, §§ 1 to 4.1 and 18; 24 Pa.C.S. § 8501(a). The Secretary of the
    // Commonwealth, the utility commissioners and the department heads are appointed.
    expect(
      statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value,
        entry.term_years?.value,
        entry.term_limit_terms?.value ?? null,
        entry.stagger.map((group) => `${String(group.first)}+${String(group.every)}`).join(),
        entry.schedule,
        entry.track_set,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 4, 2, '2022+4', 'pa_primary_general', 'pa_partisan', null],
      [
        'lieutenant-governor',
        'statewide-executive-other',
        1,
        4,
        null,
        '2022+4',
        'pa_primary_general',
        'pa_partisan',
        null,
      ],
      [
        'attorney-general',
        'attorney-general',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        null,
      ],
      [
        'auditor-general',
        'statewide-executive-other',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        'Q7163652',
      ],
      [
        'state-treasurer',
        'state-treasurer',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        'Q7164215',
      ],
      [
        'psers-professional-members',
        'pension-board',
        3,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
      [
        'psers-annuitant-member',
        'pension-board',
        1,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
      [
        'psers-nonprofessional-member',
        'pension-board',
        1,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
    ]);
  });

  it('both chambers follow the constitution', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Art. II, § 3: four-year Senate and two-year House terms; Schedule No. 1, § 4: the
    // odd-numbered Senate districts were first elected for four years in 1876 (so in years
    // divisible by four), the even-numbered ones two years later.
    expect(
      legislature.map((chamber) => [
        chamber.office_type,
        chamber.term_years?.value,
        chamber.seats_per_district,
        chamber.district_groups.map(
          (group) =>
            `${group.group}:${String(group.districts)}:${String(group.first)}+${String(group.every)}`,
        ),
        chamber.eligibility.map((item) => `${item.kind} ${item.value}`)[0],
      ]),
    ).toEqual([
      ['state-senate', 4, null, ['A:odd:2024+4', 'B:even:2022+4'], 'min_age 25'],
      ['state-house', 2, null, ['A:all:2022+2'], 'min_age 21'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(paStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(paStatewidePart.trackSets));
    for (const id of [...paStatewidePart.schedules, ...paStatewidePart.trackSets]) {
      expect(id).toMatch(/^pa_/);
    }
  });
});
