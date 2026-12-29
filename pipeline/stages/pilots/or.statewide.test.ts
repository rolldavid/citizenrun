// Oregon's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over two saved districts. Stage 2 ran before the state had a template, so its refs carry
// no schedule; the test gives three of them what stage 2 gives a ref from the fragment's legislature
// and federal entries, written by hand. Every expected value below is worked by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The
// test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orRules } from '@citizenrun/rules/states/or';
import { orHolidays } from '@citizenrun/rules/states/or/holidays';
import { orStatewidePart } from '@citizenrun/rules/states/or/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const STATE = 'state:OR';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template that this
 * part does not export, answered with no contest and no track: no assertion reads them. The
 * fixture's `or_nonpartisan` and `or_partisan` are this part's own.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['or_county_general', 'or_local_odd', 'or_state_primary', 'or_state_general'],
  trackSets: ['or_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'OR',
  holidays: orHolidays,
  parts: [orStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 13 is of the class elected in 2026 and every four years.
  'tiger:sldu:41013': {
    schedule: 'or_legislature',
    track_set: 'or_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2026 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:41025': {
    schedule: 'or_legislature',
    track_set: 'or_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:4101': { schedule: 'or_federal', track_set: 'or_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'or-statewide-'));
  const templatePath = join(dir, 'or.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    return own === undefined ? ref : { ...ref, ...own };
  });
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: { ...units, knownRefs: refs },
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function refOf(predicate: (ref: OfficeRefRow) => boolean): OfficeRefRow {
  const found = refs.filter(predicate);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error('no such ref');
  }
  return only;
}

function stateOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(slug: string): readonly string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function entry(key: string) {
  const found = fragment.template.statewide.filter((e) => e.key === key);
  expect(found, key).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return only;
}

const Y2026 = [
  '2026-05-19 primary democratic',
  '2026-05-19 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-05-16 primary democratic',
  '2028-05-16 primary republican',
  '2028-11-07 general',
];

const EXECUTIVES = [
  ['governor', 'governor', 'Governor of Oregon', 'or_governor', 2022],
  ['secretary-of-state', 'secretary-of-state', 'Oregon Secretary of State', 'or_executive', 2024],
  ['state-treasurer', 'state-treasurer', 'Oregon State Treasurer', 'or_executive', 2024],
  ['attorney-general', 'attorney-general', 'Attorney General of Oregon', 'or_executive', 2024],
] as const;
const COMMISSIONER = 'Commissioner of the Bureau of Labor and Industries';

describe('OR statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'OR' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'OR',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id of the part is named by the fragment, and every id it names is the part’s', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const named = new Set(
      [...text.matchAll(/(?:schedule|track_set): '([a-z0-9_]+)'/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...orStatewidePart.schedules, ...orStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide offices', () => {
    // Or. Const. art. V, § 1 and art. VI, § 1; ORS 180.020 and 651.030. Oregon has no lieutenant
    // governor; the Superintendent of Public Instruction is the Governor (ORS 326.300), the
    // schools family's to record.
    expect(
      fragment.template.statewide.map((e) => [
        e.key,
        e.office_type,
        e.title,
        e.schedule,
        e.track_set,
      ]),
    ).toEqual([
      ...EXECUTIVES.map(([key, type, title, schedule]) => [
        key,
        type,
        title,
        schedule,
        'or_partisan',
      ]),
      [
        'labor-commissioner',
        'labor-commissioner',
        COMMISSIONER,
        'or_labor_commissioner',
        'or_nonpartisan',
      ],
    ]);
    for (const [key, , , , first] of EXECUTIVES) {
      expect(entry(key).stagger).toEqual([{ group: 'A', seats: 1, every: 4, first }]);
      expect(entry(key).term_years?.value).toBe(4);
      expect(entry(key).partisan?.value).toBe(true);
    }
    // Eight years in any twelve (art. V, § 1; art. VI, § 1); the Attorney General has no limit.
    expect(
      fragment.template.statewide.map((e) => [e.key, e.term_limit_terms?.value ?? null]),
    ).toEqual([
      ['governor', 2],
      ['secretary-of-state', 2],
      ['state-treasurer', 2],
      ['attorney-general', null],
      ['labor-commissioner', null],
    ]);
    expect(entry('governor').term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    });
    for (const key of [
      'secretary-of-state',
      'state-treasurer',
      'attorney-general',
      'labor-commissioner',
    ]) {
      expect(entry(key).term_start?.value).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
    }
    expect(entry('labor-commissioner').partisan?.value).toBe(false);
    expect(entry('labor-commissioner').partisan?.citation).toBe('ORS 249.002(7)');
    // The Open States executives carry no Wikidata position; the treasurer and the commissioner
    // carry their own items.
    expect(
      fragment.template.statewide
        .filter((e) => e.wikidata_position !== null || e.roster_url !== null)
        .map((e) => [e.key, e.wikidata_position, e.roster_url]),
    ).toEqual([
      ['governor', null, 'https://www.oregon.gov/gov/'],
      [
        'state-treasurer',
        'Q7101370',
        'https://www.oregon.gov/treasury/about-treasury/pages/default.aspx',
      ],
      ['labor-commissioner', 'Q7101146', null],
    ]);
    expect(entry('governor').eligibility.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['residency', 'resident of Oregon for the three years before the election'],
      ['other', 'United States citizen'],
      [
        'other',
        'holds no office under the United States or the state, and is no member of Congress',
      ],
    ]);
    // ORS 292.311 fixes the annual salaries of the five statewide executive officers.
    expect(
      fragment.template.statewide.map((e) => [
        e.key,
        e.pay && 'amount_cents' in e.pay ? e.pay.amount_cents : null,
      ]),
    ).toEqual([
      ['governor', 9860000],
      ['secretary-of-state', 7700000],
      ['state-treasurer', 7700000],
      ['attorney-general', 8220000],
      ['labor-commissioner', 7700000],
    ]);
  });

  it('the Senate is elected in two classes', () => {
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    // The 2024 general's senate districts (Blue Book) and the 2026 general ballot's.
    expect(senate?.district_groups).toEqual([
      {
        group: 'A',
        districts: [
          '1',
          '2',
          '5',
          '9',
          '12',
          '14',
          '18',
          '21',
          '22',
          '23',
          '25',
          '27',
          '28',
          '29',
          '30',
        ],
        every: 4,
        first: 2024,
      },
      {
        group: 'B',
        districts: [
          '3',
          '4',
          '6',
          '7',
          '8',
          '10',
          '11',
          '13',
          '15',
          '16',
          '17',
          '19',
          '20',
          '24',
          '26',
        ],
        every: 4,
        first: 2026,
      },
    ]);
    expect(house?.district_groups).toEqual([
      { group: 'A', districts: 'all', every: 2, first: 2024 },
    ]);
    expect([senate?.term_years?.value, house?.term_years?.value]).toEqual([4, 2]);
    for (const chamber of [senate, house]) {
      expect(chamber?.seats_per_district).toBeNull();
      expect(chamber?.term_start?.value).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
      expect(chamber?.pay).toBeNull();
      expect(chamber?.eligibility.map((e) => e.citation)).toEqual([
        'Or. Const. art. IV, § 8(2)',
        'Or. Const. art. IV, § 8(1)(a)(A)',
        'Or. Const. art. IV, § 8(1)(a)(B)',
        'Or. Const. art. IV, § 8(4)',
        'Or. Const. art. IV, § 15',
      ]);
    }
  });

  it('parties, federal offices and the common eligibility', () => {
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(fragment.template.federal.us_house.schedule).toBe('or_federal');
    expect(fragment.template.federal.us_senate.track_set).toBe('or_partisan');
    expect(fragment.template.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['other', 'Or. Const. art. II, § 10'],
    ]);
    expect(fragment.template.calendar_pages.map((p) => [p.url, p.scope])).toEqual([
      ['https://sos.oregon.gov/elections/Documents/current-elections-calendar.pdf', 'state'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The five statewide offices on the state's own district.
    expect(
      officesOf(run, STATE)
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key, o.partisan])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual(
      [
        ...EXECUTIVES.map(([, type, title]) => [title, type, 1, false, 'tiger:state:41', true]),
        [COMMISSIONER, 'labor-commissioner', 1, false, 'tiger:state:41', false],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    // Stage 2's refs: 30 Senate districts, 60 House districts, six congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([30, 60, 6, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-04 to 2029-12-08. The Governor is elected in 2022 and every four
    // years, so 2026: the two major parties' primaries on the third Tuesday in May and the general
    // of 3 November (ORS 254.056); the other executives in 2024 and every four, so 2028.
    const y2030 = [
      '2030-05-21 primary democratic',
      '2030-05-21 primary republican',
      '2030-11-05 general',
    ];
    expect(dates(stateOffice('Governor of Oregon').slug)).toEqual([...Y2026, ...y2030]);
    for (const [, , title, schedule] of EXECUTIVES) {
      if (schedule === 'or_executive') {
        expect(dates(stateOffice(title).slug), title).toEqual(Y2028);
      }
    }
    // The Labor Commissioner: the nonpartisan primary, which a majority wins (249.088), and the
    // general.
    expect(dates(stateOffice(COMMISSIONER).slug)).toEqual([
      '2026-05-19 primary',
      '2026-11-03 general',
      '2030-05-21 primary',
      '2030-11-05 general',
    ]);
    // Senate district 13 is of the 2026 class; House district 25 and congressional district 1 are
    // elected every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:41013').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    for (const key of ['tiger:sldl:41025', 'tiger:cd:4101']) {
      expect(dates(refOf((r) => r.district_key === key).slug), key).toEqual([...Y2026, ...Y2028]);
    }
  });

  it('the 2028 filing tracks of a representative', () => {
    // 2028: the primary May 16; the 250th day before it is September 9, 2027 and the 70th March 7
    // (ORS 249.037 (1)); an incumbent's 77th is February 29 (260.034); withdrawal by the 67th,
    // March 10 (249.170). Certificates of nomination from the 15th day after the primary, May 31,
    // to the 70th before the general of November 7, August 29 (249.722); an incumbent's August 22;
    // withdrawal by September 1 (249.830).
    const representative = refOf((r) => r.district_key === 'tiger:sldl:41025');
    const elections = electionsOf(run, representative.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2028-05-16',
    );
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2028-11-07');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '')
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.petition_due])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(shape(primary?.source_key)).toEqual([
      ['incumbent', '2027-09-09', '2028-02-29', '17:00', null],
      ['party_primary', '2027-09-09', '2028-03-07', '17:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['incumbent', '2028-05-31', '2028-08-22', '17:00', '2028-08-22'],
      ['independent', '2028-05-31', '2028-08-29', '17:00', '2028-08-29'],
    ]);
  });

  it('Senate and House offices per district', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual(['tiger:sldl:41025', 'tiger:sldu:41013']);
    const known = buildKnownBodies(
      await knownInput({
        state: 'OR',
        stateFips: '41',
        stateName: 'Oregon',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    expect(
      known.offices
        .filter((o) => o.office_type_id === 'state-senate' || o.office_type_id === 'state-house')
        .map((o) => [o.district_key, o.title, o.seats])
        .sort(),
    ).toEqual([
      ['tiger:sldl:41025', 'State Representative, District 25', 1],
      ['tiger:sldu:41013', 'State Senator, District 13', 1],
    ]);
    // District 13 falls in the Senate's 2026 class (group B).
    expect(
      known.officeRefs
        .filter((r) => r.office_type_id === 'state-senate' || r.office_type_id === 'state-house')
        .map((r) => [r.district_key, r.schedule, r.track_set, r.stagger_group, r.term_years])
        .sort(),
    ).toEqual([
      ['tiger:sldl:41025', 'or_legislature', 'or_partisan', 'A', 2],
      ['tiger:sldu:41013', 'or_legislature', 'or_partisan', 'B', 4],
    ]);
  });
});

describe('Oregon statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'or');
  const CONST = 'https://www.oregonlegislature.gov/bills_laws/Pages/OrConst.aspx';
  const ORS = (chapter: string) =>
    `https://www.oregonlegislature.gov/bills_laws/ors/ors${chapter}.html`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: orRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function slugOf(title: string): string {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return only.slug;
  }

  function powerRows(title: string): (readonly [string, number, string | null, string | null])[] {
    const slug = slugOf(title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const);
  }

  /** An entry's powers as rows, in the expansion's order (by power id). */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('ORS 651.050(1)');
  });

  it('statute powers carry their quotes', () => {
    // The veto (Const. art. V, sec. 15b(1)) and the State Land Board (art. VIII, sec. 5(1)); the
    // appointment of the Public Utility Commission (ORS 756.014(1)), the director who may be the
    // Insurance Commissioner (705.105), the geology board that administers the department issuing
    // drilling permits (516.080(1)), four of the five voting members of the Oregon Investment
    // Council (293.706(2)) and nine members of the State Board of Education (326.021(1)(c)).
    expect(powerRows('Governor of Oregon').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['insurance-rate-review', 1, ORS('705')],
      ['oil-gas-permits', 1, ORS('516')],
      ['pension-investment', 1, ORS('293')],
      ['public-fund-investment', 1, ORS('293')],
      ['state-education-policy', 1, ORS('326')],
      ['state-land-leasing', 2, CONST],
      ['state-legislation', 2, CONST],
      ['utility-rates', 1, ORS('756')],
    ]);
    // The Secretary directs the county clerks, who conduct elections (246.120), and alone adopts
    // the election rules (246.150); a member of the Land Board.
    expect(powerRows('Oregon Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 2, ORS('246')],
      ['election-rules-enforcement', 3, ORS('246')],
      ['state-land-leasing', 2, CONST],
    ]);
    // The Treasurer votes on the Investment Council (293.706(4)), invests as its investment
    // officer under the council's policies (293.736(1)) and sits on the Land Board.
    expect(powerRows('Oregon State Treasurer').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, ORS('293')],
      ['public-fund-investment', 2, ORS('293')],
      ['state-land-leasing', 2, CONST],
    ]);
    // A prosecution the Governor directs (180.070(1)) and assigned construction wage claims
    // (652.197(3)(b)).
    expect(powerRows('Attorney General of Oregon').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['charging-decisions', 2, ORS('180')],
      ['labor-law-enforcement', 2, ORS('652')],
    ]);
    // The commissioner causes the employment laws to be enforced (651.050).
    expect(powerRows(COMMISSIONER).map((r) => [r[0], r[1], r[2]])).toEqual([
      ['labor-law-enforcement', 3, ORS('651')],
    ]);
    // Each row carries its entry's quote and source.
    for (const [title, key] of [
      ['Governor of Oregon', 'governor'],
      ['Oregon Secretary of State', 'secretary-of-state'],
      ['Oregon State Treasurer', 'state-treasurer'],
      ['Attorney General of Oregon', 'attorney-general'],
      [COMMISSIONER, 'labor-commissioner'],
    ] as const) {
      expect(powerRows(title), key).toEqual(asRows(mergedEntry(key).powers));
    }
    expect(powerRows(COMMISSIONER)[0]?.[3]).toBe(
      'The Commissioner of the Bureau of Labor and Industries shall cause to be enforced: (1) All laws regulating the employment of adults and minors.',
    );
    expect(
      powerRows('Oregon Secretary of State').find(
        (r) => r[0] === 'election-rules-enforcement',
      )?.[3],
    ).toBe(
      'The Secretary of State may adopt rules the secretary considers necessary to facilitate and assist in achieving and maintaining a maximum degree of correctness, impartiality and efficiency in administration of the election laws.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Secretary of State's national default of 3 for election administration is not carried:
    // the county clerks conduct the elections under the Secretary's directives (246.120).
    expect(
      powerRows('Oregon Secretary of State').find((r) => r[0] === 'election-administration')?.[1],
    ).toBe(2);
    // Both chambers carry their national defaults grounded in the constitutional vesting clause.
    expect(
      merged.template.template.legislature.map((c) => c.powers.map((p) => [p.power, p.relevance])),
    ).toEqual([
      [
        ['state-legislation', 2],
        ['state-health-law', 2],
      ],
      [
        ['state-legislation', 2],
        ['state-health-law', 2],
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Const. art. IV, sec. 8(2) (age), 8(1)(a) (citizenship, a year in the district), 8(4) (a
    // felony sentence not completed) and 15 (ten unexcused floor sessions); art. II, sec. 10 (no
    // lucrative office) as the job restriction. The chambers set the `other` kind, so the common
    // row of the same kind does not merge in.
    const expected = [
      ['min_age', '21'],
      ['residency', 'inhabitant of the district for the year before the election'],
      [
        'outside_employment_ban',
        'may not hold a lucrative office or appointment under the United States or Oregon',
      ],
      ['other', 'United States citizen at the time of election'],
      [
        'other',
        'not convicted of a felony whose sentence is not completed before the term would begin',
      ],
      [
        'other',
        'not disqualified for failing to attend ten or more floor sessions without permission or excuse in the current term',
      ],
      [
        'other',
        'holds no other lucrative office at the same time, except as the Constitution permits',
      ],
    ];
    for (const type of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual(expected);
    }
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.job_restrictions.map((e) => [e.kind, e.citation])).toEqual([
        ['outside_employment_ban', 'Or. Const. art. II, § 10'],
      ]);
      expect(
        chamber.eligibility.find((e) => e.citation === 'Or. Const. art. IV, § 8(4)')?.source_url,
      ).toBe(CONST);
    }
  });

  it('terms start as the law says', () => {
    // Const. art. IV, sec. 4(1): a legislator's term commences on the second Monday in January
    // after the election, so the 2026 winners take their seats on 11 January 2027.
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.citation, chamber.office_type).toBe('Or. Const. art. IV, § 4(1)');
      expect(
        chamber.term_start === null ? null : termStartDate(chamber.term_start.value, 2026),
        chamber.office_type,
      ).toBe('2027-01-11');
    }
    // Art. II, sec. 14 and ORS 180.020: the other officers take office on the first Monday in
    // January after the election: 6 January 2025 for the 2024 winners, 4 January 2027 for the
    // commissioner elected in 2026.
    for (const [key, year, day, citation] of [
      ['secretary-of-state', 2024, '2025-01-06', 'Or. Const. art. II, § 14'],
      ['state-treasurer', 2024, '2025-01-06', 'Or. Const. art. II, § 14'],
      ['attorney-general', 2024, '2025-01-06', 'ORS 180.020'],
      ['labor-commissioner', 2026, '2027-01-04', 'Or. Const. art. II, § 14'],
    ] as const) {
      const rule = mergedEntry(key).term_start;
      expect(rule?.citation, key).toBe(citation);
      expect(rule === null ? null : termStartDate(rule.value, year), key).toBe(day);
    }
    const govRule = mergedEntry('governor').term_start;
    expect(govRule?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    });
    expect(govRule === null ? null : termStartDate(govRule.value, 2026)).toBe('2027-01-11');
  });
});
