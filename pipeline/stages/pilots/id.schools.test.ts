// Idaho's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, and its entries read against Idaho Code 33-313, 33-501,
// 33-503 and 33-2106 and Const. art. IV, § 1, and expanded over the captured units of Ada, Canyon
// and Owyhee counties (Boise City Independent School District, Melba Joint School District 136,
// Pleasant Valley Elementary School District 364 and the College of Western Idaho). Only this
// family's entries are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { idSchoolsPart } from '@citizenrun/rules/states/id/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'schools');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BOISE_SCHOOLS = 'census:213003'; // 03 - ELEMENTARY AND SECONDARY, a charter district
const MELBA_SCHOOLS = 'census:116132'; // 03 - ELEMENTARY AND SECONDARY
const PLEASANT_VALLEY = 'census:116144'; // 01 - ELEMENTARY ONLY
const WESTERN_IDAHO_COLLEGE = 'census:221412'; // 04 - POST-SECONDARY

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

function composed(template: StateTemplate): StateRules {
  return composeStateRules({
    state: 'ID',
    holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
    parts: [idSchoolsPart, stubbedSectionsPart(template, idSchoolsPart)],
  });
}

type OwnEntry = {
  readonly key: string;
  readonly office_type: string;
  readonly applies_to: { readonly name_pattern: string | null } | null;
  readonly seats: {
    readonly arrangement: string;
    readonly count: { readonly value: number } | null;
    readonly district_count: { readonly value: number } | null;
    readonly label_pattern: string | null;
  };
  readonly schedule: string;
  readonly track_set: string;
  readonly elected_in_part?: { readonly value: true };
};

type OwnFragment = {
  readonly government_types: readonly {
    readonly key: string;
    readonly kind?: string;
    readonly school_levels?: readonly string[] | null;
    readonly offices: readonly OwnEntry[];
  }[];
};

async function own(): Promise<OwnFragment> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as OwnFragment;
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'id-schools-'));
  const templatePath = join(tmp, 'id.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(key: string) {
  const [office] = officesOf(run, key);
  if (office === undefined) {
    throw new Error(`no office of ${key}`);
  }
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [
      t.track,
      t.opens_on,
      t.closes_on,
      t.closes_time,
      t.petition_due,
    ]),
  ]);
}

describe('ID school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'ID' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const offices = [
      ...(await own()).government_types.flatMap((type) => type.offices),
      ...fragment.template.statewide,
    ];
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...idSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...idSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template merges with the part', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value, type.offices.length]),
    ).toEqual([
      ['elementary-school-district', ['01 - ELEMENTARY ONLY'], true, 1],
      ['school-district', ['03 - ELEMENTARY AND SECONDARY'], true, 1],
      ['community-college-district', ['04 - POST-SECONDARY'], true, 1],
    ]);
    const rules = composed(fragment.template);
    for (const id of idSchoolsPart.schedules) {
      expect(rules.schedules).toContain(id);
    }
    for (const id of idSchoolsPart.trackSets) {
      expect(rules.trackSets).toContain(id);
    }
  });

  it('trustees sit by zone (33-313, 33-501)', async () => {
    expect(
      (await own()).government_types.map((type) =>
        type.offices.map((o) => [
          type.key,
          o.key,
          o.office_type,
          o.seats.arrangement,
          o.seats.count?.value ?? null,
          o.seats.district_count?.value ?? null,
          o.seats.label_pattern,
          o.applies_to?.name_pattern ?? null,
          o.elected_in_part?.value ?? false,
        ]),
      ),
    ).toEqual([
      [
        [
          'elementary-school-district',
          'elementary-school-board',
          'school-board',
          'by_district',
          null,
          3,
          'Zone {n}',
          null,
          false,
        ],
      ],
      [
        [
          'school-district',
          'school-board',
          'school-board',
          'by_district',
          null,
          5,
          'Zone {n}',
          '^(?!Boise City Independent School District).*$',
          false,
        ],
      ],
      // Every elector votes for each zone's trustee (33-2106(4)): one at-large body of five,
      // elected in part each even year (D-993 item 1).
      [
        [
          'community-college-district',
          'community-college-trustees',
          'community-college-board',
          'at_large',
          5,
          null,
          null,
          null,
          true,
        ],
      ],
    ]);
  });

  it('the Superintendent of Public Instruction is a statewide entry with its official roster', () => {
    // Const. art. IV, § 1: an executive officer elected for four years; Wikidata has no position
    // item for the office, so its holders come from the Department of Education's page (D-965).
    expect(
      fragment.template.statewide.map((e) => [
        e.key,
        e.office_type,
        e.schedule,
        e.track_set,
        e.wikidata_position,
        e.roster_url,
        e.stagger,
      ]),
    ).toEqual([
      [
        'superintendent-of-public-instruction',
        'state-education-board',
        'id_school_partisan',
        'id_school_partisan',
        null,
        'https://www.sde.idaho.gov/about-us/superintendent/',
        [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Each zone is a district of its own that falls back to the unit's area until its zones are
    // drawn (PIPE-expand step 3).
    const zones = (name: string, count: number, unit: string) =>
      Array.from({ length: count }, (_, i) => [
        `${name} Board of Trustees, Zone ${String(i + 1)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${unit}:zone-${String(i + 1)}`,
      ]);
    // A K-12 district: five trustees by zone (33-501(1)).
    expect(unitOffices(MELBA_SCHOOLS)).toEqual(
      zones('Melba Joint School District 136', 5, MELBA_SCHOOLS),
    );
    // An elementary district: three trustees by zone (33-313(1)).
    expect(unitOffices(PLEASANT_VALLEY)).toEqual(
      zones('Pleasant Valley Elementary School District 364', 3, PLEASANT_VALLEY),
    );
    // Boise's charter board is not read: PIPE-expand step 3's placeholder, decided for the unit.
    expect(unitOffices(BOISE_SCHOOLS)).toEqual([
      ['Boise City Independent School District 1', 'school-board', 1, true, 'tiger:unsd:1600360'],
    ]);
    // A community college district: five trustees at large (33-2106(1)).
    expect(unitOffices(WESTERN_IDAHO_COLLEGE)).toEqual([
      [
        'College of Western Idaho Board of Trustees',
        'community-college-board',
        5,
        false,
        'county_approx:census:221412',
      ],
    ]);
    expect(unitOffices('state:ID')).toEqual([
      ['Superintendent of Public Instruction', 'state-education-board', 1, false, 'tiger:state:16'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. A zone trustee serves four years and the
    // board's zones are up in turn with no stated split, so no zone's year is known (D-923).
    expect(elections(MELBA_SCHOOLS)).toEqual([]);
    expect(elections(PLEASANT_VALLEY)).toEqual([]);
    expect(elections(BOISE_SCHOOLS)).toEqual([]);
    // The college's board is elected in part each even November (D-993 item 1): 3 November 2026
    // and 7 November 2028, the petition from the twelfth Monday to the tenth Friday before, the
    // write-in by the ninth Friday.
    expect(elections(WESTERN_IDAHO_COLLEGE)).toEqual([
      [
        '2026-11-03',
        'general',
        null,
        ['nonpartisan', '2026-08-17', '2026-08-28', '17:00', '2026-08-28'],
        ['write_in', null, '2026-09-04', '17:00', null],
      ],
      [
        '2028-11-07',
        'general',
        null,
        ['nonpartisan', '2028-08-21', '2028-09-01', '17:00', '2028-09-01'],
        ['write_in', null, '2028-09-08', '17:00', null],
      ],
    ]);
    // The superintendent in 2026 (group A from 2026, every 4 years): the Democratic and Republican
    // primaries on 19 May and the general on 3 November.
    const primary2026 = (party: string) => [
      '2026-05-19',
      'primary',
      party,
      ['party_primary', '2026-02-23', '2026-02-27', '17:00', null],
      ['write_in', null, '2026-03-06', '17:00', null],
    ];
    expect(elections('state:ID')).toEqual([
      primary2026('democratic'),
      primary2026('republican'),
      [
        '2026-11-03',
        'general',
        null,
        ['independent', '2026-02-23', '2026-02-27', '17:00', '2026-02-27'],
        ['write_in', null, '2026-03-06', '17:00', null],
      ],
    ]);
  });
});
