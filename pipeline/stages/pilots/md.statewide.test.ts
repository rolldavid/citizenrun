// Maryland's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House of
// Delegates and Senate offices over three saved House districts and one Senate district. Stage 2
// ran before the state had a template, so its refs carry no schedule; the test gives four of them
// what stage 2 gives a ref from the fragment's legislature and federal entries, written by hand.
// Every expected value below is worked by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdHolidays } from '@citizenrun/rules/states/md/holidays';
import { mdStatewidePart } from '@citizenrun/rules/states/md/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:MD';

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
    schedules: [...schedules].filter((id) => !mdStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !mdStatewidePart.trackSets.includes(id)),
  };
}

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:24003': {
    schedule: 'md_gubernatorial',
    track_set: 'md_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:sldl:24003': {
    schedule: 'md_gubernatorial',
    track_set: 'md_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 3, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:cd:2401': { schedule: 'md_federal', track_set: 'md_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MD',
    holidays: mdHolidays,
    parts: [mdStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'md-statewide-'));
  const templatePath = join(dir, 'md.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2028.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2028) {
      return { ...ref, schedule: 'md_federal', track_set: 'md_partisan', partisan: true };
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

// The 2026 primary on the fourth Tuesday in June and the general of 3 November (Election Law
// § 8-201(a)(2)(i); Const. art. XV, § 7); 2028's primary on the fourth Tuesday in April (25 April,
// § 8-201(a)(2)(ii)) and the general of 7 November.
const Y2026 = [
  '2026-06-23 primary democratic',
  '2026-06-23 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-04-25 primary democratic',
  '2028-04-25 primary republican',
  '2028-11-07 general',
];

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Maryland', 1],
  ['state-treasurer', 'Comptroller of Maryland', 1],
  ['governor', 'Governor of Maryland', 1],
  ['statewide-executive-other', 'Lieutenant Governor of Maryland', 1],
] as const;

const TRUSTEES = [
  [
    'pension-board',
    'State Retirement and Pension System Board of Trustees, Employee Systems Trustee',
    2,
  ],
  [
    'pension-board',
    'State Retirement and Pension System Board of Trustees, State Police Trustee',
    1,
  ],
  [
    'pension-board',
    'State Retirement and Pension System Board of Trustees, Teacher Systems Trustee',
    2,
  ],
] as const;

describe('MD statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MD' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MD',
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
      'comptroller',
      'attorney-general',
      'srps-trustee-employees',
      'srps-trustee-teachers',
      'srps-trustee-state-police',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of mdStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of mdStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('the House names each sub-district once, with 141 delegates in all', () => {
    const [, house] = fragment.template.legislature;
    const items = house?.seats_by_district ?? [];
    const named = items.flatMap((item) => item.districts);
    expect(new Set(named).size).toBe(named.length);
    expect(items.map((item) => [item.count.value, item.districts.length])).toEqual([
      [2, 12],
      [1, 30],
    ]);
    // 71 SLDL districts: 29 whole districts of 3 delegates, 12 of 2, 30 of 1 (Const. art. III, § 2).
    const house71 = refs.filter((r) => r.office_type_id === 'state-house');
    expect(house71).toHaveLength(71);
    expect(29 * 3 + 12 * 2 + 30 * 1).toBe(141);
    const labels = new Set(
      house71.map((r) => r.district_key.slice('tiger:sldl:24'.length).replace(/^0+/, '')),
    );
    for (const label of named) {
      expect(labels.has(label), label).toBe(true);
    }
    expect([...labels].filter((label) => !named.includes(label))).toHaveLength(29);
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE);
    const byTitle = (titles: readonly string[]) =>
      state
        .filter((o) => titles.includes(o.title))
        .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
        .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(byTitle(EXECUTIVES.map(([, title]) => title))).toEqual(
      EXECUTIVES.map(([type, title, seats]) => [type, title, seats, 'tiger:state:24']),
    );
    expect(byTitle(TRUSTEES.map(([, title]) => title))).toEqual(
      TRUSTEES.map(([type, title, seats]) => [type, title, seats, 'tiger:state:24']),
    );
    // Stage 2's refs: 47 Senate districts, 71 House districts, 8 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([47, 71, 8, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs to 2029-12-06: state officers are elected in 1926 and every fourth year
    // (Const. art. XVII, § 2), so 2026 only; the trustees' elections are the board's.
    for (const [, title] of EXECUTIVES) {
      const office = officesOf(run, STATE).find((o) => o.title === title);
      expect(dates(office?.slug ?? ''), title).toEqual(Y2026);
    }
    for (const [, title] of TRUSTEES) {
      const office = officesOf(run, STATE).find((o) => o.title === title);
      expect(dates(office?.slug ?? ''), title).toEqual([]);
    }
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:24003').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:24003').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:2401').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
  });

  it('the 2026 papers of a delegate', () => {
    // The 2026 calendar: the certificate of candidacy by 9 p.m. on 24 February (withdrawal by
    // 6 March); the petition and certificate of a candidate of no party by 5 p.m. on 3 August;
    // the write-in certificate by 5 p.m. on 15 October.
    const delegate = refOf((r) => r.district_key === 'tiger:sldl:24003');
    const elections = electionsOf(run, delegate.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [t.track, t.closes_on, t.closes_time, t.petition_due]);
    expect(shape(primary?.source_key)).toEqual([['party_primary', '2026-02-24', '21:00', null]]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-08-03', '17:00', '2026-08-03'],
      ['write_in', '2026-10-15', '17:00', null],
    ]);
  });

  it('House districts take their delegate counts', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:24003',
      'tiger:sldl:2401A',
      'tiger:sldl:2402A',
      'tiger:sldu:24003',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'MD',
        stateFips: '24',
        stateName: 'Maryland',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    // District 3 elects three delegates at large (Const. art. III, § 3); sub-district 1A one and
    // 2A two (State Government § 2-202(1)(a), (2)(a)); a Senate district one senator.
    const offices = known.offices
      .filter((o) => o.office_type_id === 'state-house' || o.office_type_id === 'state-senate')
      .map((o) => [o.district_key, o.title, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(offices).toEqual([
      ['tiger:sldl:24003', 'Delegate, District 3', 3],
      ['tiger:sldl:2401A', 'Delegate, District 1A', 1],
      ['tiger:sldl:2402A', 'Delegate, District 2A', 2],
      ['tiger:sldu:24003', 'State Senator, District 3', 1],
    ]);
    const houseRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house')
      .map((r) => [r.district_key, r.seats, r.schedule])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(houseRefs).toEqual([
      ['tiger:sldl:24003', 3, 'md_gubernatorial'],
      ['tiger:sldl:2401A', 1, 'md_gubernatorial'],
      ['tiger:sldl:2402A', 2, 'md_gubernatorial'],
    ]);
  });
});
