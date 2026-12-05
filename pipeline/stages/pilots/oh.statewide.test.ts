// Ohio's statewide family (D-950, D-951): its fragment checked alone, the entries it moved from
// the single file compared with that file, and the fragment expanded over the saved state unit and
// stage 2's office refs with the registered module. Every expected value below is written by hand
// from the fragment, the saved units and the cited sections, never computed by the code under test.
// The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:OH';
const STATE_DISTRICT = 'tiger:state:39';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the module does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['oh_local_odd', 'oh_state_primary'],
  trackSets: ['oh_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  parts: [stubSections],
  base: ohBaseRules,
});

/** The member-elected trustee seats this fragment added, in order, with their seat counts. */
const PENSION_SEATS: readonly (readonly [string, string, number])[] = [
  [
    'opers-employee-members',
    'Public Employees Retirement Board, employee members elected by the employee members of the system',
    5,
  ],
  [
    'opers-retirant-members',
    'Public Employees Retirement Board, retirant members elected by the former members of the system',
    2,
  ],
  [
    'strs-contributing-members',
    'State Teachers Retirement Board, contributing members elected by the members of the system',
    2,
  ],
  [
    'strs-retired-teacher-member',
    'State Teachers Retirement Board, retired teacher member elected at the election for contributing members',
    1,
  ],
  [
    'sers-employee-members',
    'School Employees Retirement Board, employee members elected by the members of the system',
    4,
  ],
  [
    'sers-retirant-members',
    'School Employees Retirement Board, retirant members elected by the former members of the system',
    2,
  ],
  [
    'opf-police-members',
    'Ohio Police and Fire Pension Fund Board of Trustees, police officer members elected by police officers',
    2,
  ],
  [
    'opf-firefighter-members',
    'Ohio Police and Fire Pension Fund Board of Trustees, firefighter members elected by firefighters',
    2,
  ],
  [
    'opf-police-retirant-member',
    'Ohio Police and Fire Pension Fund Board of Trustees, police retirant member elected by the police retirants',
    1,
  ],
  [
    'opf-firefighter-retirant-member',
    'Ohio Police and Fire Pension Fund Board of Trustees, firefighter retirant member elected by the firefighter retirants',
    1,
  ],
  [
    'hprs-employee-members',
    'State Highway Patrol Retirement Board, employee-members elected by the contributing members',
    5,
  ],
  [
    'hprs-retirant-members',
    'State Highway Patrol Retirement Board, retirant members elected by the service and disability retirants',
    2,
  ],
];

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'oh-statewide-'));
  const templatePath = join(dir, 'oh.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('OH statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'OH' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the module', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'OH',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.stubbed).not.toContain('eligibility_common');
  });

  it('the moved entries are unchanged', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml'),
    );
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Every statewide entry of the single file, in its order, then the added trustee seats. The
    // Governor's job restriction is the one field the family completed on a moved entry; the
    // single file had none.
    const moved = statewide.slice(0, single.statewide.length);
    expect(moved.map((entry) => ({ ...entry, job_restrictions: [] }))).toEqual(single.statewide);
    expect(single.statewide.every((entry) => entry.job_restrictions.length === 0)).toBe(true);
    expect(statewide.slice(single.statewide.length).map((entry) => entry.key)).toEqual(
      PENSION_SEATS.map(([key]) => key),
    );
    // The chambers are the single file's but for pay, eligibility and job restrictions, which the
    // single file left null or empty and the family completed.
    expect(
      legislature.map((chamber) => ({
        ...chamber,
        pay: null,
        eligibility: [],
        job_restrictions: [],
      })),
    ).toEqual(single.legislature);
    expect(
      single.legislature.map((c) => [c.pay, c.eligibility.length, c.job_restrictions.length]),
    ).toEqual([
      [null, 0, 0],
      [null, 0, 0],
    ]);
    expect(own['federal']).toEqual(single.federal);
    expect(own['parties_with_primaries']).toEqual(single.parties_with_primaries);
    expect(own['calendar_pages']).toEqual(single.calendar_pages);
    expect(single.eligibility_common).toEqual([]);
  });

  it('the completed values are the cited ones', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const common = StateTemplateSchema.shape.eligibility_common.parse(own['eligibility_common']);
    // Ohio Const. art. XV, sec. 4 and art. V, sec. 1: every officer is an elector, a citizen of
    // eighteen years.
    expect(common.map((e) => [e.kind, e.value, e.citation])).toEqual([
      [
        'registered_voter',
        'has the qualifications of an elector of Ohio',
        'Ohio Const. art. XV, sec. 4',
      ],
      ['min_age', '18', 'Ohio Const. art. V, sec. 1'],
      ['other', 'United States citizen', 'Ohio Const. art. V, sec. 1'],
    ]);
    for (const chamber of legislature) {
      // The Legislative Service Commission's 2026 table: Member, $73,609 (R.C. 101.27).
      expect(chamber.pay).toMatchObject({
        kind: 'salary',
        amount_cents: 7_360_900,
        period: 'year',
      });
      expect(chamber.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['residency', 'Ohio Const. art. II, sec. 3'],
      ]);
      expect(chamber.job_restrictions.map((e) => [e.kind, e.citation])).toEqual([
        ['outside_employment_ban', 'Ohio Const. art. II, sec. 4'],
      ]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const titles = new Set([
      'Governor of Ohio',
      'Lieutenant Governor of Ohio',
      'Ohio Secretary of State',
      'Ohio Attorney General',
      'Ohio Treasurer of State',
      'Ohio Auditor of State',
      ...PENSION_SEATS.map(([, title]) => title),
    ]);
    const own = officesOf(run, STATE).filter((o) => titles.has(o.title));
    expect(own).toHaveLength(titles.size);
    for (const o of own) {
      expect(o.district_key, o.title).toBe(STATE_DISTRICT);
    }
    expect(office('Governor of Ohio').office_type_id).toBe('governor');
    expect(office('Ohio Auditor of State').office_type_id).toBe('statewide-executive-other');
    for (const [, title, seats] of PENSION_SEATS) {
      const seat = office(title);
      expect([seat.office_type_id, seat.seats], title).toEqual(['pension-board', seats]);
    }
    // Every officer is an elector (art. XV, sec. 4); the Governor alone also carries art. III,
    // sec. 14's bar on holding another office; a trustee seat carries the common items only.
    expect(office('Governor of Ohio').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '18'],
      ['registered_voter', 'has the qualifications of an elector of Ohio'],
      [
        'outside_employment_ban',
        'no member of Congress or other person holding a state or federal office may execute the office of governor',
      ],
      ['other', 'United States citizen'],
    ]);
    expect(office(PENSION_SEATS[0]?.[1] ?? '').eligibility?.map((e) => e.kind)).toEqual([
      'min_age',
      'registered_voter',
      'other',
    ]);
    // The executive officers' pay is not known yet: R.C. 141.01's amounts grow by R.C. 141.011's
    // yearly percentages and no official page states the current amount.
    expect(office('Governor of Ohio').pay_annual_cents).toBeNull();
  });

  it('legislative offices take their chamber eligibility', () => {
    // The chambers' offices are stage 2's (PIPE-known-bodies); their eligibility comes from the
    // chamber entry this fragment completed, merged with the common items.
    for (const chamber of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(run.template, chamber, `state:OH|${chamber}`)?.map((e) => e.kind),
        chamber,
      ).toEqual(['min_age', 'residency', 'registered_voter', 'outside_employment_ban', 'other']);
    }
    // The saved stage 2 refs the chambers apply to: 33 Senate and 99 House districts.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([count('state-senate'), count('state-house')]).toEqual([33, 99]);
  });

  it('elections follow the schedules', () => {
    // In the expansion window around today, 1 December 2026, the executive officers are
    // elected in 2026 (Ohio Const. art. III, sec. 2: four-year terms from 1959; stagger first 1990):
    // the primary of the first Tuesday after the first Monday in May, 5 May 2026, for the two major
    // parties (no minor party's primary in 2026), and the general of 3 November 2026.
    const exec2026 = [
      '2026-05-05 primary democratic',
      '2026-05-05 primary republican',
      '2026-11-03 general',
    ];
    expect(dates('Governor of Ohio')).toEqual(exec2026);
    expect(dates('Ohio Auditor of State')).toEqual(exec2026);
    // The retirement boards conduct their own elections: no public election (D-330).
    for (const [, title] of PENSION_SEATS) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('pension trustees file nothing with an election official', async () => {
    // A seat elected only by a retirement system's members is not a public election: no contest,
    // no filing track, and no party label.
    const statewide = StateTemplateSchema.shape.statewide.parse((await ownFragment())['statewide']);
    const seats = statewide.filter((entry) => entry.office_type === 'pension-board');
    expect(seats.map((entry) => entry.key)).toEqual(PENSION_SEATS.map(([key]) => key));
    for (const seat of seats) {
      expect(
        [seat.schedule, seat.track_set, seat.partisan, seat.term_years?.value],
        seat.key,
      ).toEqual(['oh_pension_board', 'oh_pension_board', null, 4]);
    }
    const slugs = new Set(PENSION_SEATS.map(([, title]) => office(title).slug));
    const elections = run.expand.elections.filter((e) => slugs.has(e.office_key));
    expect(elections).toEqual([]);
    expect(run.deadlines.tracks.filter((t) => slugs.has(t.election_key))).toEqual([]);
  });
});
