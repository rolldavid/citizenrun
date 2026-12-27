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
import { idRules } from '@citizenrun/rules/states/id';
import { idSchoolsPart } from '@citizenrun/rules/states/id/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'id');
const LEG = 'https://legislature.idaho.gov/statutesrules/';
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
      [
        '2030-05-21',
        'primary',
        'democratic',
        ['party_primary', '2030-02-25', '2030-03-01', '17:00', null],
        ['write_in', null, '2030-03-08', '17:00', null],
      ],
      [
        '2030-05-21',
        'primary',
        'republican',
        ['party_primary', '2030-02-25', '2030-03-01', '17:00', null],
        ['write_in', null, '2030-03-08', '17:00', null],
      ],
      [
        '2030-11-05',
        'general',
        null,
        ['independent', '2030-02-25', '2030-03-01', '17:00', '2030-03-01'],
        ['write_in', null, '2030-03-08', '17:00', null],
      ],
    ]);
  });
});

describe('Idaho statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Ada, Canyon and Owyhee counties and the state.
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: idRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'id'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 120_000);

  function mergedOffice(jurisdictionKey: string, title: string) {
    const office = officesOf(merged, jurisdictionKey).find((o) => o.title === title);
    expect(office, title).toBeDefined();
    return office;
  }

  function powerRows(slug: string | undefined) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? []).map((p) => [
      p.power,
      p.relevance,
      p.quote,
      p.source_url,
    ]);
  }

  // Idaho Code 33-801, 33-802, 33-1271(1) and 33-701(10): budgets, levies, negotiation and investments
  // of every school district's board, the elementary districts' included. No section read gives a
  // board a part in a tax abatement, so that default is not carried.
  const trusteePowers = [
    [
      'school-governance',
      3,
      'the board of trustees of each school district shall have prepared a budget, in form prescribed by the state superintendent of public instruction, and shall have called and caused to be held a public hearing thereon, and at such public hearing, or at a special meeting held no later than fourteen (14) days after the public hearing, shall adopt a budget for the ensuing year.',
      `${LEG}idstat/Title33/T33CH8/SECT33-801/`,
    ],
    [
      'property-tax-levy',
      2,
      'The board of trustees shall determine the levies upon each dollar of taxable property in the district for the ensuing fiscal year as follows:',
      `${LEG}idstat/Title33/T33CH8/SECT33-802/`,
    ],
    [
      'public-employee-bargaining',
      2,
      'The board of trustees of each school district, including specially chartered districts, or designated representatives of such district, is hereby empowered to and shall, upon its own initiative or upon the request of a local education organization representing a majority of the professional employees, enter into a negotiation agreement with the local education organization or designated representatives of such organization.',
      `${LEG}idstat/Title33/T33CH12/SECT33-1271/`,
    ],
    [
      'public-fund-investment',
      2,
      'To invest any money coming into the hands of the school district in investments permitted by section 67-1210, Idaho Code.',
      `${LEG}idstat/Title33/T33CH7/SECT33-701/`,
    ],
  ];

  it('statute powers carry their quotes', () => {
    expect(listed('school-board')).toEqual(trusteePowers);
    expect(listed('elementary-school-board')).toEqual(trusteePowers);
    const melba = mergedOffice(
      MELBA_SCHOOLS,
      'Melba Joint School District 136 Board of Trustees, Zone 3',
    );
    // The expand stage writes an office's rows in power-id order.
    const trusteeRows = [trusteePowers[1], trusteePowers[2], trusteePowers[3], trusteePowers[0]];
    expect(powerRows(melba?.slug)).toEqual(trusteeRows);
    const pleasantValley = mergedOffice(
      PLEASANT_VALLEY,
      'Pleasant Valley Elementary School District 364 Board of Trustees, Zone 1',
    );
    expect(powerRows(pleasantValley?.slug)).toEqual(trusteeRows);
    // Boise's charter board is a placeholder office, which carries no powers (PIPE-expand step 3).
    const boise = mergedOffice(BOISE_SCHOOLS, 'Boise City Independent School District 1');
    expect(boise?.placeholder).toBe(true);
    expect(powerRows(boise?.slug)).toEqual([]);
    // Idaho Code 33-2107(1), 33-2111 and 33-2109: the college board's policies, its levy within
    // the .125% limit (a supplemental levy needs the electors) and the salaries it fixes. The type
    // has no national default.
    const college = mergedOffice(
      WESTERN_IDAHO_COLLEGE,
      'College of Western Idaho Board of Trustees',
    );
    expect(powerRows(college?.slug)).toEqual([
      [
        'property-tax-levy',
        2,
        'the board of trustees may levy upon the taxable property within the district a tax not to exceed one hundred twenty-five thousandths percent (.125%) of the market value for assessment purposes on all taxable property within the district.',
        `${LEG}idstat/Title33/T33CH21/SECT33-2111/`,
      ],
      [
        'public-employee-bargaining',
        3,
        'The board of trustees shall elect a president of the college and, upon his recommendation, appoint such officers, instructors, specialists, clerks and other personnel as it may deem necessary; fix their salaries, and prescribe their duties.',
        `${LEG}idstat/Title33/T33CH21/SECT33-2109/`,
      ],
      [
        'school-governance',
        3,
        'The board of trustees of each community college district shall have the power: (1) To adopt policies and regulations for its own government and the government of the college;',
        `${LEG}idstat/Title33/T33CH21/SECT33-2107/`,
      ],
    ]);
    // Const. art. IX, § 2: the State Board of Education holds the general supervision and the
    // superintendent sits on it ex officio, one member of several.
    const superintendent = mergedOffice('state:ID', 'Superintendent of Public Instruction');
    expect(powerRows(superintendent?.slug)).toEqual([
      [
        'state-education-policy',
        2,
        'The general supervision of the state educational institutions and public school system of the state of Idaho, shall be vested in a state board of education, the membership, powers and duties of which shall be prescribed by law. The state superintendent of public instruction shall be ex officio member of said board.',
        `${LEG}idconst/ArtIX/Sect2/`,
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // Idaho Code 33-501(1): "beginning at noon on January 1 next succeeding his election".
    for (const key of ['school-board', 'elementary-school-board']) {
      const rule = entries.get(key)?.term_start;
      expect(rule?.value, key).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
      expect(rule?.citation, key).toBe('Idaho Code § 33-501(1)');
      if (rule) {
        expect(termStartDate(rule.value, 2025)).toBe('2026-01-01');
        expect(termStartDate(rule.value, 2027)).toBe('2028-01-01');
      }
    }
    // Const. art. IV, § 1: "beginning on the first Monday in January next after his election".
    const superintendent = entries.get('superintendent-of-public-instruction')?.term_start;
    expect(superintendent?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
    expect(superintendent?.citation).toBe('Idaho Const. art. IV, § 1');
    if (superintendent) {
      // 1 January 2027 is a Friday; 1 January 2031 is a Wednesday.
      expect(termStartDate(superintendent.value, 2026)).toBe('2027-01-04');
      expect(termStartDate(superintendent.value, 2030)).toBe('2031-01-06');
    }
    // Idaho Code 33-2106(1)(d): regular meeting next following election (window through Dec 31).
    expect(entries.get('community-college-trustees')?.term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 8 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    });
  });

  it('school and district pay and ceilings', () => {
    // Idaho Code 33-507(1) forbids a trustee to "accept any reward or compensation for services
    // rendered as a trustee"; 33-2106(8) limits the college trustees the same way. No statute read
    // sets a maximum, so no office has one.
    for (const key of ['school-board', 'elementary-school-board', 'community-college-trustees']) {
      const pay = entries.get(key)?.pay ?? null;
      expect(
        pay !== null && 'kind' in pay
          ? [pay.kind, pay.amount_cents, pay.period, pay.source_url, pay.citation]
          : pay,
        key,
      ).toEqual([
        'none',
        0,
        'year',
        `${LEG}idstat/Title33/T33CH5/SECT33-507/`,
        key === 'community-college-trustees'
          ? 'Idaho Code § 33-507(1), applied to community college trustees by § 33-2106(8)'
          : 'Idaho Code § 33-507(1)',
      ]);
    }
    for (const [key, title] of [
      [MELBA_SCHOOLS, 'Melba Joint School District 136 Board of Trustees, Zone 1'],
      [PLEASANT_VALLEY, 'Pleasant Valley Elementary School District 364 Board of Trustees, Zone 2'],
      [WESTERN_IDAHO_COLLEGE, 'College of Western Idaho Board of Trustees'],
    ] as const) {
      const office = mergedOffice(key, title);
      expect(
        [
          office?.pay_kind,
          office?.pay_amount_cents,
          office?.pay_period,
          office?.pay_max_cents,
          office?.pay_max_period,
        ],
        title,
      ).toEqual(['none', 0, 'year', null, null]);
    }
    // Boise's placeholder carries no pay value; the superintendent carries the statutory salary
    // from Idaho Code § 59-501(1)(c).
    const boise = mergedOffice(BOISE_SCHOOLS, 'Boise City Independent School District 1');
    expect([boise?.pay_kind, boise?.pay_amount_cents, boise?.pay_max_cents]).toEqual([
      null,
      null,
      null,
    ]);
    const supt = mergedOffice('state:ID', 'Superintendent of Public Instruction');
    expect([supt?.pay_kind, supt?.pay_amount_cents, supt?.pay_period, supt?.pay_max_cents]).toEqual(
      ['salary', 12869000, 'year', null],
    );
  });
});
