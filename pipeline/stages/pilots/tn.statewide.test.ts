// Tennessee's statewide family (D-950): its fragment checked alone, and the fragment expanded over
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
import { tnHolidays } from '@citizenrun/rules/states/tn/holidays';
import { tnStatewidePart } from '@citizenrun/rules/states/tn/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'statewide');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const STATE = 'state:TN';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['tn_state_primary'],
  trackSets: ['tn_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'TN',
  holidays: tnHolidays,
  parts: [tnStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 29 is odd: group A, elected 2022 and every four years.
  'tiger:sldu:47029': {
    schedule: 'tn_senate',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 30 is even: group B, elected 2024 and every four years.
  'tiger:sldu:47030': {
    schedule: 'tn_senate',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:47083': {
    schedule: 'tn_state_federal',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:4709': { schedule: 'tn_state_federal', track_set: 'tn_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'tn-statewide-'));
  const templatePath = join(dir, 'tn.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'tn_state_federal', track_set: 'tn_partisan', partisan: true };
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

const Y2026 = [
  '2026-08-06 primary democratic',
  '2026-08-06 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-08-03 primary democratic',
  '2028-08-03 primary republican',
  '2028-11-07 general',
];

describe('TN statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'TN' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'TN',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    // One statewide executive entry: the Governor. The officers the General Assembly and the
    // Supreme Court choose have none.
    expect(fragment.template.statewide.map((entry) => entry.key)).toEqual(['governor']);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of tnStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of tnStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const governor = officesOf(run, STATE).filter((o) => o.title === 'Governor of Tennessee');
    expect(governor).toHaveLength(1);
    expect(governor.map((o) => [o.office_type_id, o.seats, o.district_key])).toEqual([
      ['governor', 1, 'tiger:state:47'],
    ]);
    // Stage 2's refs: 33 Senate districts, 99 House districts, 9 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([33, 99, 9, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-30 to 2029-12-03. The Governor is elected in 2022 and every
    // four years (Tenn. Const. art. III, § 4): the primaries of the first Thursday in August 2026
    // and the general of 3 November 2026.
    const governor = officesOf(run, STATE).find((o) => o.title === 'Governor of Tennessee');
    expect(dates(governor?.slug ?? '')).toEqual(Y2026);
    // Senate district 29 (odd) is elected in 2026, district 30 (even) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:47029').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:47030').slug)).toEqual(Y2028);
    // Every House district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:47083').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:4709').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, '2032-11-02 general']);
  });

  it('the August qualifying deadline', () => {
    // The 2026 key dates: petitions from 9 January, noon on Tuesday 10 March; 25 signers and no
    // fee; an independent for the November general files by the same deadline.
    const governor = officesOf(run, STATE).find((o) => o.title === 'Governor of Tennessee');
    const elections = electionsOf(run, governor?.slug ?? '');
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
        t.signatures,
        t.fee_cents,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-01-09', '2026-03-10', '12:00', 25, 0],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-01-09', '2026-03-10', '12:00', 25, 0],
    ]);
  });
});
