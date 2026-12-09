// Nevada's statewide family (D-950): its fragment checked alone, the fragment expanded over the saved
// state unit and stage 2's office refs with the family's part, and stage 2's Senate and Assembly
// offices over three saved districts. Stage 2 ran before the state had a template, so its refs carry
// no schedule; the test gives four of them what stage 2 gives a ref from the fragment's legislature
// and federal entries, written by hand. Every expected value below is worked by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The
// test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nvHolidays } from '@citizenrun/rules/states/nv/holidays';
import { nvStatewidePart } from '@citizenrun/rules/states/nv/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const STATE = 'state:NV';

const OWN_IDS: ReadonlySet<string> = new Set([
  ...nvStatewidePart.schedules,
  ...nvStatewidePart.trackSets,
]);

/** The ids a text names in `schedule` and `track_set`. */
function namedIds(text: string, key: 'schedule' | 'track_set'): string[] {
  return [
    ...new Set(
      [...text.matchAll(new RegExp(`${key}: '?([a-z0-9_]+)'?`, 'g'))].map((m) => m[1] ?? ''),
    ),
  ];
}

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template, answered with
 * no contest and no track: no assertion reads them.
 */
function stubSections(text: string): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: namedIds(text, 'schedule').filter((id) => !OWN_IDS.has(id)),
    trackSets: namedIds(text, 'track_set').filter((id) => !OWN_IDS.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const EVERY_EVEN_YEAR = [{ group: 'A', seats: 1, every: 2, first: 2024 }];
const SENATE_HALVES = [
  { group: 'A', seats: 1, every: 4, first: 2022 },
  { group: 'B', seats: 1, every: 4, first: 2024 },
];

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate District 1 elected its senator on November 3, 2020: group B (2024, 2028).
  'tiger:sldu:32001': {
    schedule: 'nv_legislature',
    track_set: 'nv_partisan',
    partisan: true,
    stagger: SENATE_HALVES,
    stagger_group: 'B',
    term_years: 4,
  },
  // Senate District 2: group A (2022, 2026).
  'tiger:sldu:32002': {
    schedule: 'nv_legislature',
    track_set: 'nv_partisan',
    partisan: true,
    stagger: SENATE_HALVES,
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:sldl:32001': {
    schedule: 'nv_legislature',
    track_set: 'nv_partisan',
    partisan: true,
    stagger: EVERY_EVEN_YEAR,
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:3201': { schedule: 'nv_federal', track_set: 'nv_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NV',
    holidays: nvHolidays,
    parts: [nvStatewidePart, stubSections(fragment.text)],
  });
  dir = await mkdtemp(join(tmpdir(), 'nv-statewide-'));
  const templatePath = join(dir, 'nv.yaml');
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
  '2026-06-09 primary democratic',
  '2026-06-09 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-06-13 primary democratic',
  '2028-06-13 primary republican',
  '2028-11-07 general',
];

const EXECUTIVES = [
  ['governor', 'governor', 'Governor of Nevada'],
  ['lieutenant-governor', 'statewide-executive-other', 'Lieutenant Governor of Nevada'],
  ['secretary-of-state', 'secretary-of-state', 'Nevada Secretary of State'],
  ['state-treasurer', 'state-treasurer', 'Nevada State Treasurer'],
  ['state-controller', 'state-treasurer', 'Nevada State Controller'],
  ['attorney-general', 'attorney-general', 'Attorney General of Nevada'],
] as const;

describe('NV statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NV' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NV',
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
    expect([...named].sort()).toEqual([...OWN_IDS].sort());
  });

  it('the statewide offices', () => {
    // Nev. Const. art. 5, §§ 2, 17 and 19; the Board of Regents and the State Board of Education
    // are the schools family's, the appellate courts the courts family's.
    expect(
      fragment.template.statewide.map((e) => [
        e.key,
        e.office_type,
        e.title,
        e.schedule,
        e.track_set,
      ]),
    ).toEqual(
      EXECUTIVES.map(([key, type, title]) => [key, type, title, 'nv_executive', 'nv_partisan']),
    );
    for (const [key] of EXECUTIVES) {
      // Four-year terms, chosen at the general election of 1866 and every fourth year: 2026.
      expect(entry(key).stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 2026 }]);
      expect(entry(key).term_years?.value).toBe(4);
      expect(entry(key).pay).toBeNull();
    }
    // Art. 5, § 3 and § 19(2): no one is elected Governor, or to the four other offices, more
    // than twice; the Lieutenant Governor's limit is left null.
    expect(EXECUTIVES.map(([key]) => [key, entry(key).term_limit_terms?.value ?? null])).toEqual([
      ['governor', 2],
      ['lieutenant-governor', null],
      ['secretary-of-state', 2],
      ['state-treasurer', 2],
      ['state-controller', 2],
      ['attorney-general', 2],
    ]);
    // NRS 223.030 and 224.030: the oath on the first Monday of January after the election.
    for (const key of ['governor', 'lieutenant-governor']) {
      expect(entry(key).term_start?.value).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
    }
    expect(entry('secretary-of-state').term_start).toBeNull();
    // The Open States executives carry no Wikidata position; the treasurer and the controller
    // carry their items.
    expect(
      fragment.template.statewide
        .filter((e) => e.wikidata_position !== null || e.roster_url !== null)
        .map((e) => [e.key, e.wikidata_position, e.roster_url]),
    ).toEqual([
      ['state-treasurer', 'Q16948016', null],
      ['state-controller', 'Q16908466', null],
    ]);
    // NRS 228.010: 30 years, three years' residence, a member of the State Bar.
    expect(entry('attorney-general').eligibility.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['residency', 'citizen resident of Nevada for the 3 years before the election'],
      ['registered_voter', 'registered to vote in Nevada'],
      ['other', 'member of the State Bar of Nevada in good standing'],
    ]);
    expect(entry('governor').eligibility[0]?.value).toBe('25');
  });

  it('the Senate in halves, the Assembly every two years', () => {
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect(senate?.seats_per_district).toBeNull();
    expect(house?.seats_per_district).toBeNull();
    // Statutes of Nevada 2021, 33rd Special Session, ch. 1, § 16: the senators of districts 1, 3,
    // 4, 5, 6, 7, 11, 15, 18 and 19 were elected on November 3, 2020.
    expect(senate?.district_groups).toEqual([
      {
        group: 'A',
        districts: ['2', '8', '9', '10', '12', '13', '14', '16', '17', '20', '21'],
        every: 4,
        first: 2022,
      },
      {
        group: 'B',
        districts: ['1', '3', '4', '5', '6', '7', '11', '15', '18', '19'],
        every: 4,
        first: 2024,
      },
    ]);
    expect(house?.district_groups).toEqual([
      { group: 'A', districts: 'all', every: 2, first: 2024 },
    ]);
    // Art. 4, §§ 3 and 4: four and two years; 12 years in each house.
    expect([senate?.term_years?.value, senate?.term_limit_terms?.value]).toEqual([4, 3]);
    expect([house?.term_years?.value, house?.term_limit_terms?.value]).toEqual([2, 6]);
    for (const chamber of [senate, house]) {
      expect(chamber?.pay).toBeNull();
      expect(chamber?.term_start).toBeNull();
      expect(chamber?.eligibility.map((e) => [e.kind, e.value])).toEqual([
        ['min_age', '21'],
        ['residency', 'citizen resident of Nevada for the year before the election'],
        ['registered_voter', 'registered to vote in the district'],
      ]);
    }
  });

  it('parties, federal offices and the common eligibility', () => {
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(fragment.template.federal.us_house.schedule).toBe('nv_federal');
    expect(fragment.template.federal.us_senate.track_set).toBe('nv_partisan');
    expect(fragment.template.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['other', 'Nev. Const. art. 15, § 3(1)'],
      ['residency', 'NRS 293.1755(1)'],
    ]);
    expect(fragment.template.calendar_pages.map((p) => [p.url, p.scope])).toEqual([
      ['https://www.nvsos.gov/elections/election-information/2026-election-information', 'state'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The six executive offices on the state's own district.
    expect(
      officesOf(run, STATE)
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual(
      EXECUTIVES.map(([, type, title]) => [title, type, 1, false, 'tiger:state:32']).sort((a, b) =>
        String(a[0]).localeCompare(String(b[0])),
      ),
    );
    expect(officesOf(run, STATE).every((o) => o.partisan === true)).toBe(true);
    // Stage 2's refs: 21 Senate districts, 42 Assembly districts, four congressional districts and
    // the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([21, 42, 4, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs about a year back and three years forward from 2026-12-08. The executive
    // officers: the two major parties' primaries on the second Tuesday in June 2026 and the general
    // of 3 November 2026 (NRS 293.175, 293.12755); the next in 2030, outside the window.
    for (const [, , title] of EXECUTIVES) {
      expect(dates(stateOffice(title).slug), title).toEqual(Y2026);
    }
    // The Assembly and the House of Representatives every even year; 2028's primary is June 13.
    for (const key of ['tiger:sldl:32001', 'tiger:cd:3201']) {
      expect(dates(refOf((r) => r.district_key === key).slug), key).toEqual([...Y2026, ...Y2028]);
    }
    // The Senate's halves: District 2 in 2026, District 1 in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:32002').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:32001').slug)).toEqual(Y2028);
  });

  it('the 2028 filing tracks of an Assembly member', () => {
    // 2028: the first Monday in March is March 6, the second Friday after it March 17 (NRS
    // 293.177(1)(b)); the independent's petition by the third Friday in June, June 16 (NRS
    // 293.200(4)); withdrawal seven working days after March 17, March 28 (NRS 293.202(1)).
    const member = refOf((r) => r.district_key === 'tiger:sldl:32001');
    const elections = electionsOf(run, member.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2028-06-13',
    );
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2028-11-07');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2028-03-06', '2028-03-17', '17:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2028-03-06', '2028-03-17', '17:00', '2028-06-16'],
    ]);
  });

  it('one office per district in each chamber', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:32001',
      'tiger:sldu:32001',
      'tiger:sldu:32002',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'NV',
        stateFips: '32',
        stateName: 'Nevada',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const house = known.offices.filter((o) => o.office_type_id === 'state-house');
    expect(house.map((o) => [o.district_key, o.title, o.seats])).toEqual([
      ['tiger:sldl:32001', 'Member of the Assembly, District 1', 1],
    ]);
    const senate = known.offices.filter((o) => o.office_type_id === 'state-senate');
    expect(senate.map((o) => [o.district_key, o.title, o.seats]).sort()).toEqual([
      ['tiger:sldu:32001', 'State Senator, District 1', 1],
      ['tiger:sldu:32002', 'State Senator, District 2', 1],
    ]);
    const senateRefs = known.officeRefs.filter((r) => r.office_type_id === 'state-senate');
    expect(
      senateRefs.map((r) => [r.district_key, r.stagger_group, r.schedule, r.track_set]).sort(),
    ).toEqual([
      ['tiger:sldu:32001', 'B', 'nv_legislature', 'nv_partisan'],
      ['tiger:sldu:32002', 'A', 'nv_legislature', 'nv_partisan'],
    ]);
  });
});
