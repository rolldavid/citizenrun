// Arkansas's statewide family (D-950): its fragment checked alone, and the fragment expanded over
// the saved state unit and stage 2's office refs with the family's part. Stage 2 ran before the
// state had a template, so its refs carry no schedule; the test gives five of them what stage 2
// gives a ref from the fragment's legislature and federal entries, written by hand. Every expected
// value below is worked by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { arHolidays } from '@citizenrun/rules/states/ar/holidays';
import { arStatewidePart } from '@citizenrun/rules/states/ar/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'statewide');
const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T12:00:00.000Z');
const STATE = 'state:AR';

/**
 * The schedule of the section `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest; its track set is the family's own `ar_party`. No
 * assertion reads it: the saved units hold no county, so no party office is made.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ar_state_primary'],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'AR',
  holidays: arHolidays,
  parts: [arStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 2 is in group A (the seventeen districts on the 2026 ballot).
  'tiger:sldu:05002': {
    schedule: 'ar_senate',
    track_set: 'ar_party',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 1 is in group B (the eighteen districts on the 2024 ballot).
  'tiger:sldu:05001': {
    schedule: 'ar_senate',
    track_set: 'ar_party',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:05010': {
    schedule: 'ar_preferential_primary',
    track_set: 'ar_party',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:0502': { schedule: 'ar_preferential_primary', track_set: 'ar_party', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ar-statewide-'));
  const templatePath = join(dir, 'ar.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return {
        ...ref,
        schedule: 'ar_preferential_primary',
        track_set: 'ar_party',
        partisan: true,
      };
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

function stateOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

// The preferential primary, the general primary (its runoff) and the general: 2026 under the
// 2026 handbook; 2028 worked from Ark. Code § 7-7-203(a) and (b) as Act 405 of 2025 amended them
// (the first Tuesday after the first Monday in March, 7 March, and four weeks later, 4 April).
const Y2026 = [
  '2026-03-03 primary democratic',
  '2026-03-03 primary republican',
  '2026-03-31 primary_runoff democratic',
  '2026-03-31 primary_runoff republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-03-07 primary democratic',
  '2028-03-07 primary republican',
  '2028-04-04 primary_runoff democratic',
  '2028-04-04 primary_runoff republican',
  '2028-11-07 general',
];

const OFFICERS = [
  'Governor of Arkansas',
  'Lieutenant Governor of Arkansas',
  'Attorney General of Arkansas',
  'Secretary of State of Arkansas',
  'Treasurer of State of Arkansas',
  'Auditor of State of Arkansas',
  'Commissioner of State Lands of Arkansas',
];
const TRUSTEES = [
  'Arkansas Teacher Retirement System Board of Trustees, elected members',
  "Arkansas State Highway Employees' Retirement System Board of Trustees, elected members",
  'Arkansas State Police Retirement System Board of Trustees, member trustees',
];

describe('AR statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'AR' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'AR',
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
      'treasurer-of-state',
      'auditor-of-state',
      'commissioner-of-state-lands',
      'atrs-elected-trustees',
      'ashers-elected-trustees',
      'asprs-member-trustees',
    ]);
    // The Senate's two groups: 17 and 18 districts, 35 in all, none in both.
    const [senate] = fragment.template.legislature;
    const groups = (senate?.district_groups ?? []).map((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(groups.map((g) => g.length)).toEqual([17, 18]);
    expect(new Set(groups.flat()).size).toBe(35);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of arStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of arStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const title of [...OFFICERS, ...TRUSTEES]) {
      const office = stateOffice(title);
      expect([office.seats, office.district_key], title).toEqual([
        TRUSTEES.includes(title) ? office.seats : 1,
        'tiger:state:05',
      ]);
    }
    expect(stateOffice(OFFICERS[0] ?? '').office_type_id).toBe('governor');
    expect(stateOffice(OFFICERS[6] ?? '').office_type_id).toBe('oil-gas-land-commission');
    // The member-elected seats: eleven ATRS trustees, three ASHERS, two ASPRS.
    expect(TRUSTEES.map((title) => stateOffice(title).seats)).toEqual([11, 3, 2]);
    expect(TRUSTEES.map((title) => stateOffice(title).office_type_id)).toEqual([
      'pension-board',
      'pension-board',
      'pension-board',
    ]);
    // Stage 2's refs: 35 Senate districts, 100 House districts, 4 congressional districts and the
    // two U.S. Senate seats; the family's share of the full-state check: the state unit has its
    // offices, so no active unit of this family's kinds is uncovered.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 100, 4, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from late 2025 to late 2029. The constitutional officers are elected in 2022
    // and every four years (Amendment 63, § 1): 2026 only in the window.
    for (const title of OFFICERS) {
      expect(dates(stateOffice(title).slug), title).toEqual(Y2026);
    }
    // Senate district 2 (group A) is elected in 2026, district 1 (group B) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:05002').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:05001').slug)).toEqual(Y2028);
    // Every House and congressional district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:05010').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:0502').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, '2032-11-02 general']);
    // Pension trustees: each board runs its own election, so no public election.
    for (const title of TRUSTEES) {
      expect(dates(stateOffice(title).slug), title).toEqual([]);
    }
  });

  it('the party filing period and the independent petition', () => {
    // The 2026 handbook: the party filing period from noon on 3 November 2025 to noon on
    // 12 November 2025 (Veterans Day moves the eighth day); an independent files the notice in the
    // same period and the petition by noon on 1 May 2026, circulated from 31 January 2026.
    const governor = stateOffice('Governor of Arkansas');
    const elections = electionsOf(run, governor.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2025-11-03', '2025-11-12', '12:00', null, null, null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2025-11-03', '2025-11-12', '12:00', '2026-01-31', '2026-05-01', null],
    ]);
    const runoff = elections.find((e) => e.kind === 'primary_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
  });
});
