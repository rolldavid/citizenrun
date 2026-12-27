// South Carolina's school and education boards fragment (D-950, D-951): checked alone and expanded
// over saved units of Berkeley, Charleston and Greenville counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import { scSchoolsPart } from '@citizenrun/rules/states/sc/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'charleston-board-of-trustees',
  'berkeley-board-of-education',
  'berkeley-board-of-education-at-large',
  'clarendon-board-of-trustees',
  'state-superintendent-of-education',
]);

const STATE = 'state:SC';
const CHARLESTON = 'census:118585'; // Charleston County School District (Charleston)
const BERKELEY = 'census:182728'; // Berkeley County School District (Berkeley)
const GREENVILLE = 'census:210917'; // Greenville County School District (Greenville): no entry

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let rules: StateRules;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'sc-schools-'));
  const templatePath = join(scratch, 'sc.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'SC',
    holidays: (year) => ({ state: 'SC', year, holidays: federalHolidays(year) }),
    parts: [scSchoolsPart, stubbedSectionsPart(fragment.template, scSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function boards(jurisdiction: string, body: string, count: number) {
  return Array.from(
    { length: count },
    (_, i) =>
      ['school-board', `${jurisdiction} ${body}, District ${String(i + 1)}`, 1, false] as const,
  );
}

describe('SC school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'SC' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...scSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...scSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels]),
    ).toEqual([['school-district', true, ['03 - ELEMENTARY AND SECONDARY']]]);
  });

  it('a school district with a read act: Charleston', () => {
    // Nine members, one from each of nine single-member election districts (Act 182 of 2020).
    expect(own(CHARLESTON)).toEqual(
      boards('Charleston County School District', 'Board of Trustees', 9),
    );
    const district1 = officeTitled(
      'Charleston County School District Board of Trustees, District 1',
    );
    expect(district1.term_years).toBe(4);
    expect(district1.body_size).toBe(9);
    expect(district1.partisan).toBe(false);
    expect(district1.pay_annual_cents).toBeNull();
  });

  it('a school district with a read act: Berkeley', () => {
    // Eight members from single-member districts and one at large (Act 251 of 2022).
    expect(own(BERKELEY)).toEqual(
      [
        ...boards('Berkeley County School District', 'Board of Education', 8),
        ['school-board', 'Berkeley County School District Board of Education, At Large', 1, false],
      ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    );
    const atLarge = officeTitled('Berkeley County School District Board of Education, At Large');
    expect(atLarge.term_years).toBe(4);
    expect(atLarge.partisan).toBe(false);
  });

  it('a school district without a read act gets its unit placeholder', () => {
    // Greenville's districts are numbered 17 to 28 (Act 257 of 2022), which no label pattern
    // writes: no entry, so PIPE-expand step 3's placeholder, with no election.
    expect(own(GREENVILLE)).toEqual([
      ['school-board', 'Greenville County School District', 1, true],
    ]);
    const office = officeTitled('Greenville County School District');
    expect(office.partisan).toBeNull();
    expect(electionsOf(run, office.slug)).toEqual([]);
  });

  it('the superintendent is a statewide office', () => {
    expect(own(STATE)).toEqual([
      ['state-education-board', 'State Superintendent of Education', 1, false],
    ]);
    const office = officeTitled('State Superintendent of Education');
    expect(office.term_years).toBe(4);
    expect(office.partisan).toBe(true);
  });

  it('elections follow the schedules', () => {
    // The superintendent: group A of 2026 and every four years (S.C. Const. art. VI, § 7), with the
    // June primaries of both parties, their runoffs two weeks later and the November general.
    const superintendent = officeTitled('State Superintendent of Education');
    expect(
      electionsOf(run, superintendent.slug).map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([
      ['2026-06-09', 'primary', 'democratic'],
      ['2026-06-09', 'primary', 'republican'],
      ['2026-06-23', 'primary_runoff', 'democratic'],
      ['2026-06-23', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-06-11', 'primary', 'democratic'],
      ['2030-06-11', 'primary', 'republican'],
      ['2030-06-25', 'primary_runoff', 'democratic'],
      ['2030-06-25', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // Berkeley's at-large member: 2024 and every four years, so 7 November 2028.
    const atLarge = officeTitled('Berkeley County School District Board of Education, At Large');
    expect(electionsOf(run, atLarge.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2028-11-07', 'general', null],
    ]);
    // Members by district: the act gives each district's years, which no by-district entry can
    // carry, so no year is written (D-923).
    for (const title of [
      'Charleston County School District Board of Trustees, District 1',
      'Charleston County School District Board of Trustees, District 2',
      'Berkeley County School District Board of Education, District 1',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });

  it('the 2028 at-large statement is due by noon on 15 August', () => {
    const atLarge = officeTitled('Berkeley County School District Board of Education, At Large');
    const [general] = electionsOf(run, atLarge.slug);
    expect(general).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === general?.source_key);
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file]),
    ).toEqual([
      [
        'nonpartisan',
        null,
        '2028-08-15',
        '12:00',
        'the authority responsible by law for conducting the election',
      ],
    ]);
  });

  it('no judge, regent or community college board office', () => {
    const types = new Set(run.expand.offices.map((o) => o.office_type_id));
    for (const type of ['university-regent', 'community-college-board', 'school-superintendent']) {
      expect(types.has(type), type).toBe(false);
    }
  });
});

// The statute pass (D-942): the merged template, data/templates/sc/ composed from every family's
// fragment, expanded with the registered module over this family's saved units. Every expected
// value is written by hand from the fragment and the cited sections.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sc');
const TRUSTEES = 'https://www.scstatehouse.gov/code/t59c019.php';
const SUPERINTENDENT = 'https://www.scstatehouse.gov/code/t59c003.php';

type PowerRow = readonly [string, number, string | null, string | null];

/** A school district board's powers: S.C. Code § 59-19-90(7) and (2). */
const BOARD_POWERS: readonly PowerRow[] = [
  [
    'school-governance',
    3,
    TRUSTEES,
    'Manage and control local educational interests of its district, with the exclusive authority to operate or not to operate any public school or schools',
  ],
  [
    'public-employee-bargaining',
    2,
    TRUSTEES,
    'Employ teachers from those having certificates from the State Board of Education, fix their salaries and discharge them when good and sufficient reasons for so doing present themselves, subject to the supervision of the county board of education.',
  ],
];

/** The State Superintendent of Education's power: S.C. Code § 59-3-30(2). */
const SUPERINTENDENT_POWERS: readonly PowerRow[] = [
  [
    'state-education-policy',
    2,
    SUPERINTENDENT,
    'Have general supervision over and management of all public school funds provided by the State and Federal Governments.',
  ],
];

/** One office of each of the family's four entries, with the entry's powers. */
const STATUTE_OFFICES: readonly (readonly [string, string, readonly PowerRow[]])[] = [
  [
    'charleston-board-of-trustees',
    'Charleston County School District Board of Trustees, District 1',
    BOARD_POWERS,
  ],
  [
    'berkeley-board-of-education',
    'Berkeley County School District Board of Education, District 1',
    BOARD_POWERS,
  ],
  [
    'berkeley-board-of-education-at-large',
    'Berkeley County School District Board of Education, At Large',
    BOARD_POWERS,
  ],
  ['state-superintendent-of-education', 'State Superintendent of Education', SUPERINTENDENT_POWERS],
];

function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

describe('South Carolina statute pass, school', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: scRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return office;
  }

  function mergedEntry(key: string) {
    const entry = templateOfficeEntries(merged.template.template).find(
      (e) => e.entry.key === key,
    )?.entry;
    if (entry === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return entry;
  }

  function powerRows(slug: string): PowerRow[] {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPowerId);
  }

  it('statute powers carry their quotes', () => {
    for (const [key, title, expected] of STATUTE_OFFICES) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.quote]),
        key,
      ).toEqual(expected);
      expect(powerRows(mergedOffice(title).slug), title).toEqual([...expected].sort(byPowerId));
    }
    // Every seat of a by-district board carries its entry's powers.
    expect(
      powerRows(
        mergedOffice('Charleston County School District Board of Trustees, District 9').slug,
      ),
    ).toEqual([...BOARD_POWERS].sort(byPowerId));
  });

  it('a unit placeholder takes none of the statute powers', () => {
    // Greenville County School District's board has no entry (the unit placeholder).
    expect(powerRows(mergedOffice('Greenville County School District').slug)).toEqual([]);
  });

  it('school trustee term starts follow S.C. Code 59-19-315 while the superintendent stays unset', () => {
    // S.C. Code 59-19-315 starts elected school trustees one week after election certification
    // (window 7 to 21 days after election); the State Superintendent stays null.
    const trusteeWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 7 },
      not_after: { kind: 'days_after_election', days: 21 },
    };
    expect(
      [...OWN_KEYS].sort().map((key) => [key, mergedEntry(key).term_start?.value ?? null]),
    ).toEqual([
      ['berkeley-board-of-education', trusteeWindow],
      ['berkeley-board-of-education-at-large', trusteeWindow],
      ['charleston-board-of-trustees', trusteeWindow],
      ['clarendon-board-of-trustees', trusteeWindow],
      ['state-superintendent-of-education', null],
    ]);
  });

  it('school pay reflects statewide statutory schedule while local trustees mark local pay', () => {
    // State Superintendent of Education carries the 2026 Filing Fee Schedule salary ($214,000);
    // local trustee entries mark local pay ({ local: true }), leaving expanded numeric pay
    // columns null.
    for (const [key, title] of STATUTE_OFFICES) {
      const office = mergedOffice(title);
      if (key === 'state-superintendent-of-education') {
        expect(
          [
            office.pay_kind,
            office.pay_amount_cents,
            office.pay_annual_cents,
            office.pay_max_cents,
            office.pay_max_period,
          ],
          title,
        ).toEqual(['salary', 21400000, 21400000, null, null]);
      } else {
        expect(mergedEntry(key).pay, key).toEqual({ local: true });
        expect(
          [
            office.pay_kind,
            office.pay_amount_cents,
            office.pay_annual_cents,
            office.pay_max_cents,
            office.pay_max_period,
          ],
          title,
        ).toEqual([null, null, null, null, null]);
      }
    }
  });

  it('no elected superintendent of schools, regent or college board', () => {
    // County superintendents are appointed where an act was read (Act 251 of 2022); university
    // trustees are elected by the General Assembly (§ 59-117-10 and the other boards' chapters);
    // technical college commissions are appointed (§ 59-53-10).
    for (const key of [STATE, CHARLESTON, BERKELEY, GREENVILLE]) {
      expect(
        officesOf(merged, key)
          .map((o) => o.office_type_id)
          .filter((type) =>
            ['school-superintendent', 'university-regent', 'community-college-board'].includes(
              type,
            ),
          ),
        key,
      ).toEqual([]);
    }
    expect(mergedOffice('State Superintendent of Education').office_type_id).toBe(
      'state-education-board',
    );
  });

  it('expands Clarendon County School District into nine single-member trustee seats', async () => {
    const clarendonKey = 'census:994527';
    const sampleGeom = units.geometry.find((g) => g.lookup_wkb !== null && g.display_wkb !== null);
    if (sampleGeom === undefined) throw new Error('expected sample geometry row');
    const clarendonUnits: PilotUnits = {
      ...units,
      jurisdictions: [
        ...units.jurisdictions,
        {
          source_key: clarendonKey,
          kind: 'school_district',
          name: 'Clarendon County School District',
          state: 'SC',
          census_id: '994527',
          parent_key: null,
          population: 31000,
          website: null,
          timezone: 'America/New_York',
          budget_cents: null,
          budget_year: null,
          census_active: true,
          label_lng: null,
          label_lat: null,
          field_meta: {},
        },
      ],
      districts: [
        ...units.districts,
        {
          source_key: `county_approx:${clarendonKey}`,
          jurisdiction_key: clarendonKey,
          level: 'local',
          name: 'Clarendon County School District',
          population: 31000,
          population_18: null,
          lean: null,
          lean_basis: null,
          geom_hash: '0'.repeat(64),
          geometry_quality: 'county_approx',
          field_meta: {},
        },
      ],
      fallbacks: [
        ...units.fallbacks,
        {
          source_key: `county_approx:${clarendonKey}|tiger:county:45027`,
          district_key: `county_approx:${clarendonKey}`,
          via_district_key: 'tiger:county:45027',
        },
      ],
      geometry: [
        ...units.geometry,
        {
          ...sampleGeom,
          source_key: 'tiger:county:45027',
        },
      ],
      listing: [
        ...units.listing,
        {
          tab: 'School District',
          pid6: '994527',
          unit_name: 'Clarendon County School District',
          unit_type: null,
          title: null,
          city: null,
          state: 'SC',
          zip: null,
          web_address: null,
          political_code_description: null,
          population: 31000,
          population_source_year: null,
          fips_state: '45',
          fips_county: '027',
          fips_place: null,
          county_area_name: 'Clarendon',
          active: true,
          function_name: null,
          school_enrollment: null,
          enrollment_year: null,
          school_level_description: '03 - ELEMENTARY AND SECONDARY',
          parent_pid6: null,
          parent_unit_name: null,
        },
      ],
    };
    const expanded = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: scRules,
      units: clarendonUnits,
      today: TODAY,
      now: NOW,
    });
    const clarendonOffices = officesOf(expanded, clarendonKey)
      .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
      .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    expect(clarendonOffices).toEqual(
      boards('Clarendon County School District', 'Board of Trustees', 9),
    );
    expect(clarendonOffices.reduce((sum, [, , s]) => sum + s, 0)).toBe(9);
  });
});
