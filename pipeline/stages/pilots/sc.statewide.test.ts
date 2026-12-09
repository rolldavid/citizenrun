// South Carolina's statewide family (D-950): its fragment checked alone, and the fragment expanded
// over the saved state unit and stage 2's office refs with the family's part. Stage 2 ran before
// the state had a template, so its refs carry no schedule; the test gives five of them what stage 2
// gives a ref from the fragment's legislature and federal entries, written by hand. Every expected
// value below is worked by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scHolidays } from '@citizenrun/rules/states/sc/holidays';
import { scStatewidePart } from '@citizenrun/rules/states/sc/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'statewide');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const STATE = 'state:SC';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['sc_state_primary'],
  trackSets: ['sc_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'SC',
  holidays: scHolidays,
  parts: [scStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Every Senate district: group A, elected 2024 and every four years.
  'tiger:sldu:45001': {
    schedule: 'sc_senate',
    track_set: 'sc_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:sldl:45001': {
    schedule: 'sc_state_federal',
    track_set: 'sc_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:4501': { schedule: 'sc_state_federal', track_set: 'sc_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'sc-statewide-'));
  const templatePath = join(dir, 'sc.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'sc_state_federal', track_set: 'sc_partisan', partisan: true };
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

// The second Tuesday in June, the second primaries two weeks later, and the general.
const Y2026 = [
  '2026-06-09 primary democratic',
  '2026-06-09 primary republican',
  '2026-06-23 primary_runoff democratic',
  '2026-06-23 primary_runoff republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-06-13 primary democratic',
  '2028-06-13 primary republican',
  '2028-06-27 primary_runoff democratic',
  '2028-06-27 primary_runoff republican',
  '2028-11-07 general',
];

const STATEWIDE_TITLES: readonly (readonly [string, string])[] = [
  ['Governor of South Carolina', 'governor'],
  ['Lieutenant Governor of South Carolina', 'statewide-executive-other'],
  ['Secretary of State of South Carolina', 'secretary-of-state'],
  ['Attorney General of South Carolina', 'attorney-general'],
  ['South Carolina State Treasurer', 'state-treasurer'],
  ['South Carolina Comptroller General', 'state-treasurer'],
  ['South Carolina Commissioner of Agriculture', 'statewide-executive-other'],
];

describe('SC statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'SC' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'SC',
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
      'state-treasurer',
      'comptroller-general',
      'commissioner-of-agriculture',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('no judge or commission office from the General Assembly’s elections', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    expect(text).not.toMatch(/office_type: '?(state-appellate-judge|utility-commission)/);
    const types = officesOf(run, STATE).map((o) => o.office_type_id);
    expect(types).not.toContain('state-appellate-judge');
    expect(types).not.toContain('utility-commission');
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of scStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of scStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of STATEWIDE_TITLES) {
      const office = stateOffice(title);
      expect([office.office_type_id, office.seats, office.district_key], title).toEqual([
        type,
        1,
        'tiger:state:45',
      ]);
    }
    // Stage 2's refs: 46 Senate districts, 124 House districts, 7 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([46, 124, 7, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs past 2028. The constitutional officers are elected every other even year
    // after 1970 (S.C. Const. art. IV, § 3; art. VI, § 7): 2026 in the window.
    for (const [title] of STATEWIDE_TITLES) {
      if (title.startsWith('Lieutenant')) {
        continue;
      }
      expect(dates(stateOffice(title).slug), title).toEqual(Y2026);
    }
    // The Lieutenant Governor is elected jointly with the Governor at the general only.
    expect(dates(stateOffice('Lieutenant Governor of South Carolina').slug)).toEqual([
      '2026-11-03 general',
    ]);
    // Every Senate seat in 2024 and 2028; every House district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:45001').slug)).toEqual(Y2028);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:45001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:4501').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
  });

  it('the March filing period and the July petitions', () => {
    // The 2026 calendar: noon on 16 March to noon on 30 March for a party candidate; petitions by
    // noon on 15 July for the general.
    const governor = stateOffice('Governor of South Carolina');
    const elections = electionsOf(run, governor.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const runoff = elections.find((e) => e.kind === 'primary_runoff');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-03-16', '2026-03-30', '12:00'],
    ]);
    expect(shape(general?.source_key)).toEqual([['independent', null, '2026-07-15', '12:00']]);
    expect(shape(runoff?.source_key)).toEqual([]);
    // The Lieutenant Governor files no paper of its own.
    const lieutenant = stateOffice('Lieutenant Governor of South Carolina');
    for (const election of electionsOf(run, lieutenant.slug)) {
      expect(tracksOf(run, election.source_key)).toEqual([]);
    }
  });
});
