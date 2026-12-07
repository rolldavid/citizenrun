// The District of Columbia's statewide family (D-950, D-951; 08 section 5.6 rule 11): its fragment
// checked alone and validated, merged with the fixture sections, against the family's rules part on
// the District's legal holidays. Every expected value below is written by hand from the fragment and
// the cited sections, never computed by the code under test. The test asserts only on this family's
// entries.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcHolidays } from '@citizenrun/rules/states/dc/holidays';
import { dcStatewidePart } from '@citizenrun/rules/states/dc/statewide';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { STATES_WITHOUT_SLDL, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'statewide.yaml');

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a county and a
 * township type, a court and the party committee) that the part does not export, answered with no
 * contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: [
    'dc_county_general',
    'dc_local_odd',
    'dc_retention',
    'dc_state_general',
    'dc_state_primary',
  ],
  trackSets: ['dc_nonpartisan', 'dc_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'DC',
  holidays: dcHolidays,
  parts: [dcStatewidePart, stubSections],
});

/**
 * The schedules the part exports for held `statewide` entries: the shadow delegation, held under
 * 08 section 5.6 rule 4 (Wikidata has no position item for it or its body), and the Mayor, whose
 * type no fragment may carry as a `statewide` entry; the held entries in the family records name
 * them.
 */
const HELD_SCHEDULES = ['dc_mayor', 'dc_shadow', 'dc_shadow_representative'];

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
}, 120_000);

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('DC statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'DC' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DC',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    // The District has no lower chamber in TIGER (validator rule 9): one state-senate chamber, the
    // Council's eight ward seats, whose district groups name only the wards 1 to 8 that stage 2
    // labels from the SLDU layer.
    expect(STATES_WITHOUT_SLDL).toContain('DC');
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    expect(legislature.map((chamber) => [chamber.office_type, chamber.title])).toEqual([
      ['state-senate', 'Council member, Ward {label}'],
    ]);
    const wards = legislature.flatMap((chamber) =>
      chamber.district_groups.flatMap((group) =>
        Array.isArray(group.districts) ? group.districts : [],
      ),
    );
    expect([...wards].sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    // The Chairman and the at-large members (state-senate), the Attorney General and the Retirement
    // Board's member-elected trustees. The Mayor is the municipal family's office type, the
    // at-large State Board of Education member the schools family's.
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(
      statewide.map((entry) => [entry.key, entry.office_type, entry.seats.count?.value]),
    ).toEqual([
      ['council-chair', 'state-senate', 1],
      ['council-at-large', 'state-senate', 4],
      ['attorney-general', 'attorney-general', 1],
      ['retirement-board-elected-trustees', 'pension-board', 6],
    ]);
    // The at-large seats: two each even year (D.C. Code § 1-204.01(b)(1); validator rule 4).
    const atLarge = statewide.find((entry) => entry.key === 'council-at-large');
    expect(atLarge?.stagger.map((g) => [g.group, g.seats, g.first, g.every])).toEqual([
      ['A', 2, 2024, 4],
      ['B', 2, 2026, 4],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set([...entries.map((e) => e.schedule), ...HELD_SCHEDULES])).toEqual(
      new Set(dcStatewidePart.schedules),
    );
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(dcStatewidePart.trackSets));
    for (const id of [...dcStatewidePart.schedules, ...dcStatewidePart.trackSets]) {
      expect(id).toMatch(/^dc_/);
    }
  });

  it('no Senate contest', async () => {
    const own = await ownFragment();
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const senate = {
      state: 'DC',
      templateKey: 'us-senate',
      officeTypeId: 'us-senate',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: null,
      schedule: federal.us_senate.schedule,
      trackSet: federal.us_senate.track_set,
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    for (const year of [2024, 2026, 2030]) {
      expect(rules.contests({ office: senate, year })).toEqual([]);
    }
    expect(
      rules.filingTracks({
        office: senate,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  // The expansion over saved units (the state unit, its district and stage 2's refs) waits for a
  // capture of the District's stage 1 and stage 2 rows, which the pipeline home could not serve
  // when this family was built.
});
