// Kentucky's statewide family (D-950): its fragment checked alone, and the fragment expanded over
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
import { kyHolidays } from '@citizenrun/rules/states/ky/holidays';
import { kyStatewidePart } from '@citizenrun/rules/states/ky/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'statewide');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:KY';

/**
 * The schedule and track set of the section `fragmentTemplateForTest` takes from the fixture
 * template (its party committee), answered with no contest and no track. No assertion reads them:
 * the saved units hold no county, so no party office is made.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ky_state_primary'],
  trackSets: ['ky_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'KY',
  holidays: kyHolidays,
  parts: [kyStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 2 is even-numbered: group A, on the 2026 ballot.
  'tiger:sldu:21002': {
    schedule: 'ky_legislature',
    track_set: 'ky_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 1 is odd-numbered: group B, on the 2028 ballot.
  'tiger:sldu:21001': {
    schedule: 'ky_legislature',
    track_set: 'ky_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:21010': {
    schedule: 'ky_legislature',
    track_set: 'ky_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:2102': { schedule: 'ky_federal', track_set: 'ky_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ky-statewide-'));
  const templatePath = join(dir, 'ky.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'ky_federal', track_set: 'ky_partisan', partisan: true };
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

// The primary on the first Tuesday after the third Monday in May and the general on the first
// Tuesday after the first Monday in November (KRS 118.025(3), (4)): 2026 as the 2026 calendar
// gives it; 2027 as the 2027 calendar gives it; 2028 worked by hand (the third Monday in May is
// the 15th, so the primary is the 16th; the first Monday in November is the 6th, so the general is
// the 7th).
const Y2026 = [
  '2026-05-19 primary democratic',
  '2026-05-19 primary republican',
  '2026-11-03 general',
];
const Y2027 = [
  '2027-05-18 primary democratic',
  '2027-05-18 primary republican',
  '2027-11-02 general',
];
const Y2028 = [
  '2028-05-16 primary democratic',
  '2028-05-16 primary republican',
  '2028-11-07 general',
];

const NOMINATED = [
  'Governor of Kentucky',
  'Attorney General of Kentucky',
  'Secretary of State of Kentucky',
  'State Treasurer of Kentucky',
  'Auditor of Public Accounts of Kentucky',
  'Commissioner of Agriculture of Kentucky',
];
const LIEUTENANT = 'Lieutenant Governor of Kentucky';
const TRUSTEES = [
  'Kentucky Retirement Systems Board of Trustees, elected members',
  'County Employees Retirement System Board of Trustees, elected members',
  "Teachers' Retirement System of the State of Kentucky Board of Trustees, elected members",
];

describe('KY statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'KY' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'KY',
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
      'auditor-of-public-accounts',
      'commissioner-of-agriculture',
      'krs-elected-trustees',
      'cers-elected-trustees',
      'trs-elected-trustees',
    ]);
    // The Senate's two groups: the even-numbered and the odd-numbered districts.
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'even', 4, 2026],
      ['B', 'odd', 4, 2024],
    ]);
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every])).toEqual([
      ['A', 'all', 2],
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of kyStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of kyStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const title of [...NOMINATED, LIEUTENANT]) {
      const office = stateOffice(title);
      expect([office.seats, office.district_key], title).toEqual([1, 'tiger:state:21']);
    }
    expect(stateOffice('Governor of Kentucky').office_type_id).toBe('governor');
    expect(stateOffice(LIEUTENANT).office_type_id).toBe('statewide-executive-other');
    expect(stateOffice('State Treasurer of Kentucky').office_type_id).toBe('state-treasurer');
    // The member-elected seats: three of the Kentucky Retirement Systems' nine, three of the
    // County Employees Retirement System's nine, seven of the Teachers' Retirement System's eleven.
    expect(TRUSTEES.map((title) => stateOffice(title).seats)).toEqual([3, 3, 7]);
    expect(TRUSTEES.map((title) => stateOffice(title).office_type_id)).toEqual([
      'pension-board',
      'pension-board',
      'pension-board',
    ]);
    // Stage 2's refs: 38 Senate districts and 100 House districts (Ky. Const. § 35), 6
    // congressional districts and the two U.S. Senate seats; the family's share of the full-state
    // check: the state unit has its offices, so no active unit of this family's kinds is uncovered.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([38, 100, 6, 2]);
  });

  it('elections follow the schedules', () => {
    // The constitutional officers are elected in 1895 and every four years (Ky. Const. § 95):
    // 2027 in the window. The Lieutenant Governor has the general only (KRS 118.126).
    for (const title of NOMINATED) {
      expect(dates(stateOffice(title).slug), title).toEqual(Y2027);
    }
    expect(dates(stateOffice(LIEUTENANT).slug)).toEqual(['2027-11-02 general']);
    // Senate district 2 (even) is elected in 2026, district 1 (odd) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:21002').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:21001').slug)).toEqual(Y2028);
    // Every House and congressional district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:21010').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:2102').slug)).toEqual([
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

  it('the party filing period and the independent statement', () => {
    // The 2027 calendar: filing from Wednesday 4 November 2026 to Friday 8 January 2027 at
    // 4:00 PM; an independent's statement of candidacy by Thursday 1 April 2027 at 4:00 PM and the
    // petition by Tuesday 8 June 2027; the $500 fee of KRS 118.255(1).
    const governor = stateOffice('Governor of Kentucky');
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
      ['party_primary', '2026-11-04', '2027-01-08', '16:00', null, null, 50_000],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-11-04', '2027-04-01', '16:00', '2026-11-04', '2027-06-08', 50_000],
    ]);
    // The Lieutenant Governor files nothing: the candidate for Governor designates the running
    // mate (KRS 118.126(1)).
    const lieutenant = electionsOf(run, stateOffice(LIEUTENANT).slug);
    expect(tracksOf(run, lieutenant[0]?.source_key ?? '')).toEqual([]);
  });
});
