// Alabama's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Baldwin, Bibb and Cullman counties and the state residential school with the
// family's rules part. Every expected value below is written by hand from the fragment, the saved
// units and the cited sections, never computed by the code under test. Only this family's offices
// are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { SUPERINTENDENT_KEYS, alSchoolsPart } from '@citizenrun/rules/states/al/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al', 'schools');
const TODAY = '2027-06-01';
const NOW = new Date('2027-06-01T12:00:00.000Z');

const CULLMAN_BOARD_KEYS = [1, 2, 3, 4, 5, 6, 7].map(
  (n) => `cullman-county-board-of-education-district-${String(n)}`,
);
const STATE_BOARD_KEYS = [1, 2, 3, 4, 5, 6, 7, 8].map(
  (n) => `state-board-of-education-district-${String(n)}`,
);

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  ...CULLMAN_BOARD_KEYS,
  'county-board-of-education',
  ...SUPERINTENDENT_KEYS,
  ...STATE_BOARD_KEYS,
]);

const STATE = 'state:AL';
const BALDWIN = 'census:100191'; // Baldwin County School District (01003)
const GULF_SHORES = 'census:250371'; // Gulf Shores City School District (01003)
const BIBB = 'census:209947'; // Bibb County School District (01007)
const CULLMAN = 'census:115625'; // Cullman County School District (01043)
const CULLMAN_CITY = 'census:201053'; // Cullman City School District (01043)
const CYBER_SCHOOL = 'census:251544'; // Alabama School of Cyber Technology and Engineering (no county)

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
  scratch = await mkdtemp(join(tmpdir(), 'al-schools-'));
  const templatePath = join(scratch, 'al.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'AL',
    holidays: (year) => ({ state: 'AL', year, holidays: federalHolidays(year) }),
    parts: [alSchoolsPart, stubbedSectionsPart(fragment.template, alSchoolsPart)],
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

function electionRows(title: string) {
  return electionsOf(run, officeTitled(title).slug).map((e) => [e.election_date, e.kind, e.party]);
}

/** The 2028 primaries (the first Tuesday in March, § 17-13-3(b)), their runoffs four weeks later
 * (§ 17-13-3(a)) and the general election on the Tuesday after the first Monday in November. */
const YEAR_2028 = [
  ['2028-03-07', 'primary', 'democratic'],
  ['2028-03-07', 'primary', 'republican'],
  ['2028-04-04', 'primary_runoff', 'democratic'],
  ['2028-04-04', 'primary_runoff', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('AL school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'AL' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template).map(({ entry }) => entry);
    const own = entries.filter((entry) => OWN_KEYS.has(entry.key));
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect(own).toHaveLength(7 + 1 + 36 + 8);
    expect([...new Set(own.map((entry) => entry.schedule))]).toEqual(alSchoolsPart.schedules);
    expect([...new Set(own.map((entry) => entry.track_set))].sort()).toEqual(
      [...alSchoolsPart.trackSets].sort(),
    );
    expect(
      own
        .filter((entry) => entry.office_type === 'school-superintendent')
        .map((e) => e.key)
        .sort(),
    ).toEqual([...SUPERINTENDENT_KEYS]);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    const types = fragment.template.government_types.filter((t) => t.kind === 'school_district');
    // The listing's one secondary-only unit first, appointed (16-26D-4); then one type for every
    // county and city system (16-8-1): elected, so a unit no entry covers takes PIPE-expand step 3's
    // placeholder and no active unit is left uncovered.
    expect(types.map((t) => [t.key, t.elected.value, t.school_levels, t.unit_type_codes])).toEqual([
      ['state-residential-school', false, ['02 - SECONDARY ONLY'], null],
      ['school-district', true, null, null],
    ]);
  });

  it('the state residential school, whose board is appointed, gets no office', () => {
    // Its trustees sit ex officio or are appointed by the Governor (16-26D-4): `elected: false`
    // creates no office and no placeholder (PIPE-expand step 3).
    expect(units.jurisdictions.map((j) => j.source_key)).toContain(CYBER_SCHOOL);
    expect(officesOf(run, CYBER_SCHOOL)).toEqual([]);
  });

  it('expands every government type', () => {
    expect(own(STATE)).toEqual(
      STATE_BOARD_KEYS.map(
        (_, i) =>
          [
            'state-education-board',
            `State Board of Education Member, District ${String(i + 1)}`,
            1,
            false,
          ] as const,
      ),
    );
    for (const key of [BALDWIN, GULF_SHORES, BIBB, CULLMAN, CULLMAN_CITY]) {
      expect(own(key).length, key).toBeGreaterThan(0);
    }
  });

  it('a county board placed per unit gets the placeholder entry', () => {
    // Baldwin County: no local law read sets its seats, so the board's placeholder entry.
    expect(own(BALDWIN)).toEqual([
      ['school-board', 'County Board of Education, Baldwin County School District', 1, true],
    ]);
    const board = officeTitled('County Board of Education, Baldwin County School District');
    // A placeholder office carries its statutory term_years while body_size stays null.
    expect(board.term_years).toBe(6);
    expect(board.body_size).toBeNull();
    // Six-year terms and no cited or derived cycle: no election year is guessed (D-923).
    expect(electionsOf(run, board.slug)).toEqual([]);
  });

  it('an elected superintendent sits beside the placeholder board', () => {
    expect(own(BIBB)).toEqual([
      ['school-superintendent', 'Bibb County Superintendent of Education', 1, false],
      ['school-board', 'County Board of Education, Bibb County School District', 1, true],
    ]);
    // On the 2022 and 2026 ballots: the expansion keeps the 2026 elections before today, and none
    // after them until a ballot or a derived cycle gives the year. 2026's primary is the Tuesday
    // before Memorial Day (25 May), 19 May (2025 HB258); its runoff four weeks later; the general
    // on 3 November.
    expect(electionRows('Bibb County Superintendent of Education')).toEqual([
      ['2026-05-19', 'primary', 'democratic'],
      ['2026-05-19', 'primary', 'republican'],
      ['2026-06-16', 'primary_runoff', 'democratic'],
      ['2026-06-16', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
  });

  it('a local-act county board by district, and no placeholder beside it', () => {
    // § 45-22-100.01: seven members, one from each school attendance area.
    expect(own(CULLMAN)).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7].map(
        (n) =>
          [
            'school-board',
            `Cullman County Board of Education Member, District ${String(n)}`,
            1,
            false,
          ] as const,
      ),
      ['school-superintendent', 'Cullman County Superintendent of Education', 1, false],
    ]);
    const district1 = officeTitled('Cullman County Board of Education Member, District 1');
    expect(district1.term_years).toBe(4);
    expect(district1.body_size).toBe(7);
    expect(district1.partisan).toBe(true);
    expect(district1.pay_annual_cents).toBeNull();
  });

  it('a city school system gets the unit placeholder and no election', () => {
    // A city board is chosen by the city council unless a local law provides otherwise; no entry,
    // so PIPE-expand step 3's placeholder with no schedule.
    expect(own(CULLMAN_CITY)).toEqual([['school-board', 'Cullman City School District', 1, true]]);
    expect(own(GULF_SHORES)).toEqual([
      ['school-board', 'Gulf Shores City School District', 1, true],
    ]);
    for (const title of ['Cullman City School District', 'Gulf Shores City School District']) {
      const office = officeTitled(title);
      expect(office.partisan).toBeNull();
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // Cullman districts one, three and five: 1968 and every four years; two, four, six and seven:
    // 1970 and every four years (§ 45-22-100.01(b)). The superintendent: 2024 for four years.
    for (const n of [1, 3, 5]) {
      expect(
        electionRows(`Cullman County Board of Education Member, District ${String(n)}`),
      ).toEqual(YEAR_2028);
    }
    expect(electionRows('Cullman County Superintendent of Education')).toEqual(YEAR_2028);
    // The State Board's odd districts in 2028 (the Secretary of State's chart).
    for (const n of [1, 3, 5, 7]) {
      expect(electionRows(`State Board of Education Member, District ${String(n)}`)).toEqual(
        YEAR_2028,
      );
    }
  });

  it('the 2028 filing window comes from the part', () => {
    // 116 days before 7 March 2028 is Friday, 12 November 2027, by 5 p.m., with the county party
    // chairman (§ 17-13-5(a)); the independent petition is due on the primary (§ 17-9-3(a)(3)).
    const [primary] = electionsOf(
      run,
      officeTitled('Cullman County Board of Education Member, District 1').slug,
    ).filter((e) => e.kind === 'primary' && e.party === 'republican');
    expect(primary).toBeDefined();
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', null, '2027-11-12', '17:00', 'The county party chairman']]);
    const [general] = electionsOf(
      run,
      officeTitled('State Board of Education Member, District 1').slug,
    ).filter((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['independent', '2028-03-07', '17:00', 'The Secretary of State']]);
  });
});

describe('Alabama statute pass, school', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'al');
  const CODE = (section: string) =>
    `https://alison.legislature.state.al.us/code-of-alabama?section=${section}`;
  const CONST =
    'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
  const CULLMAN_ACT_QUOTE =
    'The commission on education shall administer the school laws of the state and county, supervise the public schools and public school system of the county, and shall have and exercise all the rights, powers, duties, and privileges vested in and required of county boards of education,';
  const COUNTY_BOARD_QUOTE =
    'The general administration and supervision of the public schools of the educational interests of each county, with the exception of cities having a city board of education, shall be vested in the county board of education;';
  const SUPERINTENDENT_QUOTE =
    'Subject to the rules and regulations of the State Board of Education, the county superintendent of education shall prescribe courses of study for the schools of the county and submit the same for approval and adoption by the county board of education.';
  const STATE_BOARD_QUOTE =
    '1. General supervision of the public schools in Alabama shall be vested in a state board of education, which shall be elected in such manner as the legislature may provide.';

  type Row = readonly [string, number, string | null, string | null];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: alRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(merged.template.template).find(
      (e) => e.entry.key === key,
    )?.entry;
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powerRows(unit: string, title: string): Row[] {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): Row => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  const asRows = (powers: readonly PowerEntry[]): Row[] =>
    powers.map((p): Row => [p.power, p.relevance, p.source_url, p.quote]);

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('Code of Ala. 1975, § 45-22-100.03');
    expect(text).toContain('Ala. Const. § 262, item 1');
  });

  it('statute powers carry their quotes', () => {
    // Cullman's commission on education holds every power of a county board (§ 45-22-100).
    const cullman: Row[] = [['school-governance', 3, CODE('45-22-100'), CULLMAN_ACT_QUOTE]];
    for (const n of [1, 4, 7]) {
      const title = `Cullman County Board of Education Member, District ${String(n)}`;
      expect(powerRows(CULLMAN, title), title).toEqual(cullman);
      const key = `cullman-county-board-of-education-district-${String(n)}`;
      expect(asRows(mergedEntry(key).powers), key).toEqual(cullman);
    }
    // An elected county superintendent prescribes the courses of study, which the board adopts
    // (§ 16-9-21): a power held with the board.
    const superintendent: Row[] = [['school-governance', 2, CODE('16-9-21'), SUPERINTENDENT_QUOTE]];
    expect(powerRows(BIBB, 'Bibb County Superintendent of Education')).toEqual(superintendent);
    expect(powerRows(CULLMAN, 'Cullman County Superintendent of Education')).toEqual(
      superintendent,
    );
    for (const key of SUPERINTENDENT_KEYS) {
      expect(asRows(mergedEntry(key).powers), key).toEqual(superintendent);
    }
    // The State Board's general supervision of the public schools (Const. § 262, item 1), beside
    // the Legislature's school laws.
    const stateBoard: Row[] = [['state-education-policy', 2, CONST, STATE_BOARD_QUOTE]];
    for (const n of [1, 8]) {
      const title = `State Board of Education Member, District ${String(n)}`;
      expect(powerRows(STATE, title), title).toEqual(stateBoard);
    }
    for (const key of STATE_BOARD_KEYS) {
      expect(asRows(mergedEntry(key).powers), key).toEqual(stateBoard);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // `school-board`'s national defaults (school-tax-abatements, property-tax-levy,
    // public-employee-bargaining) are not carried: the entry's list replaces them.
    expect(
      powerRows(CULLMAN, 'Cullman County Board of Education Member, District 2').map((r) => r[0]),
    ).toEqual(['school-governance']);
  });

  it('a placeholder board keeps the county board statute but takes no power rows', () => {
    // The county boards' placeholder entry carries § 16-8-8; PIPE-expand gives a placeholder
    // office no act-on value, powers included.
    expect(asRows(mergedEntry('county-board-of-education').powers)).toEqual([
      ['school-governance', 3, CODE('16-8-8'), COUNTY_BOARD_QUOTE],
    ]);
    expect(powerRows(BALDWIN, 'County Board of Education, Baldwin County School District')).toEqual(
      [],
    );
  });

  it('term starts follow the statute where set', () => {
    // Ala. Code 16-9-8(a): elected county superintendents take office on January 1 following election.
    for (const key of SUPERINTENDENT_KEYS) {
      expect(mergedEntry(key).term_start?.value, key).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
    }
    // Ala. Code 16-3-1: State Board of Education members start on the first Monday after the second Tuesday in January.
    for (const key of STATE_BOARD_KEYS) {
      expect(mergedEntry(key).term_start?.value, key).toEqual({
        kind: 'on_or_after',
        month: 1,
        from_day: 14,
        weekday: 'mon',
        year_offset: 1,
      });
      expect(mergedEntry(key).term_start?.citation, key).toBe('Ala. Code 16-3-1');
    }
    for (const key of CULLMAN_BOARD_KEYS) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
    expect(mergedEntry('county-board-of-education').term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    // § 45-22-100.03: $7.50 a day for attending commission meetings, for at most 24 days a year.
    // The day's amount is the pay; the 24-day ceiling is not a template field and is not written.
    for (const n of [1, 6]) {
      const title = `Cullman County Board of Education Member, District ${String(n)}`;
      const o = mergedOffice(CULLMAN, title);
      expect(
        [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_max_cents, o.pay_max_period],
        title,
      ).toEqual(['per_meeting', 750, 'meeting', null, null]);
    }
    const pay = mergedEntry('cullman-county-board-of-education-district-3').pay;
    expect(pay !== null && 'kind' in pay ? [pay.source_url, pay.citation] : pay).toEqual([
      CODE('45-22-100.03'),
      'Code of Ala. 1975, § 45-22-100.03',
    ]);
    // Every other county board's pay and each county superintendent's pay is set locally (§ 16-8-5
    // gives two rates by population, and local laws vary): each entry marks pay as local, and the
    // expanded pay columns stay null.
    expect(mergedEntry('county-board-of-education').pay).toEqual({ local: true });
    const baldwin = mergedOffice(
      BALDWIN,
      'County Board of Education, Baldwin County School District',
    );
    expect([baldwin.pay_kind, baldwin.pay_amount_cents]).toEqual([null, null]);
    for (const key of SUPERINTENDENT_KEYS) {
      expect(mergedEntry(key).pay, key).toEqual({ local: true });
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // Superintendents: the counties whose law keeps the office elected (§ 16-9-2(b)). Regents: the
    // university boards are appointed, so the state unit has no `university-regent` office.
    // Alabama has no townships.
    const elected = [
      mergedOffice(BIBB, 'Bibb County Superintendent of Education'),
      mergedOffice(CULLMAN, 'Cullman County Superintendent of Education'),
    ];
    expect(elected.map((o) => [o.office_type_id, o.seats])).toEqual([
      ['school-superintendent', 1],
      ['school-superintendent', 1],
    ]);
    expect(officesOf(merged, BALDWIN).map((o) => o.office_type_id)).not.toContain(
      'school-superintendent',
    );
    const stateTypes = officesOf(merged, STATE).map((o) => o.office_type_id);
    expect(stateTypes).not.toContain('university-regent');
    expect(stateTypes).not.toContain('school-superintendent');
    expect(SUPERINTENDENT_KEYS).toHaveLength(36);
  });
});
