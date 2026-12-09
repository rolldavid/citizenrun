// Georgia's statewide family (D-950): its fragment checked alone, the fragment expanded over the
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
import { gaHolidays } from '@citizenrun/rules/states/ga/holidays';
import { gaStatewidePart } from '@citizenrun/rules/states/ga/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const STATE = 'state:GA';
const STATE_DISTRICT = 'tiger:state:13';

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
    schedules: [...schedules].filter((id) => !gaStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !gaStatewidePart.trackSets.includes(id)),
  };
}

const BIENNIAL: Partial<OfficeRefRow> = {
  schedule: 'ga_biennial',
  track_set: 'ga_partisan',
  partisan: true,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:13001': {
    ...BIENNIAL,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:sldl:13001': {
    ...BIENNIAL,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:1301': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'GA',
    holidays: gaHolidays,
    parts: [gaStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ga-statewide-'));
  const templatePath = join(dir, 'ga.yaml');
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

/**
 * An even year's contests as the window lists them: each party's primary on the Tuesday of the
 * twenty-fourth week before the November election (§ 21-2-150), each runoff and the general's runoff
 * on the twenty-eighth day after (§ 21-2-501(a)(1)).
 */
const cycle = (primary: string, runoff: string, general: string, generalRunoff: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff republican`,
  `${general} general`,
  `${generalRunoff} general_runoff`,
];
// The window runs from 2025-11-03 (400 days back) to 2029-12-07.
const Y2026 = cycle('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01');
const Y2028 = cycle('2028-05-23', '2028-06-20', '2028-11-07', '2028-12-05');
// § 46-2-1.1(b)(2), (3): the 2025 special election on 4 November and its runoff on 2 December; the
// special primaries of 17 June and their runoffs of 15 July lie before the window.
const SPECIAL_2025 = ['2025-11-04 special', '2025-12-02 general_runoff'];

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Georgia'],
  ['statewide-executive-other', 'Commissioner of Agriculture of Georgia'],
  ['insurance-commissioner', 'Commissioner of Insurance of Georgia'],
  ['labor-commissioner', 'Commissioner of Labor of Georgia'],
  ['governor', 'Governor of Georgia'],
  ['statewide-executive-other', 'Lieutenant Governor of Georgia'],
  ['secretary-of-state', 'Secretary of State of Georgia'],
] as const;

describe('GA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'GA' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'GA',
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
      'secretary-of-state',
      'attorney-general',
      'commissioner-of-agriculture',
      'commissioner-of-insurance',
      'commissioner-of-labor',
      'public-service-commission-district-1',
      'public-service-commission-district-2',
      'public-service-commission-district-3',
      'public-service-commission-district-4',
      'public-service-commission-district-5',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of gaStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of gaStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE);
    const executives = state
      .filter((o) => EXECUTIVES.some(([, title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual(
      EXECUTIVES.map(([type, title]) => [type, title, 1, STATE_DISTRICT]),
    );
    // Stage 2's refs: 56 Senate districts, 180 House districts, 14 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([56, 180, 14, 2]);
  });

  it('five commission seats statewide', () => {
    // Every voter of the state elects every seat (§ 46-2-1(a)); the district is a residency rule.
    const seats = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'utility-commission')
      .map((o) => [o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(seats).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        `Public Service Commissioner, District ${String(n)}`,
        1,
        STATE_DISTRICT,
      ]),
    );
  });

  it('elections follow the schedules', () => {
    // The executive officers are elected in 1986 and every fourth year (Const. art. V, §§ I, III):
    // 2026 only in the window.
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual(Y2026);
    }
    // The commission seats follow § 46-2-1.1(b): seats 1 and 4 in 2028, seat 5 in 2026, seats 2
    // and 3 at the 2025 special, seat 3 again in 2026; seat 2 next in 2030, past the window.
    const seat = (n: number) => dates(stateOffice(`Public Service Commissioner, District ${String(n)}`));
    expect(seat(1)).toEqual(Y2028);
    expect(seat(2)).toEqual(SPECIAL_2025);
    expect(seat(3)).toEqual([...SPECIAL_2025, ...Y2026]);
    expect(seat(4)).toEqual(Y2028);
    expect(seat(5)).toEqual(Y2026);
    // The General Assembly and the seats in Congress: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:13001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:13001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:1301').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, '2032-11-02 general']);
  });

  it('the 2026 papers of a state senator', () => {
    // The 2026 calendar: qualifying from 9 a.m. on 2 March to noon on 6 March; an independent's
    // notice in the same week and petition from 22 June to noon on 14 July; the write-in notice
    // from 1 January to 8 September. A runoff takes no filing.
    const senator = refOf((r) => r.district_key === 'tiger:sldu:13001');
    const elections = electionsOf(run, senator.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const runoff = elections.find((e) => e.kind === 'general_runoff');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-03-02', '2026-03-06', '12:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-03-02', '2026-03-06', '12:00', '2026-07-14'],
      ['write_in', '2026-01-01', '2026-09-08', null, null],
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
      'tiger:sldl:13001',
      'tiger:sldl:13180',
      'tiger:sldu:13001',
      'tiger:sldu:13056',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'GA',
        stateFips: '13',
        stateName: 'Georgia',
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
      ['tiger:sldl:13001', 'State Representative, District 1', 1],
      ['tiger:sldl:13180', 'State Representative, District 180', 1],
      ['tiger:sldu:13001', 'State Senator, District 1', 1],
      ['tiger:sldu:13056', 'State Senator, District 56', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .map((r) => [r.district_key, r.seats, r.schedule, r.term_years])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(chamberRefs).toEqual([
      ['tiger:sldl:13001', 1, 'ga_biennial', 2],
      ['tiger:sldl:13180', 1, 'ga_biennial', 2],
      ['tiger:sldu:13001', 1, 'ga_biennial', 2],
      ['tiger:sldu:13056', 1, 'ga_biennial', 2],
    ]);
  });
});
