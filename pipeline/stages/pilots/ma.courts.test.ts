// Massachusetts's courts family (D-950): its fragment checked alone and merged with the fixture
// template's sections, with the family's part. The voters elect no judge in Massachusetts, so the
// fragment holds no office, county set or calendar page, writes no government type, statewide entry
// or special-district block, and has no unit of its own to save (PIPE-state-pilots).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import { maCourtsPart } from '@citizenrun/rules/states/ma/courts';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { loadPilotUnits, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'courts.yaml');
const COURT_TYPES = FAMILY_OFFICE_TYPES.courts;

/** The federal holidays, as a family other than the statewide one is run (D-950). */
const holidays = (year: number) => ({ state: 'MA', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the chambers and
 * the federal block), which the part does not export: a stand-in part gives them no contest and no
 * track, so the merged fragment validates with the part.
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
    state: 'MA',
    holidays,
    parts: [maCourtsPart, stubPart(fragment)],
  });
});

describe('Massachusetts courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'MA' })).toEqual({ ok: true });
    // The fragment is its header alone: no court office, county set or calendar page.
    expect(parseYaml(text)).toEqual({ schema_version: 1, state: 'MA' });
    const validated = validateTemplateText(fragment.text, {
      state: 'MA',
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
    expect(maCourtsPart.schedules).toEqual([]);
    expect(maCourtsPart.trackSets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // The fragment writes no unit kind, so no unit of Massachusetts gets a court office from it: the merged
    // template holds no office of a court type in any section and no court county set, and the part
    // gives no contest, track or run plan to a court office type.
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

// The statute pass (D-942): all judicial officers are nominated and appointed by the governor with
// the council's advice and consent (Mass. Const. Pt. 2, c. 2, § 1, art. 9) and hold office during
// good behavior until retired at seventy (amend. art. 98), so no judge is elected and none stands for
// retention at an election. A trial court on its county union, a court of one county and a court
// entry's term start have no subject in Massachusetts; this block checks that the merged template
// and its expansion hold none of them, and no retention contest.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ma');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma');
/** The families with saved units, as the state's test names them. */
const SAVED_FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'party',
] as const;
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

describe('Massachusetts statute pass, court', () => {
  let merged: StateTemplate;
  const statuteRuns: PilotRun[] = [];

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'MA',
      officeTypeIds,
      powerIds,
      rules: maRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = result.template;
    for (const name of SAVED_FAMILIES) {
      statuteRuns.push(
        await runPilotExpansion({
          templatePath: TEMPLATE,
          rules: maRules,
          units: await loadPilotUnits(join(FIXTURE, name)),
          today: TODAY,
          now: NOW,
        }),
      );
    }
  }, 240_000);

  it('no court office of Massachusetts sits on a county union, a county or a term start', () => {
    // No entry of a court type in any section of the merged template: no statewide judge on a
    // county union, no court of one county on a government type, and so no court term start.
    const courtEntries = [
      ...merged.legislature,
      ...templateOfficeEntries(merged).map(({ entry }) => entry),
    ].filter((e) => COURT_TYPES.includes(e.office_type));
    expect(courtEntries).toEqual([]);
    // No county set is the union of a judicial district: no set of the merged template is a court's,
    // and no statewide entry on a county union is of a court type.
    expect(merged.county_sets.filter((set) => set.id.startsWith('court-'))).toEqual([]);
    expect(
      merged.statewide.filter((e) => e.district !== null && COURT_TYPES.includes(e.office_type)),
    ).toEqual([]);
  });

  it('the expansion writes no judge and no retention contest', () => {
    expect(statuteRuns).toHaveLength(SAVED_FAMILIES.length);
    // The saved units do expand: the absence below is not an empty run.
    expect(statuteRuns.reduce((sum, run) => sum + run.expand.offices.length, 0)).toBeGreaterThan(0);
    for (const run of statuteRuns) {
      expect(run.expand.offices.filter((o) => COURT_TYPES.includes(o.office_type_id))).toEqual([]);
      expect(run.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
    }
  });
});
