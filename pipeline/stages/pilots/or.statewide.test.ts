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
import { orHolidays } from '@citizenrun/rules/states/or/holidays';
import { orStatewidePart } from '@citizenrun/rules/states/or/statewide';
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
    // Every officer but the Governor takes office on the first Monday in January (art. II, § 14;
    // ORS 180.020); no section read fixes the Governor's day.
    expect(entry('governor').term_start).toBeNull();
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
    // No statute read fixes an elected officer's present salary (ORS 292.930).
    expect(fragment.template.statewide.every((e) => e.pay === null)).toBe(true);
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
        'Or. Const. art. IV, § 15',
        'Or. Const. art. II, § 10',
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
    expect(dates(stateOffice('Governor of Oregon').slug)).toEqual(Y2026);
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
    ]);
    // Senate district 13 is of the 2026 class; House district 25 and congressional district 1 are
    // elected every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:41013').slug)).toEqual(Y2026);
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
