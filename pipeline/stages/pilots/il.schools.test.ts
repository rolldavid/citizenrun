// Illinois's school and education fragment (D-950, D-951) checked alone and expanded in process
// over the captured rows of Kankakee County (17091) and Randolph County (17157), with the state's
// module composed with the family's rules part. Every expected value below is written by hand
// from data/templates/il/schools.yaml, the capture's listing rows and the cited statutes.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { ilBaseRules } from '@citizenrun/rules/states/il/base';
import { ilSchoolsPart } from '@citizenrun/rules/states/il/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { GovernmentType, OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'il', 'schools.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'single-file',
  'zz-il.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'il');
const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';

const KANKAKEE_111 = 'census:178958'; // 03 - ELEMENTARY AND SECONDARY
const BRADLEY_BOURBONNAIS_307 = 'census:178956'; // 02 - SECONDARY ONLY
const BOURBONNAIS_53 = 'census:116277'; // 01 - ELEMENTARY ONLY
const KANKAKEE_COLLEGE = 'census:103659'; // 04 - POST-SECONDARY
const CHESTER_NON_HIGH_122 = 'census:179128'; // 06 - NON-OPERATING
const STATE = 'state:IL';

/** The single file's school-district and community-college-district types, which moved here. */
const MOVED_KEYS = ['school-district', 'community-college-district'] as const;

const rules = composeStateRules({
  state: 'IL',
  holidays: (year) => ilRules.holidays(year),
  parts: [ilSchoolsPart],
  base: ilBaseRules,
});

/**
 * The sections fragmentTemplateForTest stubs from the fixture template (the legislature, the
 * federal block and the party committee) name the fixture's own schedule and track-set ids, which
 * Illinois's module does not export; they take the base's ids so the template validates against
 * the composed module. The family asserts only on its own offices.
 */
const STUB_IDS: Readonly<Record<string, string>> = {
  il_state_general: 'il_general',
  il_state_primary: 'il_general_primary',
  il_partisan: 'il_established_party',
  il_party: 'il_precinct_committee',
};

function withBaseIds(text: string): string {
  return text.replace(/\b(il_state_general|il_state_primary|il_partisan|il_party)\b/g, (id) => {
    return STUB_IDS[id] ?? id;
  });
}

let units: PilotUnits;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'il-schools-'));
  const { text } = await fragmentTemplateForTest(FRAGMENT);
  const templatePath = join(dir, 'il.yaml');
  await writeFile(templatePath, withBaseIds(text));
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function rows(jurisdictionKey: string): [string, string, number, boolean, string][] {
  return officesOf(run, jurisdictionKey)
    .map((o): [string, string, number, boolean, string] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
      o.district_key,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

async function governmentTypes(path: string): Promise<readonly GovernmentType[]> {
  const data = parseYaml(await readFile(path, 'utf8'), path) as {
    government_types: unknown[];
  };
  return data.government_types
    .filter(
      (type): type is GovernmentType => typeof type === 'object' && type !== null && 'kind' in type,
    )
    .map((type) => StateTemplateSchema.shape.government_types.element.parse(type));
}

describe('Illinois school and education fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      {
        state: 'IL',
      },
    );
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the moved entries are unchanged', async () => {
    const single = new Map((await governmentTypes(SINGLE_FILE)).map((t) => [t.key, t]));
    const fragment = new Map((await governmentTypes(FRAGMENT)).map((t) => [t.key, t]));
    for (const key of MOVED_KEYS) {
      const before = single.get(key);
      const after = fragment.get(key);
      expect(before, key).toBeDefined();
      expect(after, key).toBeDefined();
      if (before === undefined || after === undefined) {
        continue;
      }
      // Every value of the type but its offices is copied as it was.
      expect({ ...after, offices: [] }).toEqual({ ...before, offices: [] });
      // Each office of the single file is copied with every value as it was; the board of
      // education alone gains its eligibility from 105 ILCS 5/10-10, which the file left empty,
      // and the statute pass's powers and pay, which the statute pass block checks.
      expect(after.offices.slice(0, before.offices.length).map((o) => o.key)).toEqual(
        before.offices.map((o) => o.key),
      );
      before.offices.forEach((office, i) => {
        const moved = after.offices[i];
        expect(office.eligibility).toEqual([]);
        expect(office.powers).toEqual([]);
        expect(office.pay).toBeNull();
        expect({
          ...moved,
          eligibility: [],
          powers: [],
          pay: null,
          term_start: null,
          partisan: null,
          term_years: office.term_years,
          elected_in_part: office.elected_in_part,
        }).toEqual(office);
      });
    }
    const board = fragment.get('school-district')?.offices[0];
    expect(board?.eligibility.map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['min_age', '18', '105 ILCS 5/10-10'],
      [
        'residency',
        'resident of the State and of the district for at least one year before the election',
        '105 ILCS 5/10-10',
      ],
      ['registered_voter', 'registered voter', '105 ILCS 5/10-10'],
    ]);
    // The community college type had no office in the single file; the fragment adds its board.
    expect(single.get('community-college-district')?.offices).toEqual([]);
    expect(fragment.get('community-college-district')?.offices.map((o) => o.key)).toEqual([
      'community-college-trustees',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // 105 ILCS 5/10-10: a 7-member board for every elementary, secondary and unit district.
    expect(rows(KANKAKEE_111)).toEqual([
      [
        'Kankakee School District 111 Board of Education',
        'school-board',
        7,
        false,
        'tiger:unsd:1720760',
      ],
    ]);
    expect(rows(BRADLEY_BOURBONNAIS_307).map((r) => r.slice(0, 4))).toEqual([
      [
        'Bradley-Bourbonnais Consolidated High School District 307 Board of Education',
        'school-board',
        7,
        false,
      ],
    ]);
    expect(rows(BOURBONNAIS_53).map((r) => r.slice(0, 4))).toEqual([
      ['Bourbonnais School District 53 Board of Education', 'school-board', 7, false],
    ]);
    // 110 ILCS 805/3-6: a 7-member board of trustees.
    expect(rows(KANKAKEE_COLLEGE).map((r) => r.slice(0, 4))).toEqual([
      ['Kankakee Community College Board of Trustees', 'community-college-board', 7, false],
    ]);
    // A non-operating district elects a board (105 ILCS 5/9-10) whose size no section read
    // states: the type's placeholder.
    expect(rows(CHESTER_NON_HIGH_122).map((r) => r.slice(0, 4))).toEqual([
      ['Chester Non-High School District 122', 'school-board', 1, true],
    ]);
  });

  it('a regional board of school trustees sits on its region', () => {
    // The capture keeps Kankakee of region 32 (Iroquois and Kankakee) and Randolph of region 45
    // (Monroe and Randolph); 105 ILCS 5/6-2 gives each board 7 members.
    const trustees = rows(STATE).filter((r) =>
      r[0].startsWith('Regional Board of School Trustees'),
    );
    expect(trustees).toEqual([
      [
        'Regional Board of School Trustees of Iroquois and Kankakee Counties',
        'school-board',
        7,
        false,
        'county_union:IL:il-roe-32',
      ],
      [
        'Regional Board of School Trustees of Monroe and Randolph Counties',
        'school-board',
        7,
        false,
        'county_union:IL:il-roe-45',
      ],
    ]);
  });

  it('the 35 elected regional superintendents each sit on their region', async () => {
    // 105 ILCS 5/3-1: a regional superintendent elected in every region but Cook's, at the general
    // election in 2002 and every four years after, on party primary petitions.
    const parsed = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      statewide: { key: string; office_type: string; district: { county_union: string } | null }[];
    };
    const superintendents = parsed.statewide.filter(
      (e) => e.office_type === 'school-superintendent',
    );
    expect(superintendents).toHaveLength(35);
    for (const entry of superintendents) {
      const region = entry.key.replace('regional-superintendent-', '');
      expect(entry.district, entry.key).toEqual({ county_union: `il-${region}` });
    }
    expect(rows(STATE).filter((r) => r[1] === 'school-superintendent')).toEqual([
      [
        'Regional Superintendent of Schools for Iroquois and Kankakee Counties',
        'school-superintendent',
        1,
        false,
        'county_union:IL:il-roe-32',
      ],
      [
        'Regional Superintendent of Schools for Monroe and Randolph Counties',
        'school-superintendent',
        1,
        false,
        'county_union:IL:il-roe-45',
      ],
    ]);
    const office = officesOf(run, STATE).find(
      (o) => o.title === 'Regional Superintendent of Schools for Monroe and Randolph Counties',
    );
    expect(office?.partisan).toBe(true);
    expect(office?.term_years).toBe(4);
    // 2002 + 4n: the general primary and general election of 2026.
    expect(
      electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([
      ['2026-03-17', 'primary', 'democratic'],
      ['2026-03-17', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-03-19', 'primary', 'democratic'],
      ['2030-03-19', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('boards elected in part receive odd-year consolidated elections while unscheduled boards stay blank', () => {
    for (const key of [KANKAKEE_111, KANKAKEE_COLLEGE]) {
      for (const office of officesOf(run, key)) {
        expect(
          electionsOf(run, office.slug).map((e) => e.election_date),
          office.title,
        ).toEqual(['2027-04-06', '2029-04-03']);
      }
    }
    for (const office of officesOf(run, CHESTER_NON_HIGH_122)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
    for (const office of officesOf(run, STATE).filter((o) => o.office_type_id === 'school-board')) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('the trustees file with the board secretary', () => {
    const trustees = officesOf(run, KANKAKEE_COLLEGE)[0];
    expect(trustees?.term_years).toBe(6);
    expect(trustees?.partisan).toBe(false);
    const tracks = rules.filingTracks({
      office: {
        state: 'IL',
        templateKey: 'community-college-trustees',
        officeTypeId: 'community-college-board',
        jurisdictionKind: 'school_district',
        countyGeoid: '17091',
        partisan: false,
        staggerGroup: null,
        termYears: 6,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
        schedule: 'il_consolidated',
        trackSet: 'il_school_college_nonpartisan',
      },
      contest: { date: '2027-04-06', kind: 'general', party: null },
    });
    expect(tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-11-16', '2026-11-23'],
      ['write_in', null, '2027-02-04'],
    ]);
    expect(tracks[0]?.whereToFile?.citation.citation).toBe('110 ILCS 805/3-7.10');
  });
});

describe('Illinois statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same captured units of Kankakee (17091) and Randolph (17157).
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: ilRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'il'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 60_000);

  function powersOf(jurisdictionKey: string, officeType: string) {
    const office = officesOf(merged, jurisdictionKey).find((o) => o.office_type_id === officeType);
    expect(office, `${jurisdictionKey} ${officeType}`).toBeDefined();
    return merged.expand.officePowers
      .filter((p) => p.office_key === office?.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? []).map((p) => [
      p.power,
      p.relevance,
      p.quote,
      p.source_url,
    ]);
  }

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  it('statute powers carry their quotes', () => {
    // The School Code's budget (17-1), levy (17-2) and salary (10-20.7) sections and the Property
    // Tax Code's abatement section (35 ILCS 200/18-165) for every board of education.
    expect(listed('board-of-education').map((p) => [p[0], p[1], p[3]])).toEqual([
      ['school-governance', 3, `${ILCS}010500050K17-1.htm`],
      ['school-tax-abatements', 2, `${ILCS}003502000K18-165.htm`],
      ['property-tax-levy', 2, `${ILCS}010500050K17-2.htm`],
      ['public-employee-bargaining', 2, `${ILCS}010500050K10-20.7.htm`],
    ]);
    expect(powersOf(KANKAKEE_111, 'school-board')).toEqual(
      listed('board-of-education').sort(byPower),
    );
    expect(powersOf(BOURBONNAIS_53, 'school-board')).toEqual(
      listed('board-of-education').sort(byPower),
    );
    expect(powersOf(KANKAKEE_111, 'school-board')[2]?.[2]).toBe(
      'The board of education of each school district under 500,000 inhabitants shall, within or before the first quarter of each fiscal year, adopt and file with the State Board of Education an annual balanced budget which it deems necessary to defray all necessary expenses and liabilities of the district, and in such annual budget shall specify the objects and purposes of each item and amount needed for each object or purpose.',
    );
    // The Public Community College Act's budget (3-20.1), levy (3-14) and personnel (3-42)
    // sections: the community college board type has no national default, so these are its only rows.
    expect(listed('community-college-trustees').map((p) => [p[0], p[1], p[3]])).toEqual([
      ['school-governance', 3, `${ILCS}011008050K3-20.1.htm`],
      ['property-tax-levy', 2, `${ILCS}011008050K3-14.htm`],
      ['public-employee-bargaining', 2, `${ILCS}011008050K3-42.htm`],
    ]);
    expect(powersOf(KANKAKEE_COLLEGE, 'community-college-board')).toEqual(
      listed('community-college-trustees').sort(byPower),
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Regional boards of school trustees decide school district boundary changes (105 ILCS 5/7-1(a))
    // and regional superintendents supervise school districts (105 ILCS 5/3-14.2).
    const region = officesOf(merged, STATE).find(
      (o) => o.title === 'Regional Board of School Trustees of Monroe and Randolph Counties',
    );
    expect(
      entries
        .get('regional-board-of-school-trustees-roe-45')
        ?.powers.map((p) => [p.power, p.relevance, p.source_url]),
    ).toEqual([['school-governance', 2, `${ILCS}010500050K7-1.htm`]]);
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === region?.slug)
        .map((p) => [p.power_id, p.relevance, p.quote !== null, p.source_url])
        .sort(byPower),
    ).toEqual([['school-governance', 2, true, `${ILCS}010500050K7-1.htm`]]);
    const superintendent = officesOf(merged, STATE).find(
      (o) => o.title === 'Regional Superintendent of Schools for Monroe and Randolph Counties',
    );
    expect(superintendent).toBeDefined();
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === superintendent?.slug)
        .map((p) => [p.power_id, p.relevance, p.quote !== null, p.source_url]),
    ).toEqual([['school-governance', 2, true, `${ILCS}010500050K3-14.2.htm`]]);
  });

  it('terms start as the law says', () => {
    const statewide = new Map(merged.template.template.statewide.map((o) => [o.key, o]));
    // 105 ILCS 5/3-1: "shall assume office on the first day of July next after his election".
    const superintendent = statewide.get('regional-superintendent-roe-45');
    expect(superintendent?.term_start?.value).toEqual({
      month: 7,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    expect(superintendent?.term_start?.citation).toBe('105 ILCS 5/3-1');
    if (superintendent?.term_start) {
      expect(termStartDate(superintendent.term_start.value, 2026)).toBe('2027-07-01');
    }
    // 105 ILCS 5/6-17: six years "from the third Monday of the month following the date of their
    // election", which is the consolidated election of April (10 ILCS 5/2A-1.1(b)).
    const trustees = statewide.get('regional-board-of-school-trustees-roe-45');
    expect(trustees?.term_years?.value).toBe(6);
    expect(trustees?.term_start?.value).toEqual({
      month: 5,
      day: null,
      nth_weekday: { n: 3, weekday: 'mon' },
      year_offset: 0,
    });
    if (trustees?.term_start) {
      expect(termStartDate(trustees.term_start.value, 2027)).toBe('2027-05-17');
    }
    // Every region's superintendent and board carries the same rule.
    for (const entry of merged.template.template.statewide) {
      if (entry.key.startsWith('regional-superintendent-')) {
        expect(entry.term_start?.value, entry.key).toEqual(superintendent?.term_start?.value);
      }
      if (entry.key.startsWith('regional-board-of-school-trustees-')) {
        expect(entry.term_start?.value, entry.key).toEqual(trustees?.term_start?.value);
      }
    }
    // A board of education organizes within 40 days after the consolidated election (105 ILCS
    // 5/10-16) and the trustees within 28 days of the election (110 ILCS 805/3-8).
    const boe = entries.get('board-of-education')?.term_start;
    expect(boe?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 40 },
    });
    if (boe) {
      expect(termStartDate(boe.value, 2027, { electionDate: '2027-04-06' })).toBe('2027-05-16');
    }
    const cc = entries.get('community-college-trustees')?.term_start;
    expect(cc?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 28 },
    });
    if (cc) {
      expect(termStartDate(cc.value, 2027, { electionDate: '2027-04-06' })).toBe('2027-05-04');
    }
  });

  it('school and district pay and ceilings', () => {
    // 105 ILCS 5/10-10: board members serve "without compensation"; 110 ILCS 805/3-7(e) the same
    // for trustees. No statute read sets a maximum for either.
    for (const [key, type] of [
      [KANKAKEE_111, 'school-board'],
      [KANKAKEE_COLLEGE, 'community-college-board'],
    ] as const) {
      const office = officesOf(merged, key).find((o) => o.office_type_id === type);
      expect(
        [
          office?.pay_kind,
          office?.pay_amount_cents,
          office?.pay_period,
          office?.pay_max_cents,
          office?.pay_max_period,
        ],
        key,
      ).toEqual(['none', 0, 'year', null, null]);
    }
    // The regional superintendent's salary (105 ILCS 5/3-2.5) is indexed each year, so no amount
    // is written; regional board of school trustees members serve without remuneration (105 ILCS 5/6-20).
    for (const office of officesOf(merged, STATE).filter(
      (o) => o.office_type_id === 'school-superintendent',
    )) {
      expect([office.pay_kind, office.pay_max_cents], office.title).toEqual([null, null]);
    }
    for (const office of officesOf(merged, STATE).filter((o) =>
      o.title.startsWith('Regional Board'),
    )) {
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_max_cents],
        office.title,
      ).toEqual(['none', 0, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // 105 ILCS 5/3-1: a regional superintendent in every region but Cook's.
    expect(
      officesOf(merged, STATE)
        .filter((o) => o.office_type_id === 'school-superintendent')
        .map((o) => [o.title, o.seats, o.partisan, o.term_years, o.district_key]),
    ).toEqual([
      [
        'Regional Superintendent of Schools for Iroquois and Kankakee Counties',
        1,
        true,
        4,
        'county_union:IL:il-roe-32',
      ],
      [
        'Regional Superintendent of Schools for Monroe and Randolph Counties',
        1,
        true,
        4,
        'county_union:IL:il-roe-45',
      ],
    ]);
    // Every public university's board is appointed by the Governor (110 ILCS 310/1, 660/5-15,
    // 665/10-15, 670/15-15, 675/20-15, 680/25-15, 685/30-15, 690/35-15): no regent is elected.
    expect([...entries.values()].filter((o) => o.office_type === 'university-regent')).toEqual([]);
  });
});
