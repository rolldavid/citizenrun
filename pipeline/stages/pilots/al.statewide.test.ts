// Alabama's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over two saved districts of each chamber. Stage 2 ran before the state had a template, so
// its refs carry no schedule; the test gives four of them what stage 2 gives a ref from the
// fragment's legislature and federal entries, written by hand. Every expected value below is worked
// by hand from the fragment, the saved units and the cited sections, never computed by the code
// under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { alHolidays } from '@citizenrun/rules/states/al/holidays';
import { alStatewidePart } from '@citizenrun/rules/states/al/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T12:00:00.000Z');
const STATE = 'state:AL';
const STATE_DISTRICT = 'tiger:state:01';

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !alStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !alStatewidePart.trackSets.includes(id)),
  };
}

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'al_partisan', partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'al_biennial' };
/** A chamber's ref: one group of every district, elected every fourth year from 2022 (§ 46(a)). */
const CHAMBER: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'al_quadrennial',
  stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
  stagger_group: 'A',
  term_years: 4,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:01001': CHAMBER,
  'tiger:sldl:01001': CHAMBER,
  'tiger:cd:0101': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AL',
    holidays: alHolidays,
    parts: [alStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'al-statewide-'));
  const templatePath = join(dir, 'al.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, ...BIENNIAL };
    }
    return ref;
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

function dates(slug: string): readonly string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function stateOffice(title: string): string {
  const office = officesOf(run, STATE).find((o) => o.title === title);
  return office?.slug ?? '';
}

/** An even year's contests as the window lists them: each party's primary and runoff, the general. */
const cycle = (primary: string, runoff: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff republican`,
  `${general} general`,
];
// The window runs from 2025-11-05 (400 days back) to 2029-12-09.
// 2026: the Tuesday before Memorial Day (25 May) is 19 May (§ 17-13-3(a) as amended by Act
// 2025-283); the runoff four Tuesdays later, 16 June; the general on 3 November.
const Y2026 = cycle('2026-05-19', '2026-06-16', '2026-11-03');
// 2028, a presidential year: the first Tuesday in March, 7 March (§ 17-13-3(b)); the runoff four
// Tuesdays later, 4 April; the general on 7 November.
const Y2028 = cycle('2028-03-07', '2028-04-04', '2028-11-07');

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Alabama'],
  ['statewide-executive-other', 'Commissioner of Agriculture and Industries of Alabama'],
  ['governor', 'Governor of Alabama'],
  ['statewide-executive-other', 'Lieutenant Governor of Alabama'],
  ['secretary-of-state', 'Secretary of State of Alabama'],
  ['statewide-executive-other', 'State Auditor of Alabama'],
  ['state-treasurer', 'State Treasurer of Alabama'],
] as const;

const COMMISSION = [
  'President, Public Service Commission',
  'Public Service Commissioner, Place 1',
  'Public Service Commissioner, Place 2',
] as const;

describe('AL statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'AL' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'AL',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.statewide.map((entry) => entry.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
      'state-auditor',
      'commissioner-of-agriculture-and-industries',
      'public-service-commission-president',
      'public-service-commission-place-1',
      'public-service-commission-place-2',
      'public-service-commission-district-1',
      'public-service-commission-district-2',
      'public-service-commission-district-3',
      'public-service-commission-district-4',
      'public-service-commission-district-5',
      'public-service-commission-district-6',
      'public-service-commission-district-7',
      'trs-board-elected-trustees',
      'ers-board-state-employee-trustees',
      'ers-board-retiree-trustees',
      'ers-board-local-employer-trustees',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of alStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of alStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE);
    const executives = state
      .filter((o) => EXECUTIVES.some(([, title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual(EXECUTIVES.map(([type, title]) => [type, title, 1, STATE_DISTRICT]));
    // Stage 2's refs: 35 Senate districts, 105 House districts, 7 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 105, 7, 2]);
  });

  it('retirement-system trustees have their seats and no election', () => {
    // § 16-25-19(b)(4): twelve elected trustees of the Teachers' Retirement System; § 36-27-23(b):
    // two by the state employees, two by the retired beneficiaries and four by the employees of
    // participating local employers. Each Board of Control holds its own ballot, so no election.
    const trustees = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'pension-board')
      .map((o) => [o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(trustees).toEqual([
      [
        "Employees' Retirement System Board of Control, trustees elected by the employees of participating local employers",
        4,
        STATE_DISTRICT,
      ],
      [
        "Employees' Retirement System Board of Control, trustees elected by the retired beneficiaries",
        2,
        STATE_DISTRICT,
      ],
      [
        "Employees' Retirement System Board of Control, trustees elected by the state employees",
        2,
        STATE_DISTRICT,
      ],
      [
        "Teachers' Retirement System Board of Control, trustees elected by the members of the system",
        12,
        STATE_DISTRICT,
      ],
    ]);
    for (const [title] of trustees) {
      expect(dates(stateOffice(String(title))), String(title)).toEqual([]);
    }
  });

  it('the Public Service Commission is statewide', () => {
    // A president and two associates, each elected by the qualified electors of the state
    // (§ 37-1-3(a)(2)).
    const seats = officesOf(run, STATE)
      .filter((o) => (COMMISSION as readonly string[]).includes(o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(seats).toEqual(
      COMMISSION.map((title) => ['utility-commission', title, 1, STATE_DISTRICT]),
    );
  });

  it('a commissioner for each congressional district', () => {
    // § 37-1-3(b)(1) as amended in 2026: each commissioner is elected by the voters of a district
    // identical to a congressional district, seven in all (§ 37-1-1). Until the district mapper
    // places them, each district falls back to the state.
    const districts = officesOf(run, STATE)
      .filter((o) => o.title.startsWith('Public Service Commissioner, District'))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(districts).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => [
        'utility-commission',
        `Public Service Commissioner, District ${String(n)}`,
        1,
        `parent_fallback:${STATE}:district-${String(n)}`,
      ]),
    );
    // The Seventh District elects first in November 2028 (§ 37-1-3(b)(3)b.); the Second in 2030,
    // after the window; the Act names no year for the others.
    expect(dates(stateOffice('Public Service Commissioner, District 7'))).toEqual(Y2028);
    expect(dates(stateOffice('Public Service Commissioner, District 2'))).toEqual(
      cycle('2030-05-21', '2030-06-18', '2030-11-05'),
    );
    for (const n of [1, 3, 4, 5, 6]) {
      expect(dates(stateOffice(`Public Service Commissioner, District ${String(n)}`))).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The executive officers are elected in 1902 and every fourth year (Const. § 114): 2026 only
    // in the window.
    const y2030 = cycle('2030-05-21', '2030-06-18', '2030-11-05');
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual([...Y2026, ...y2030]);
    }
    // The president was last elected statewide in 2024, before the window (§ 37-1-3(a)(2) as
    // amended: every four years from 1940 until 2028); the associates in 2022 and 2026.
    expect(dates(stateOffice(COMMISSION[0]))).toEqual([]);
    expect(dates(stateOffice(COMMISSION[1]))).toEqual(Y2026);
    expect(dates(stateOffice(COMMISSION[2]))).toEqual(Y2026);
    // The Legislature: 1906 and every fourth year (Const. § 46(a)), so 2026 only.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:01001').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:01001').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    // The seats in Congress: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:0101').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, ...cycle('2032-03-02', '2032-03-30', '2032-11-02')]);
  });

  it('the 2026 papers of a state senator', () => {
    // The 2026 Administrative Calendar: a party candidate's declaration with the state party chair
    // by 5 PM on Friday 23 January (116 days before the primary); an independent's petition with
    // the Secretary of State by 5 PM on the day of the primary. A runoff takes no filing.
    const senator = refOf((r) => r.district_key === 'tiger:sldu:01001');
    const elections = electionsOf(run, senator.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const runoff = elections.find((e) => e.kind === 'primary_runoff');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', null, '2026-01-23', '17:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-05-19', '17:00', null],
    ]);
    expect(shape(runoff?.source_key)).toEqual([]);
  });

  it('House and Senate districts elect one member each', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:01001',
      'tiger:sldl:01105',
      'tiger:sldu:01001',
      'tiger:sldu:01035',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'AL',
        stateFips: '01',
        stateName: 'Alabama',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const offices = known.offices
      .filter((o) => o.office_type_id === 'state-house' || o.office_type_id === 'state-senate')
      .map((o) => [o.district_key, o.title, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(offices).toEqual([
      ['tiger:sldl:01001', 'State Representative, District 1', 1],
      ['tiger:sldl:01105', 'State Representative, District 105', 1],
      ['tiger:sldu:01001', 'State Senator, District 1', 1],
      ['tiger:sldu:01035', 'State Senator, District 35', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .sort((a, b) => (a.district_key < b.district_key ? -1 : 1))
      .map((r) => [r.district_key, r.seats, r.schedule, r.stagger, r.term_years]);
    const group = [{ group: 'A', seats: 1, every: 4, first: 2022 }];
    expect(chamberRefs).toEqual([
      ['tiger:sldl:01001', 1, 'al_quadrennial', group, 4],
      ['tiger:sldl:01105', 1, 'al_quadrennial', group, 4],
      ['tiger:sldu:01001', 1, 'al_quadrennial', group, 4],
      ['tiger:sldu:01035', 1, 'al_quadrennial', group, 4],
    ]);
  });
});

describe('Alabama statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'al');
  const CONST =
    'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
  const ACT_2026 =
    'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2026RS/HB475-enr.pdf';
  const TRUSTEES = [
    'trs-board-elected-trustees',
    'ers-board-state-employee-trustees',
    'ers-board-retiree-trustees',
    'ers-board-local-employer-trustees',
  ] as const;

  let merged: PilotRun;
  let ownKeys: readonly string[];

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: alRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const own = await readFile(FRAGMENT, 'utf8');
    ownKeys = [...own.matchAll(/^ {2}- key: '([a-z0-9-]+)'$/gm)].map((m) => m[1] ?? '');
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
    expect(text).toContain('Ala. Const. § 219.06(c)');
  });

  it('statute powers carry their quotes', () => {
    // The veto (Const. § 125), a seat on the Alabama Trust Fund's board (§ 219.02, § 3(a)) and the
    // appointment of the Secretary of Energy who directs the Public Service Commission (§ 37-1-12 as
    // amended in 2026).
    expect(powerRows('Governor of Alabama').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['public-fund-investment', 2, CONST],
      ['state-legislation', 2, CONST],
      ['utility-rates', 1, ACT_2026],
    ]);
    // Two of the Trust Fund's nine trustees, and a vote in the Senate only on a tie (§ 117).
    expect(powerRows('Lieutenant Governor of Alabama').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['public-fund-investment', 1, CONST],
      ['state-legislation', 1, CONST],
    ]);
    // The Treasurer alone manages and invests the penny trust fund (§ 219.06(c)).
    expect(powerRows('State Treasurer of Alabama').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['public-fund-investment', 3, CONST],
    ]);
    // The boards of control manage the retirement systems' assets (§ 138.03).
    for (const key of TRUSTEES) {
      expect(
        powerRows(mergedEntry(key).title).map((r) => [r[0], r[1], r[2]]),
        key,
      ).toEqual([['pension-investment', 3, CONST]]);
    }
    // Each row carries its entry's quote and source.
    for (const key of ['governor', 'lieutenant-governor', 'state-treasurer', ...TRUSTEES]) {
      const entry = mergedEntry(key);
      expect(powerRows(entry.title), key).toEqual(asRows(entry.powers));
    }
    expect(powerRows('State Treasurer of Alabama')[0]?.[3]).toBe(
      '(c) Funds in the penny trust fund are to be managed and invested by the state treasurer who may receive funds from any source not prohibited by law.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Governor's national default is carried with the veto's quote, not as a default.
    expect(powerRows('Governor of Alabama').find((r) => r[0] === 'state-legislation')?.[3]).toMatch(
      /^Every bill which shall have passed both houses of the legislature/,
    );
    // The Secretary of State has no `powers` of its own, so it keeps its type's national defaults,
    // with no quote.
    expect(mergedEntry('secretary-of-state').powers).toEqual([]);
    expect(powerRows('Secretary of State of Alabama')).toEqual([
      ['election-administration', 3, null, null],
      ['election-rules-enforcement', 3, null, null],
    ]);
    // The Public Service Commission carries its HB 475 rate-freeze and resource-planning rows,
    // replacing its type's national defaults (so `large-load-contracts` is not carried).
    expect(
      mergedEntry('public-service-commission-president').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
        p.source_url,
      ]),
    ).toEqual([
      ['utility-rates', 3, 'Ala. Code § 37-1-81.1(a) (2026RS HB 475 Enrolled)', ACT_2026],
      ['utility-resource-plans', 2, 'Ala. Code § 37-1-81.2 (2026RS HB 475 Enrolled)', ACT_2026],
    ]);
    expect(powerRows('President, Public Service Commission')).toEqual([
      [
        'utility-rates',
        3,
        ACT_2026,
        'The retail base rates established and in place on October 1, 2026 for each utility that is regulated by the commission and that provides retail electric service may not be increased before January 1, 2029.',
      ],
      [
        'utility-resource-plans',
        2,
        ACT_2026,
        'The commissioners and staff of the commission shall convene at least one public meeting per calendar year with utility representatives to provide information to the public on cost trends, reliability, resilience, general infrastructure investment plans, economic development impacts, security of the power grid, national trends in energy production, and other regulatory issues',
      ],
    ]);
    // The Treasurer's default `pension-investment` is not carried: the list replaces the defaults.
    expect(powerRows('State Treasurer of Alabama').map((r) => r[0])).toEqual([
      'public-fund-investment',
    ]);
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
    // Const. § 47 (age; three years in the state and one in the district), § 54 (expelled for
    // corruption), § 60 (convicted of an infamous crime) and § 280 (no federal office of profit) as
    // the job restriction. The chambers set the `other` kind, so the common row of the same kind
    // does not merge in; § 60 is written on each chamber for that reason.
    const rest = [
      [
        'residency',
        'a citizen and resident of Alabama for three years and a resident of the district for one year before the election',
      ],
      [
        'outside_employment_ban',
        'may not hold an office of profit under the United States, other than a postmastership paid no more than $200 a year, while holding an office of profit under Alabama',
      ],
      ['other', 'not expelled from either house for corruption'],
      [
        'other',
        'not convicted of embezzlement of public money, bribery, perjury or another infamous crime',
      ],
    ];
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual([['min_age', age], ...rest]);
    }
    for (const chamber of merged.template.template.legislature) {
      expect(
        [...chamber.eligibility, ...chamber.job_restrictions].map((e) => [e.kind, e.citation]),
        chamber.office_type,
      ).toEqual([
        ['min_age', 'Ala. Const. § 47'],
        ['residency', 'Ala. Const. § 47'],
        ['other', 'Ala. Const. § 54'],
        ['other', 'Ala. Const. § 60'],
        ['outside_employment_ban', 'Ala. Const. § 280'],
      ]);
      expect(chamber.job_restrictions[0]?.source_url).toBe(CONST);
    }
  });

  it('term starts follow the constitution where statable and stay unset otherwise', () => {
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        kind: 'days_after_election',
        days: 1,
        nth_weekday: null,
      });
    }
    expect(ownKeys).toHaveLength(21);
    const constitutionalExecutives = new Set([
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
      'state-auditor',
      'commissioner-of-agriculture-and-industries',
    ]);
    const pscKeys = new Set([
      'public-service-commission-president',
      'public-service-commission-place-1',
      'public-service-commission-place-2',
      'public-service-commission-district-1',
      'public-service-commission-district-2',
      'public-service-commission-district-3',
      'public-service-commission-district-4',
      'public-service-commission-district-5',
      'public-service-commission-district-6',
      'public-service-commission-district-7',
    ]);
    for (const key of ownKeys) {
      const start = mergedEntry(key).term_start;
      if (constitutionalExecutives.has(key)) {
        expect(start?.value, key).toEqual({
          kind: 'on_or_after',
          month: 1,
          from_day: 14,
          weekday: 'mon',
          year_offset: 1,
        });
        expect(start?.citation, key).toBe('Ala. Const. § 116');
      } else if (pscKeys.has(key)) {
        expect(start?.value, key).toEqual({
          kind: 'on_or_after',
          month: 1,
          from_day: 14,
          weekday: 'mon',
          year_offset: 1,
        });
        expect(start?.citation, key).toBe('Ala. Code 37-1-3(c)');
      } else {
        expect(start, key).toBeNull();
      }
    }
    expect(mergedEntry('governor').roster_url).toBe('https://governor.alabama.gov/');
  });
});
