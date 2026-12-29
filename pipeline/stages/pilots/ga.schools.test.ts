// Georgia's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, its entries read against the local Acts and O.C.G.A.
// 21-2-9, and expanded over the captured school systems of Cobb and Gwinnett counties (Cobb County,
// Marietta City, Gwinnett County and Buford City). Every expected value below is written by hand
// from the fragment, the saved units and the cited sections, never computed by the code under
// test. Only this family's entries are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { gaRules } from '@citizenrun/rules/states/ga';
import { gaSchoolsPart } from '@citizenrun/rules/states/ga/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'schools');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

const GWINNETT = 'census:178656'; // Gwinnett County School District: its Act read
const BUFORD = 'census:116110'; // Buford City School District (Gwinnett County): no Act read
const COBB = 'census:203044'; // Cobb County School District: no Act read
const MARIETTA = 'census:210161'; // Marietta City School District (Cobb County): no Act read

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'gwinnett-county-board-of-education',
  'dekalb-county-board-of-education',
  'fulton-county-board-of-education',
  'state-school-superintendent',
]);

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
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
    state: 'GA',
    holidays: (year) => ({ state: 'GA', year, holidays: federalHolidays(year) }),
    parts: [gaSchoolsPart, stubbedSectionsPart(template, gaSchoolsPart)],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'ga-schools-'));
  const templatePath = join(tmp, 'ga.yaml');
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

/** This family's offices of a unit (and step 3's placeholder): title, type, seats, placeholder, district. */
function unitOffices(key: string) {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key]);
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(slug: string) {
  return electionsOf(run, slug).map((e) => [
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

describe('GA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'GA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", () => {
    const named = templateOfficeEntries(fragment.template)
      .filter(({ entry }) => OWN_KEYS.has(entry.key))
      .map(({ entry }) => [entry.key, entry.schedule, entry.track_set]);
    expect(named).toEqual([
      ['gwinnett-county-board-of-education', 'ga_school_nonpartisan', 'ga_school_nonpartisan'],
      ['dekalb-county-board-of-education', 'ga_school_nonpartisan', 'ga_school_nonpartisan'],
      ['fulton-county-board-of-education', 'ga_school_nonpartisan', 'ga_school_nonpartisan'],
      ['state-school-superintendent', 'ga_school_superintendent', 'ga_school_partisan'],
    ]);
    const schedules = new Set(named.map(([, schedule]) => schedule));
    const trackSets = new Set(named.map(([, , trackSet]) => trackSet));
    expect([...schedules].sort()).toEqual([...gaSchoolsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...gaSchoolsPart.trackSets].sort());
  });

  it('the school district type is elected, with no placeholder entry', () => {
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    const type = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(type?.elected.value).toBe(true);
    expect(type?.elected.citation).toBe('O.C.G.A. § 21-2-9(b)');
    expect(type?.school_levels).toBeNull();
    // No uniform board: every system whose Act was not read is placed per unit (PIPE-expand step 3).
    expect(type?.offices.some((o) => o.placeholder === true)).toBe(false);
    expect(type?.offices.map((o) => [o.key, o.applies_to?.name_pattern])).toEqual([
      ['gwinnett-county-board-of-education', '^Gwinnett County School District$'],
      ['dekalb-county-board-of-education', '^DeKalb County School District$'],
      ['fulton-county-board-of-education', '^Fulton County School District$'],
      ['hancock-county-board-of-education', '^Hancock County School District$'],
      ['hancock-county-board-of-education-chair', '^Hancock County School District$'],
      ['sumter-county-board-of-education', '^Sumter County School District$'],
      ['washington-county-board-of-education', '^Washington County School District$'],
      ['washington-county-board-of-education-chair', '^Washington County School District$'],
      ['emanuel-county-board-of-education', '^Emanuel County School District$'],
      ['jasper-county-board-of-education', '^Jasper County School District$'],
      ['liberty-county-board-of-education', '^Liberty County School District$'],
      ['liberty-county-board-of-education-chair', '^Liberty County School District$'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Gwinnett: five members, one from each education district (HB 872), on districts that fall
    // back to the system's area until they are drawn.
    expect(unitOffices(GWINNETT)).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        `Gwinnett County Board of Education Member, District ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${GWINNETT}:district-${String(n)}`,
      ]),
    );
    // A system whose Act was not read: one placeholder office, decided for the unit (step 3).
    expect(unitOffices(COBB)).toEqual([
      ['Cobb County School District', 'school-board', 1, true, 'tiger:unsd:1301290'],
    ]);
    expect(unitOffices(MARIETTA)).toEqual([
      [
        'Marietta City School District',
        'school-board',
        1,
        true,
        expect.stringMatching(/^tiger:unsd:/),
      ],
    ]);
    expect(unitOffices(BUFORD)).toEqual([
      [
        'Buford City School District',
        'school-board',
        1,
        true,
        expect.stringMatching(/^tiger:unsd:/),
      ],
    ]);
  });

  it('the Gwinnett board follows its Act', () => {
    const district3 = officeTitled('Gwinnett County Board of Education Member, District 3');
    expect(district3.body_size).toBe(5);
    expect(district3.term_years).toBe(4);
    // SB 369 (2022): every election of the board is nonpartisan (21-2-139).
    expect(district3.partisan).toBe(false);
    expect(district3.pay_annual_cents).toBeNull();
  });

  it('a placeholder board has every act-on field empty', () => {
    const cobb = officeTitled('Cobb County School District');
    expect([cobb.term_years, cobb.partisan, cobb.body_size, cobb.pay_annual_cents]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('the State School Superintendent is a statewide entry with its official roster', () => {
    expect(
      fragment.template.statewide
        .filter((e) => OWN_KEYS.has(e.key))
        .map((e) => [e.key, e.office_type, e.wikidata_position, e.roster_url, e.district]),
    ).toEqual([
      [
        'state-school-superintendent',
        'state-education-board',
        null,
        'https://gadoe.org/about/superintendent/',
        null,
      ],
    ]);
    expect(unitOffices('state:GA')).toEqual([
      ['State School Superintendent', 'state-education-board', 1, false, 'tiger:state:13'],
    ]);
    expect(officeTitled('State School Superintendent').partisan).toBe(true);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2024-12-11 to 2029-01-14. No board key has a cited cycle and the saved
    // offices carry no result-derived one, so no board election is generated (D-923).
    for (let n = 1; n <= 5; n++) {
      const office = officeTitled(
        `Gwinnett County Board of Education Member, District ${String(n)}`,
      );
      expect(elections(office.slug)).toEqual([]);
    }
    expect(elections(officeTitled('Cobb County School District').slug)).toEqual([]);
    // The superintendent in 2026, the year the sample ballots list it: the Democratic and
    // Republican primaries on 19 May (qualifying 2 to 6 March, noon), their runoffs on 16 June, the
    // November election on 3 November (the independent notice in the week of 2 March, the petition
    // due 14 July) and its runoff on 1 December. No runoff takes a filing.
    const primary = (party: string) => [
      '2026-05-19',
      'primary',
      party,
      ['party_primary', '2026-03-02', '2026-03-06', '12:00', null],
    ];
    expect(elections(officeTitled('State School Superintendent').slug)).toEqual([
      primary('democratic'),
      primary('republican'),
      ['2026-06-16', 'primary_runoff', 'democratic'],
      ['2026-06-16', 'primary_runoff', 'republican'],
      [
        '2026-11-03',
        'general',
        null,
        ['independent', '2026-03-02', '2026-03-06', '12:00', '2026-07-14'],
      ],
      ['2026-12-01', 'general_runoff', null],
    ]);
  });
});

// The statute pass (D-942): the merged template with the registered module, over the wave's saved
// units (Gwinnett and the state) and the statute pass's own (the Fulton and DeKalb county school
// systems and the state). Every expected value is written by hand from the Constitution's
// paragraphs and the two 2024 local Acts the fragment cites.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ga');
const STATUTE_FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ga',
  'statute',
  'schools',
);
const CONSTITUTION =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0';
const SB531 = 'https://gov.georgia.gov/document/2024-signed-legislation/sb-531/download';
const HB1480 = 'https://gov.georgia.gov/document/2024-signed-legislation/hb-1480/download';

type PowerRow = readonly [string, number, string | null, string | null];

/** Every board of education: Art. VIII, Sec. V, Para. II and Sec. VI, Para. I(a). */
const BOARD_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    2,
    CONSTITUTION,
    'The board of education of each school system shall annually certify to its fiscal authority or authorities a school tax not greater than 20 mills per dollar for the support and maintenance of education.',
  ],
  [
    'school-governance',
    3,
    CONSTITUTION,
    'Each school system shall be under the management and control of a board of education, the members of which shall be elected as provided by law.',
  ],
];

/** The State School Superintendent: Art. VIII, Sec. III, Para. I. */
const SUPERINTENDENT_POWERS: readonly PowerRow[] = [
  [
    'state-education-policy',
    2,
    CONSTITUTION,
    'There shall be a State School Superintendent, who shall be the executive officer of the State Board of Education, elected at the same time and in the same manner and for the same term as that of the Governor.',
  ],
];

function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

describe('Georgia statute pass, school', () => {
  let wave: PilotRun;
  let statute: PilotRun;

  beforeAll(async () => {
    const units: PilotUnits = await loadPilotUnits(FIXTURE);
    wave = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: gaRules,
      units,
      today: TODAY,
      now: NOW,
    });
    statute = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: gaRules,
      units: await loadPilotUnits(STATUTE_FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  function office(of: PilotRun, title: string) {
    const found = of.expand.offices.filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function entry(key: string) {
    const found = templateOfficeEntries(wave.template.template).find(
      (e) => e.entry.key === key,
    )?.entry;
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function powerRows(of: PilotRun, slug: string): PowerRow[] {
    return of.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPowerId);
  }

  it('statute powers carry their quotes', () => {
    const boards: readonly (readonly [PilotRun, string, string])[] = [
      [
        wave,
        'gwinnett-county-board-of-education',
        'Gwinnett County Board of Education Member, District 2',
      ],
      [
        statute,
        'dekalb-county-board-of-education',
        'DeKalb County Board of Education Member, District 4',
      ],
      [
        statute,
        'fulton-county-board-of-education',
        'Fulton County Board of Education Member, District 7',
      ],
    ];
    for (const [run, key, title] of boards) {
      expect(
        entry(key)
          .powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote])
          .sort(byPowerId),
        key,
      ).toEqual(BOARD_POWERS);
      expect(powerRows(run, office(run, title).slug), title).toEqual(BOARD_POWERS);
    }
    expect(entry('state-school-superintendent').powers.map((p) => p.citation)).toEqual([
      'Ga. Const. Art. VIII, Sec. III, Para. I',
    ]);
    expect(powerRows(wave, office(wave, 'State School Superintendent').slug)).toEqual(
      SUPERINTENDENT_POWERS,
    );
  });

  it('a unit placeholder takes none of the statute powers', () => {
    // Cobb County's system has no Act read: step 3's placeholder office, with no power rows.
    expect(powerRows(wave, office(wave, 'Cobb County School District').slug)).toEqual([]);
  });

  it('board members reside in the school system', () => {
    for (const key of [
      'gwinnett-county-board-of-education',
      'dekalb-county-board-of-education',
      'fulton-county-board-of-education',
    ]) {
      expect(
        entry(key).eligibility.map((e) => [e.kind, e.value, e.source_url, e.citation]),
        key,
      ).toEqual([
        [
          'residency',
          'resident of the territory of the school system',
          CONSTITUTION,
          'Ga. Const. Art. VIII, Sec. V, Para. II',
        ],
      ]);
    }
  });

  it('school and district pay and ceilings', () => {
    // DeKalb (SB 531, 2024): $25,000.00 a year for the chairperson and each member. Fulton (HB 1480,
    // 2024): $24,900.00 a year for each member and the president. Gwinnett's board fixes its own
    // members' pay. No general statute caps any of the three, so no maximum is written.
    const paid: readonly (readonly [string, number, string, string])[] = [
      [
        'DeKalb County Board of Education Member, District 1',
        2500000,
        SB531,
        'dekalb-county-board-of-education',
      ],
      [
        'Fulton County Board of Education Member, District 3',
        2490000,
        HB1480,
        'fulton-county-board-of-education',
      ],
    ];
    for (const [title, cents, url, key] of paid) {
      const pay = entry(key).pay;
      expect(
        pay !== null && 'kind' in pay
          ? [pay.kind, pay.amount_cents, pay.period, pay.source_url]
          : pay,
        key,
      ).toEqual(['salary', cents, 'year', url]);
      const o = office(statute, title);
      expect(
        [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_max_cents, o.pay_max_period],
        title,
      ).toEqual(['salary', cents, 'year', null, null]);
    }
    expect(entry('gwinnett-county-board-of-education').pay).toEqual({ local: true });
    const gwinnett = office(wave, 'Gwinnett County Board of Education Member, District 1');
    expect([gwinnett.pay_kind, gwinnett.pay_amount_cents, gwinnett.pay_max_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });
});
