// New York's statewide family (D-950, D-951): its fragment checked alone, validated as a whole
// template and expanded over the saved state unit and stage 2's office refs with the family's rules
// part on New York's public holidays. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The test
// asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nyHolidays } from '@citizenrun/rules/states/ny/holidays';
import { nyStatewidePart } from '@citizenrun/rules/states/ny/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny', 'statewide');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:NY';
const STATE_DISTRICT = 'tiger:state:36';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ny_local_odd', 'ny_state_general', 'ny_state_primary'],
  trackSets: ['ny_nonpartisan', 'ny_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'NY',
  holidays: nyHolidays,
  parts: [nyStatewidePart, stubSections],
});

let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ny-statewide-'));
  const templatePath = join(dir, 'ny.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

const GOVERNOR = 'Governor of New York';
const LIEUTENANT_GOVERNOR = 'Lieutenant Governor of New York';
const ATTORNEY_GENERAL = 'Attorney General of New York';
const COMPTROLLER = 'New York State Comptroller';
const TEACHER_MEMBERS =
  "Teachers' Retirement System retirement board, members elected from among the members of the system";
const RETIRED_MEMBER =
  "Teachers' Retirement System retirement board, retired teacher member elected by the retired members";

describe('NY statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NY' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const fragment = await fragmentTemplateForTest(FRAGMENT);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NY',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of [
      'statewide',
      'legislature',
      'federal',
      'calendar_pages',
      'parties_with_primaries',
      'eligibility_common',
    ]) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('the statewide offices of the constitution and the education law', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // N.Y. Const. art. IV, § 1 and art. V, § 1 (chosen together in 1938 and each fourth year
    // after); Education Law § 504. The Secretary of State and the department heads are appointed.
    const executive = (key: string, type: string, wikidata: string | null) => [
      key,
      type,
      1,
      4,
      '2022+4',
      'ny_primary_general',
      'ny_partisan',
      wikidata,
    ];
    const trustee = (key: string, seats: number) => [
      key,
      'pension-board',
      seats,
      3,
      '',
      'ny_pension_board',
      'ny_pension_board',
      null,
    ];
    expect(
      statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value,
        entry.term_years?.value,
        entry.stagger.map((group) => `${String(group.first)}+${String(group.every)}`).join(),
        entry.schedule,
        entry.track_set,
        entry.wikidata_position,
      ]),
    ).toEqual([
      executive('governor', 'governor', null),
      executive('lieutenant-governor', 'statewide-executive-other', null),
      executive('attorney-general', 'attorney-general', null),
      executive('comptroller', 'state-treasurer', 'Q16147532'),
      trustee('nystrs-teacher-members', 3),
      trustee('nystrs-retired-member', 1),
    ]);
    expect(statewide.find((entry) => entry.key === 'comptroller')?.roster_url).toBe(
      'https://www.osc.ny.gov/about/comptroller-biography',
    );
  });

  it('both chambers follow the constitution', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Art. III, § 2: both chambers chosen for two years; art. XIII, § 4: the legislative term
    // begins on 1 January; Legislative Law § 5: $142,000 a year from 2023.
    expect(
      legislature.map((chamber) => [
        chamber.office_type,
        chamber.term_years?.value,
        chamber.seats_per_district,
        chamber.district_groups.map(
          (group) =>
            `${group.group}:${String(group.districts)}:${String(group.first)}+${String(group.every)}`,
        ),
        chamber.term_start?.value.month,
        chamber.term_start?.value.day,
        chamber.pay !== null && 'amount_cents' in chamber.pay ? chamber.pay.amount_cents : null,
      ]),
    ).toEqual([
      ['state-senate', 2, null, ['A:all:2022+2'], 1, 1, 14_200_000],
      ['state-house', 2, null, ['A:all:2022+2'], 1, 1, 14_200_000],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(nyStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(nyStatewidePart.trackSets));
    for (const id of [...nyStatewidePart.schedules, ...nyStatewidePart.trackSets]) {
      expect(id).toMatch(/^ny_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The four executive offices of art. IV and art. V and the two Teachers' Retirement System
    // entries of Education Law § 504, each on the state's own district; the teacher members are
    // three seats.
    expect(
      officesOf(run, STATE).map((o) => [o.title, o.office_type_id, o.district_key, o.seats]),
    ).toEqual([
      [ATTORNEY_GENERAL, 'attorney-general', STATE_DISTRICT, 1],
      [GOVERNOR, 'governor', STATE_DISTRICT, 1],
      [LIEUTENANT_GOVERNOR, 'statewide-executive-other', STATE_DISTRICT, 1],
      [COMPTROLLER, 'state-treasurer', STATE_DISTRICT, 1],
      [TEACHER_MEMBERS, 'pension-board', STATE_DISTRICT, 3],
      [RETIRED_MEMBER, 'pension-board', STATE_DISTRICT, 1],
    ]);
    // Art. IV, § 2: thirty years of age, a citizen and five years a resident; the common items of
    // Public Officers Law § 3 are overridden by the office's own items of the same kind.
    expect(office(GOVERNOR).eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['residency', 'a resident of New York for the five years before the election'],
      ['other', 'a citizen of the United States'],
    ]);
    // The retired member: the common age, and the entry's own item in place of the common one.
    expect(office(RETIRED_MEMBER).eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '18'],
      ['other', 'a retired member of the retirement system, elected by the retired members'],
    ]);
    // Pay is null: no section read states the executive salaries.
    expect(office(GOVERNOR).pay_annual_cents).toBeNull();
    // Stage 2's offices: one per SLDU and SLDL district, and the congressional seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([63, 150, 26, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    // Art. III, § 7, and Public Officers Law § 3's age.
    const residency =
      'a resident of New York for five years and of the district for the twelve months before the election';
    const ban =
      'a member elected to Congress or appointed to a civil or military office of the United States, New York or a city vacates the seat, except a member of the national guard, the naval militia or the reserve forces';
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(run.template, chamber, `state:NY|${chamber}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        chamber,
      ).toEqual([
        ['min_age', '18'],
        ['residency', residency],
        ['outside_employment_ban', ban],
        ['other', 'a citizen of the United States'],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 7 December 2026 to 1,095 days after it. The four
    // executive offices are elected every four years from 2022 (art. IV, § 1; art. V, § 1), so in
    // 2026 only: the primary on the fourth Tuesday in June (23 June; § 8-100(1)(a)), one per party
    // with a primary, and the general on 3 November.
    for (const title of [GOVERNOR, LIEUTENANT_GOVERNOR, ATTORNEY_GENERAL, COMPTROLLER]) {
      expect(dates(office(title).slug), title).toEqual([
        '2026-06-23 primary conservative',
        '2026-06-23 primary democratic',
        '2026-06-23 primary republican',
        '2026-06-23 primary working_families',
        '2026-11-03 general',
      ]);
    }
    // The retirement board seats are elected by the system's members, with no public contest.
    for (const o of officesOf(run, STATE).filter((x) => x.office_type_id === 'pension-board')) {
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    // The saved stage 2 refs were built before New York had a template, so they name no schedule
    // and get no election here; the merged template's stage 2 run gives them this fragment's.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(213);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it("the Governor's 2026 tracks follow the petition windows", () => {
    // 2026: the thirteenth Monday before 23 June is 30 March and § 6-158(1-a) closes the period on
    // the twelfth Monday, 6 April, at 5 p.m. at the State Board (§ 1-106(1)); the opportunity-to-
    // ballot petition is due on the eleventh Thursday, 9 April; the independent petition is filed
    // from 19 to 26 May (24 and 23 weeks before 3 November).
    const elections = electionsOf(run, office(GOVERNOR).slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    expect(
      tracksOf(run, primary?.source_key ?? '')
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
        .sort(),
    ).toEqual([
      ['party_primary', '2026-03-30', '2026-04-06', '17:00'],
      ['write_in', null, '2026-04-09', '17:00'],
    ]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2026-05-19', '2026-05-26']]);
  });
});
