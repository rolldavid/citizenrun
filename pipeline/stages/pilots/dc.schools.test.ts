// The District of Columbia's school and education boards fragment (D-950, D-951): checked alone,
// read against the family's rules part, and expanded over the saved units of the District (the city
// unit, the public schools and the University) with the part on the District's holidays. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections. Only this family's entries are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { dcRules } from '@citizenrun/rules/states/dc';
import { dcHolidays } from '@citizenrun/rules/states/dc/holidays';
import { SBOE_AT_LARGE_KEY, SBOE_CYCLES, dcSchoolsPart } from '@citizenrun/rules/states/dc/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'schools.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'dc', 'schools');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const CITY = 'census:124214';
const PUBLIC_SCHOOLS = 'census:101868';
const UNIVERSITY = 'census:183699';

const WARDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const WARD_KEYS = WARDS.map((ward) => `state-board-of-education-ward-${String(ward)}`);

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

/**
 * The fixture sections `fragmentTemplateForTest` adds (the chambers, the federal block and the
 * party committee) answered with no contest and no track: no assertion reads them.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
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

beforeAll(async () => {
  // The full city entry is the municipal family's, keyed `municipality`; the test stubs it.
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  const rules = composeStateRules({
    state: 'DC',
    holidays: dcHolidays,
    parts: [dcSchoolsPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'dc-schools-'));
  const templatePath = join(dir, 'dc.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

describe('DC school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'DC' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", () => {
    const named = templateOfficeEntries(fragment.template)
      .filter(({ entry }) => entry.office_type === 'state-education-board')
      .map(({ entry }) => [entry.key, entry.schedule, entry.track_set]);
    expect(named).toEqual(
      [...WARD_KEYS, SBOE_AT_LARGE_KEY].map((key) => [
        key,
        'dc_school_sboe',
        'dc_school_nonpartisan',
      ]),
    );
    expect(dcSchoolsPart.schedules).toEqual(['dc_school_sboe']);
    expect(dcSchoolsPart.trackSets).toEqual(['dc_school_nonpartisan']);
    // Every seat of the fragment has a cited cycle in the part, and the part names no other seat.
    expect(Object.keys(SBOE_CYCLES).sort()).toEqual([...WARD_KEYS, SBOE_AT_LARGE_KEY].sort());
  });

  it('the school system and the University are not elected', () => {
    const schools = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(schools?.kind).toBe('school_district');
    expect(schools?.school_levels).toEqual(['03 - ELEMENTARY AND SECONDARY']);
    expect(schools?.elected.value).toBe(false);
    expect(schools?.elected.citation).toBe('D.C. Code § 38-172(a)');
    expect(schools?.offices).toEqual([]);
    const university = fragment.template.government_types.find((t) => t.key === 'university');
    expect(university?.school_levels).toEqual(['04 - POST-SECONDARY']);
    expect(university?.elected.value).toBe(false);
    expect(university?.elected.citation).toBe('D.C. Code § 38-1202.01(c)(1)');
    expect(university?.offices).toEqual([]);
  });

  it("the ward members extend the District's city type", () => {
    // The full city entry is the municipal family's (key `municipality`); the test stubs it.
    expect(fragment.stubbed).toContain('government_types:municipality');
    const city = fragment.template.government_types.find((t) => t.key === 'municipality');
    expect(city?.kind).toBe('city');
    const wards = (city?.offices ?? []).filter((o) => o.office_type === 'state-education-board');
    expect(
      wards.map((o) => [
        o.key,
        o.title,
        o.seats.arrangement,
        o.seats.district_count?.value,
        o.seats.label_pattern,
        o.partisan?.value,
        o.term_years?.value,
      ]),
    ).toEqual(
      WARDS.map((ward) => [
        `state-board-of-education-ward-${String(ward)}`,
        'State Board of Education, {label}',
        'by_district',
        1,
        `Ward ${String(ward)}`,
        false,
        4,
      ]),
    );
    for (const office of wards) {
      expect(office.body_size?.value, office.key).toBe(9);
      expect(office.seats.district_count?.citation, office.key).toBe('D.C. Code § 38-2651(b)');
      expect(office.term_start?.value, office.key).toEqual({
        month: 1,
        day: 2,
        nth_weekday: null,
        year_offset: 1,
      });
    }
  });

  it('the at-large member is a statewide entry', () => {
    const own = fragment.template.statewide.filter(
      (o) => o.office_type === 'state-education-board',
    );
    expect(
      own.map((o) => [
        o.key,
        o.title,
        o.seats.arrangement,
        o.seats.count?.value,
        o.wikidata_position,
        o.roster_url,
      ]),
    ).toEqual([
      [
        SBOE_AT_LARGE_KEY,
        'State Board of Education, At-large Member',
        'at_large',
        1,
        'Q23134660',
        'https://sboe.dc.gov/page/board-biographies',
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(units.jurisdictions.map((j) => [j.source_key, j.kind])).toEqual([
      [PUBLIC_SCHOOLS, 'school_district'],
      [CITY, 'city'],
      [UNIVERSITY, 'school_district'],
      ['state:DC', 'state'],
    ]);
    // The at-large member on the District's own district (a statewide entry).
    expect(
      officesOf(run, 'state:DC').map((o) => [o.title, o.office_type_id, o.seats, o.district_key]),
    ).toEqual([
      ['State Board of Education, At-large Member', 'state-education-board', 1, 'tiger:state:11'],
    ]);
  });

  it('ward board of education seats fall back to the District', () => {
    // No ward layer is loaded, so each ward's office sits on a district that falls back to the
    // District's city unit, labelled by its fixed label.
    expect(
      officesOf(run, CITY).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.district_key,
        o.placeholder,
      ]),
    ).toEqual(
      WARDS.map((ward) => [
        `State Board of Education, Ward ${String(ward)}`,
        'state-education-board',
        1,
        `parent_fallback:${CITY}:ward-${String(ward)}`,
        false,
      ]),
    );
  });

  it('the school system gets no office', () => {
    // D.C. Code § 38-172(a) and § 38-1202.01(c)(1): both types are `elected: false`, so neither
    // unit gets an office or a placeholder.
    expect(officesOf(run, PUBLIC_SCHOOLS)).toEqual([]);
    expect(officesOf(run, UNIVERSITY)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // § 38-2651(d)(3)(B): Wards 1, 3, 5 and 6 from 2010 and Wards 2, 4, 7 and 8 and the at-large
    // member from 2008, every 4 years, at the November general (§ 1-1001.10(a)(5)). The window runs
    // from 400 days before 15 January 2026 to 1,095 days after it.
    for (const o of officesOf(run, CITY)) {
      const ward = Number(o.title.slice(-1));
      expect(dates(o.slug), o.title).toEqual(
        [1, 3, 5, 6].includes(ward) ? ['2026-11-03 general'] : ['2028-11-07 general'],
      );
    }
    const [atLarge] = officesOf(run, 'state:DC');
    expect(dates(atLarge?.slug ?? '')).toEqual(['2028-11-07 general']);
  });

  it('a ward member files a nominating petition of 200 electors', () => {
    // 2026 general calendar: petitions available Friday 12 June (144th day); first filing day
    // Saturday 11 July moved to Monday 13 July (115th day, § 1-1021.01); last day Wednesday
    // 5 August (90th day). § 1-1001.08(n): 200 signatures for a ward member.
    const ward1 = officesOf(run, CITY).find((o) => o.title.endsWith('Ward 1'));
    const [general] = electionsOf(run, ward1?.slug ?? '');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
        t.signatures,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        '2026-06-12',
        '2026-07-13',
        '2026-08-05',
        200,
        'District of Columbia Board of Elections',
      ],
    ]);
  });
});

describe('District of Columbia statute pass, school', () => {
  // The merged template (every family's fragment) with the District's registered module, expanded
  // over the same saved units (the city unit, the public schools, the University and the state).
  const MERGED = join(repoRoot(), 'data', 'templates', 'dc');
  const SBOE_FUNCTIONS = 'https://code.dccouncil.gov/us/dc/council/code/sections/38-2652';
  const SBOE_KEYS = [...WARD_KEYS, SBOE_AT_LARGE_KEY];
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: dcRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'dc'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = entries.get(key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  /** The State Board of Education offices of the merged run: the eight wards, then at large. */
  function boardOffices() {
    const offices = merged.expand.offices.filter(
      (o) => o.office_type_id === 'state-education-board',
    );
    return [...offices].sort((a, b) => a.title.localeCompare(b.title));
  }

  it('statute powers carry their quotes', () => {
    // The Board approves the state academic standards the State Superintendent recommends
    // (D.C. Code § 38-2652(a)(2)): it shares the matter with the State Superintendent, so 2.
    for (const key of SBOE_KEYS) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.quote, p.citation]),
        key,
      ).toEqual([
        [
          'state-education-policy',
          2,
          SBOE_FUNCTIONS,
          'Approve state academic standards, following a recommendation by the State Superintendent of Education',
          'D.C. Code § 38-2652(a)(2)',
        ],
      ]);
    }
    // Every ward office and the at-large office carries the list with its quote and source.
    const offices = boardOffices();
    expect(offices.map((o) => o.title)).toEqual([
      'State Board of Education, At-large Member',
      ...WARDS.map((ward) => `State Board of Education, Ward ${String(ward)}`),
    ]);
    for (const office of offices) {
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]),
        office.title,
      ).toEqual([
        [
          'state-education-policy',
          2,
          'Approve state academic standards, following a recommendation by the State Superintendent of Education',
          SBOE_FUNCTIONS,
        ],
      ]);
    }
    // The template stage keeps the list with its quote.
    const normalised = merged.template.template.statewide.find((o) => o.key === SBOE_AT_LARGE_KEY);
    expect(normalised?.powers).toEqual(entry(SBOE_AT_LARGE_KEY).powers);
  });

  it('terms start as the law says', () => {
    // § 38-2651(d)(3)(A): "The term of office of a member elected in a general election shall
    // commence at 12:01 p.m. on January 2 of the year following the election."
    const rule = { month: 1, day: 2, nth_weekday: null, year_offset: 1 };
    for (const key of SBOE_KEYS) {
      expect(entry(key).term_start?.value, key).toEqual(rule);
      expect(entry(key).term_start?.citation, key).toBe('D.C. Code § 38-2651(d)(3)(A)');
    }
    const normalised = [
      ...merged.template.template.government_types.flatMap((g) => g.offices),
      ...merged.template.template.statewide,
    ].filter((o) => SBOE_KEYS.includes(o.key));
    expect(normalised.map((o) => [o.key, o.term_start?.value])).toEqual(
      SBOE_KEYS.map((key) => [key, rule]),
    );
  });

  it('school and district pay and ceilings', () => {
    // § 1-611.10(a) sets a 2024 statutory base annual salary of $20,000 for each member, adjusted
    // annually by CPI-U, with no pay ceiling.
    const SBOE_PAY = {
      kind: 'salary',
      amount_cents: 2_000_000,
      period: 'year',
      source_url: 'https://code.dccouncil.gov/us/dc/council/code/sections/1-611.10',
      quote:
        'Notwithstanding any other provision of law, each member of the State Board of Education ("SBOE") shall, in 2024, receive an annual salary of $20,000; except, the President of the SBOE shall, in 2024, receive an annual salary of $21,000. In each subsequent year, the annual salary of each member and the President of the SBOE shall be increased by a percentage equal to the percentage by which the Consumer Price Index for All Urban Consumers for the Washington-Arlington-Alexandria, DC-MD-VA-WV Metropolitan Statistical Area',
      citation:
        'D.C. Code § 1-611.10(a) (2024 statutory base of $20,000, adjusted annually by CPI-U)',
    };
    for (const key of SBOE_KEYS) {
      expect(entry(key).pay, key).toEqual(SBOE_PAY);
      expect(entry(key).pay_range, key).toBeNull();
    }
    for (const office of boardOffices()) {
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        office.title,
      ).toEqual(['salary', 2_000_000, 'year', null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // The State Superintendent (§ 38-2601(b)) and the Chancellor (§ 38-174(a)) are appointed, the
    // University's trustees are appointed or chosen by students and graduates (§ 38-1202.01(c)),
    // the Mayor governs the public schools (§ 38-172(a)) and the District has no townships: no
    // entry and no office of these types.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'township-officer',
      'community-college-board',
      'school-board',
    ]);
    expect([...entries.values()].filter((o) => types.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});
