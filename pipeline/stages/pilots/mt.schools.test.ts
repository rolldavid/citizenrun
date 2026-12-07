// Montana's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, and its entries read against MCA 20-3-341, 20-6-201,
// 20-3-201, 20-3-202 and 20-15-204, and expanded over the captured units of Flathead County (the
// county, Kalispell Public Schools, Somers Elementary School District and Flathead Valley Community
// College) and Beaverhead County High School District. Only this family's entries are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtSchoolsPart } from '@citizenrun/rules/states/mt/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt', 'schools');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const KALISPELL_SCHOOLS = 'census:139009'; // 03 - ELEMENTARY AND SECONDARY
const SOMERS = 'census:117292'; // 01 - ELEMENTARY ONLY
const FLATHEAD_COLLEGE = 'census:139011'; // 04 - POST-SECONDARY
const BEAVERHEAD_HIGH_SCHOOL = 'census:108225'; // 02 - SECONDARY ONLY
const FLATHEAD_COUNTY = 'census:169412';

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
    state: 'MT',
    holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
    parts: [mtSchoolsPart, stubbedSectionsPart(template, mtSchoolsPart)],
  });
}

type OwnEntry = {
  readonly key: string;
  readonly office_type: string;
  readonly applies_to: {
    readonly population_min: number | null;
    readonly population_max: number | null;
  } | null;
  readonly seats: { readonly count: { readonly value: number } | null };
  readonly schedule: string;
  readonly track_set: string;
  readonly placeholder?: true;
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
  tmp = await mkdtemp(join(tmpdir(), 'mt-schools-'));
  const templatePath = join(tmp, 'mt.yaml');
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

describe('MT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const offices = [
      ...(await own()).government_types.flatMap((type) => type.offices),
      ...fragment.template.statewide,
    ];
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...mtSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...mtSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template merges with the part', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value, type.offices.length]),
    ).toEqual([
      ['school-district', ['01 - ELEMENTARY ONLY', '03 - ELEMENTARY AND SECONDARY'], true, 4],
      ['high-school-district', ['02 - SECONDARY ONLY'], true, 0],
      ['community-college-district', ['04 - POST-SECONDARY'], true, 1],
    ]);
    const rules = composed(fragment.template);
    for (const id of mtSchoolsPart.schedules) {
      expect(rules.schedules).toContain(id);
    }
    for (const id of mtSchoolsPart.trackSets) {
      expect(rules.trackSets).toContain(id);
    }
  });

  it('a district board follows its class (20-3-341, 20-6-201)', async () => {
    const [district] = (await own()).government_types;
    expect(
      district?.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.population_min ?? null,
        o.applies_to?.population_max ?? null,
        o.seats.count?.value ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      ['first-class-school-board', 'school-board', 6500, null, 7, false],
      ['second-class-school-board', 'school-board', 1000, 6499, 5, false],
      ['third-class-school-board', 'school-board', null, 999, 3, false],
      // A district whose population the listing lacks gets the board with no seat count.
      ['school-board', 'school-board', null, null, null, true],
    ]);
  });

  it('the county superintendent is an extension entry of the county type', async () => {
    const county = (await own()).government_types.find((type) => type.key === 'county');
    expect(county?.kind).toBeUndefined();
    expect(county?.offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      [
        'county-superintendent-of-schools',
        'school-superintendent',
        'mt_school_partisan',
        'mt_school_partisan',
      ],
    ]);
    const merged = fragment.template.government_types.find((type) => type.key === 'county');
    expect(merged?.offices.map((o) => o.key)).toContain('county-superintendent-of-schools');
  });

  it('the trustee and superintendent schedules give their elections', () => {
    const rules = composed(fragment.template);
    const office = {
      state: 'MT',
      templateKey: 'first-class-school-board',
      officeTypeId: 'school-board',
      jurisdictionKind: 'school_district',
      countyGeoid: null,
      partisan: false,
      schedule: 'mt_school_trustee',
      trackSet: 'mt_school_trustee',
      staggerGroup: null,
      termYears: 3,
      payAnnualCents: 0,
      population: null,
      derivedCycle: null,
    } as const;
    // The first Tuesday after the first Monday in May (20-20-105(1)).
    expect(rules.contests({ office, year: 2027 }).map((c) => c.date)).toEqual(['2027-05-04']);
    expect(
      rules
        .contests({
          office: { ...office, schedule: 'mt_school_partisan', jurisdictionKind: 'county' },
          year: 2026,
        })
        .map((c) => [c.date, c.kind]),
    ).toEqual([
      ['2026-06-02', 'primary'],
      ['2026-06-02', 'primary'],
      ['2026-06-02', 'primary'],
      ['2026-11-03', 'general'],
    ]);
  });
  it('the Superintendent of Public Instruction is a statewide entry with its official roster', () => {
    // Mont. Const. art. VI, § 1: elected with the governor for four years; no Wikidata position,
    // so its holders come from the Office of Public Instruction's page (D-965).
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
        'mt_school_partisan',
        'mt_school_partisan',
        null,
        'https://opi.mt.gov/Superintendent/Office/index',
        [{ group: 'A', seats: 1, every: 4, first: 2028 }],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The listing gives no school district a population, so no class entry applies: each
    // elementary or K-12 district gets the placeholder entry's board (08 section 5.6 rule 2).
    expect(unitOffices(KALISPELL_SCHOOLS)).toEqual([
      [
        'Kalispell Public Schools Board of Trustees',
        'school-board',
        1,
        true,
        'county_approx:census:139009',
      ],
    ]);
    expect(unitOffices(SOMERS)).toEqual([
      [
        'Somers Elementary School District Board of Trustees',
        'school-board',
        1,
        true,
        'tiger:elsd:3000002',
      ],
    ]);
    // A high school district has no entry (its added trustees are counted per district,
    // 20-3-352): PIPE-expand step 3's placeholder.
    expect(unitOffices(BEAVERHEAD_HIGH_SCHOOL)).toEqual([
      ['Beaverhead County High School District', 'school-board', 1, true, 'tiger:scsd:3003090'],
    ]);
    // A community college district: seven trustees at large (20-15-204(3)).
    expect(unitOffices(FLATHEAD_COLLEGE)).toEqual([
      [
        'Flathead Valley Cmnty College Board of Trustees',
        'community-college-board',
        7,
        false,
        'county_approx:census:139011',
      ],
    ]);
    expect(unitOffices(FLATHEAD_COUNTY)).toEqual([
      [
        'Flathead County Superintendent of Schools',
        'school-superintendent',
        1,
        false,
        'tiger:county:30029',
      ],
    ]);
    expect(unitOffices('state:MT')).toEqual([
      ['Superintendent of Public Instruction', 'state-education-board', 1, false, 'tiger:state:30'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The regular school election on the first
    // Tuesday after the first Monday in May (20-20-105(1)); from 2025 HB 406 the declaration opens
    // 145 days and closes 85 days before it, and the write-in is due by 5 p.m. on the 65th day,
    // moved off a Sunday to the Monday (1-1-307).
    const trustees = [
      [
        '2026-05-05',
        'general',
        null,
        ['nonpartisan', '2025-12-11', '2026-02-09', null, null],
        ['write_in', null, '2026-03-02', '17:00', null],
      ],
      [
        '2027-05-04',
        'general',
        null,
        ['nonpartisan', '2026-12-10', '2027-02-08', null, null],
        ['write_in', null, '2027-03-01', '17:00', null],
      ],
      [
        '2028-05-02',
        'general',
        null,
        ['nonpartisan', '2027-12-09', '2028-02-07', null, null],
        ['write_in', null, '2028-02-28', '17:00', null],
      ],
      [
        '2029-05-08',
        'general',
        null,
        ['nonpartisan', '2028-12-14', '2029-02-12', null, null],
        ['write_in', null, '2029-03-05', '17:00', null],
      ],
    ];
    expect(elections(KALISPELL_SCHOOLS)).toEqual(trustees);
    expect(elections(SOMERS)).toEqual(trustees);
    // The college's seven seats serve three years, a third or so up each year with no cited
    // stagger, and the high school district's placeholder has no schedule: no year is known.
    expect(elections(FLATHEAD_COLLEGE)).toEqual([]);
    expect(elections(BEAVERHEAD_HIGH_SCHOOL)).toEqual([]);
    // The county superintendent in 2026 (group A from 2026, every 4 years): the three parties'
    // primaries on 2 June and the general on 3 November.
    const primary2026 = (party: string) => [
      '2026-06-02',
      'primary',
      party,
      ['party_primary', '2026-02-17', '2026-03-04', '17:00', null],
      ['write_in', null, '2026-03-04', '17:00', null],
    ];
    expect(elections(FLATHEAD_COUNTY)).toEqual([
      primary2026('democratic'),
      primary2026('libertarian'),
      primary2026('republican'),
      [
        '2026-11-03',
        'general',
        null,
        ['independent', null, '2026-06-01', null, '2026-05-26'],
        ['write_in', null, '2026-08-05', '17:00', null],
      ],
    ]);
  });
});
