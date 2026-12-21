// Alaska's statewide family (D-950): its fragment checked alone, the fragment expanded over the saved
// state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over two saved districts of each chamber. Stage 2 ran before the state had a template, so
// its refs carry no schedule; the test gives six of them what stage 2 gives a ref from the
// fragment's legislature and federal entries, written by hand. Every expected value below is worked
// by hand from the fragment, the saved units and the cited sections, never computed by the code
// under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akHolidays } from '@citizenrun/rules/states/ak/holidays';
import { akStatewidePart } from '@citizenrun/rules/states/ak/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cachedPayInForce } from '../../pay/appropriations.ts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:AK';
const STATE_DISTRICT = 'tiger:state:02';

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
    schedules: [...schedules].filter((id) => !akStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !akStatewidePart.trackSets.includes(id)),
  };
}

const TOP_FOUR: Partial<OfficeRefRow> = { track_set: 'ak_top_four', partisan: true };
const FEDERAL: Partial<OfficeRefRow> = { ...TOP_FOUR, schedule: 'ak_federal' };
/** Senate District T: group A, elected in 2024 and every fourth year (H03 for 2024). */
const SENATE_GROUP_A: Partial<OfficeRefRow> = {
  ...TOP_FOUR,
  schedule: 'ak_legislature',
  stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
  stagger_group: 'A',
  term_years: 4,
};
/** Senate District A: group B, the other half, elected in 2026 and every fourth year. */
const SENATE_GROUP_B: Partial<OfficeRefRow> = {
  ...SENATE_GROUP_A,
  stagger: [{ group: 'B', seats: 1, every: 4, first: 2026 }],
  stagger_group: 'B',
};
/** A House district: every even year (Alaska Const. art. II, § 3). */
const HOUSE: Partial<OfficeRefRow> = {
  ...TOP_FOUR,
  schedule: 'ak_legislature',
  stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
  stagger_group: 'A',
  term_years: 2,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:0200A': SENATE_GROUP_B,
  'tiger:sldu:0200T': SENATE_GROUP_A,
  'tiger:sldl:02001': HOUSE,
  'tiger:cd:0200': FEDERAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AK',
    holidays: akHolidays,
    parts: [akStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ak-statewide-'));
  const templatePath = join(dir, 'ak.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // Both U.S. Senate seats: the class elected in 2026 and the class elected in 2028.
    if (ref.office_type_id === 'us-senate') {
      return { ...ref, ...FEDERAL };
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

/** An even year's contests as the window lists them: the top-four primary, then the general. */
const cycle = (primary: string, general: string) => [`${primary} primary`, `${general} general`];
// The window runs from 2025-11-09 (400 days back) to 2029-12-13.
// 2026: the third Tuesday of August, 18 August (AS 15.25.020), and 3 November (the Division's 2026
// candidate packets give both).
const Y2026 = cycle('2026-08-18', '2026-11-03');
// 2028: August 2028 begins on a Tuesday, so its third Tuesday is 15 August; the general on 7 November.
const Y2028 = cycle('2028-08-15', '2028-11-07');

const EXECUTIVES = [
  ['governor', 'Governor of Alaska'],
  ['statewide-executive-other', 'Lieutenant Governor of Alaska'],
] as const;

describe('AK statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'AK' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'AK',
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
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    // The top-four primary nominates for no party (AS 15.25.010).
    expect(fragment.template.parties_with_primaries).toEqual([]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of akStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of akStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const executives = officesOf(run, STATE)
      .filter((o) => EXECUTIVES.some(([, title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual(EXECUTIVES.map(([type, title]) => [type, title, 1, STATE_DISTRICT]));
    // Only the Governor and the Lieutenant Governor are elected statewide.
    expect(officesOf(run, STATE).filter((o) => o.district_key === STATE_DISTRICT)).toHaveLength(2);
    // Stage 2's refs: 20 Senate districts and 40 House districts (Alaska Const. art. II, § 1), the
    // at-large U.S. House seat and the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([20, 40, 1, 2]);
  });

  it('elections follow the schedules', () => {
    // The Governor and the Lieutenant Governor: every fourth year from 2022, so 2026 only in the
    // window.
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual(Y2026);
    }
    // Senate District A (group B) in 2026; Senate District T (group A, elected in 2024) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:0200A').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:0200T').slug)).toEqual(Y2028);
    // The House and the U.S. House: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:02001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:0200').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940); the
    // seat of the class elected in 2028 has its 2028 cycle.
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, '2032-11-02 general']);
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
  });

  it('the federal and state primaries carry no party', () => {
    const slugs = [
      stateOffice('Governor of Alaska'),
      stateOffice('Lieutenant Governor of Alaska'),
      ...refs.filter((r) => FROM_FRAGMENT[r.district_key] !== undefined).map((r) => r.slug),
      ...refs.filter((r) => r.office_type_id === 'us-senate').map((r) => r.slug),
    ];
    const primaries = slugs.flatMap((slug) =>
      electionsOf(run, slug).filter((e) => e.kind === 'primary'),
    );
    expect(primaries.length).toBeGreaterThan(0);
    expect(primaries.every((e) => e.party === null)).toBe(true);
  });

  it('the 2026 papers of a state representative', () => {
    // The 2026 packet: "File completed forms no later than 5:00 p.m. on the filing deadline,
    // Monday, JUNE 1, 2026."; "Sat., 06/27/26 Last day for candidates to withdraw"; "Thur.,
    // 10/29/26 Filing deadline for write-in candidates".
    const representative = refOf((r) => r.district_key === 'tiger:sldl:02001');
    const elections = electionsOf(run, representative.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.election_date === '2026-08-18');
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['nonpartisan', null, '2026-06-01', '17:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([['write_in', null, '2026-10-29', null, null]]);
  });

  it('uses only the grounded enacted annual rate and excludes the rejected CPI adjustment', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'AK',
      stateFips: '02',
      stateName: 'Alaska',
      districts,
      rules,
    });
    const mark = {
      grounded: true,
      checked_at: '2026-12-20T00:00:00.000Z',
      text_sha256: '0'.repeat(64),
      reason: 'grounded',
    } as const;
    for (const [today, verified, active] of [
      ['2026-12-20', false, false],
      ['2026-12-20', true, true],
      ['2027-12-31', true, true],
      ['2028-01-01', true, false],
    ] as const) {
      const grounded = verified ? { 'legislature.0.pay': mark, 'legislature.1.pay': mark } : {};
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const members = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(members).toHaveLength(4);
      for (const office of members) {
        expect(office.pay_annual_cents).toBe(active ? 8_400_000 : null);
        const proof = office.field_meta['pay_annual_cents'];
        if (active) {
          expect(proof?.quote).toContain('$84,000');
          expect(proof?.quote).toContain('subsequently became law');
          expect(proof?.rule_citation).toContain('SB 87');
          expect(cachedPayInForce(proof, '2025-01-20', 8_400_000)).toBe(false);
          expect(cachedPayInForce(proof, '2025-01-21', 8_400_000)).toBe(true);
          expect(cachedPayInForce(proof, '2028-01-01', 8_400_000)).toBe(false);
        } else expect(proof).toBeUndefined();
      }
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('House and Senate districts elect one member each', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:02001',
      'tiger:sldl:02040',
      'tiger:sldu:0200A',
      'tiger:sldu:0200T',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'AK',
        stateFips: '02',
        stateName: 'Alaska',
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
      ['tiger:sldl:02001', 'State Representative, District 1', 1],
      ['tiger:sldl:02040', 'State Representative, District 40', 1],
      ['tiger:sldu:0200A', 'State Senator, District A', 1],
      ['tiger:sldu:0200T', 'State Senator, District T', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .sort((a, b) => (a.district_key < b.district_key ? -1 : 1))
      .map((r) => [r.district_key, r.seats, r.schedule, r.stagger, r.stagger_group, r.term_years]);
    const house = [{ group: 'A', seats: 1, every: 2, first: 2024 }];
    // The lettered districts fall in their groups: A in group B (2026), T in group A (2024).
    const groupA = [{ group: 'A', seats: 1, every: 4, first: 2024 }];
    const groupB = [{ group: 'B', seats: 1, every: 4, first: 2026 }];
    expect(chamberRefs).toEqual([
      ['tiger:sldl:02001', 1, 'ak_legislature', house, 'A', 2],
      ['tiger:sldl:02040', 1, 'ak_legislature', house, 'A', 2],
      ['tiger:sldu:0200A', 1, 'ak_legislature', groupB, 'B', 4],
      ['tiger:sldu:0200T', 1, 'ak_legislature', groupA, 'A', 4],
    ]);
  });
});
