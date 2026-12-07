// Pennsylvania's statewide family (D-950, D-951): its fragment checked alone, validated as a whole
// template and expanded over the saved state unit and stage 2's office refs with the family's rules
// part on Pennsylvania's legal holidays. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The test
// asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paHolidays } from '@citizenrun/rules/states/pa/holidays';
import { paStatewidePart } from '@citizenrun/rules/states/pa/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'statewide');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:PA';
const STATE_DISTRICT = 'tiger:state:42';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['pa_local_odd', 'pa_state_general', 'pa_state_primary'],
  trackSets: ['pa_nonpartisan', 'pa_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'PA',
  holidays: paHolidays,
  parts: [paStatewidePart, stubSections],
});

let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'pa-statewide-'));
  const templatePath = join(dir, 'pa.yaml');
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

describe('PA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'PA' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const fragment = await fragmentTemplateForTest(FRAGMENT);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'PA',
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
    ]) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('the statewide offices of the constitution and the retirement code', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // Pa. Const. art. IV, §§ 1 to 4.1 and 18; 24 Pa.C.S. § 8501(a). The Secretary of the
    // Commonwealth, the utility commissioners and the department heads are appointed.
    expect(
      statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value,
        entry.term_years?.value,
        entry.term_limit_terms?.value ?? null,
        entry.stagger.map((group) => `${String(group.first)}+${String(group.every)}`).join(),
        entry.schedule,
        entry.track_set,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 4, 2, '2022+4', 'pa_primary_general', 'pa_partisan', null],
      [
        'lieutenant-governor',
        'statewide-executive-other',
        1,
        4,
        null,
        '2022+4',
        'pa_primary_general',
        'pa_partisan',
        null,
      ],
      [
        'attorney-general',
        'attorney-general',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        null,
      ],
      [
        'auditor-general',
        'statewide-executive-other',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        'Q7163652',
      ],
      [
        'state-treasurer',
        'state-treasurer',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        'Q7164215',
      ],
      [
        'psers-professional-members',
        'pension-board',
        3,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
      [
        'psers-annuitant-member',
        'pension-board',
        1,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
      [
        'psers-nonprofessional-member',
        'pension-board',
        1,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
    ]);
  });

  it('both chambers follow the constitution', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Art. II, § 3: four-year Senate and two-year House terms; Schedule No. 1, § 4: the
    // odd-numbered Senate districts were first elected for four years in 1876 (so in years
    // divisible by four), the even-numbered ones two years later.
    expect(
      legislature.map((chamber) => [
        chamber.office_type,
        chamber.term_years?.value,
        chamber.seats_per_district,
        chamber.district_groups.map(
          (group) =>
            `${group.group}:${String(group.districts)}:${String(group.first)}+${String(group.every)}`,
        ),
        chamber.eligibility.map((item) => `${item.kind} ${item.value}`)[0],
      ]),
    ).toEqual([
      ['state-senate', 4, null, ['A:odd:2024+4', 'B:even:2022+4'], 'min_age 25'],
      ['state-house', 2, null, ['A:all:2022+2'], 'min_age 21'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(paStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(paStatewidePart.trackSets));
    for (const id of [...paStatewidePart.schedules, ...paStatewidePart.trackSets]) {
      expect(id).toMatch(/^pa_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The five executive offices of art. IV and the three PSERS entries of 24 Pa.C.S. § 8501(a),
    // each on the state's own district; the PSERS professional members are three seats.
    expect(
      officesOf(run, STATE).map((o) => [o.title, o.office_type_id, o.district_key, o.seats]),
    ).toEqual(
      [
        ['Attorney General of Pennsylvania', 'attorney-general', STATE_DISTRICT, 1],
        ['Auditor General of Pennsylvania', 'statewide-executive-other', STATE_DISTRICT, 1],
        ['Governor of Pennsylvania', 'governor', STATE_DISTRICT, 1],
        ['Lieutenant Governor of Pennsylvania', 'statewide-executive-other', STATE_DISTRICT, 1],
        [
          "Public School Employees' Retirement Board, member elected by the active nonprofessional members",
          'pension-board',
          STATE_DISTRICT,
          1,
        ],
        [
          "Public School Employees' Retirement Board, member elected by the annuitants and Class DC participants receiving distributions",
          'pension-board',
          STATE_DISTRICT,
          1,
        ],
        [
          "Public School Employees' Retirement Board, members elected by the active professional members",
          'pension-board',
          STATE_DISTRICT,
          3,
        ],
        ['State Treasurer of Pennsylvania', 'state-treasurer', STATE_DISTRICT, 1],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    // Art. IV, § 5: thirty years of age, a citizen and seven years an inhabitant; § 6: no member of
    // Congress or holder of another office may exercise it; the Attorney General also a member of
    // the bar (§ 4.1). No common item (eligibility_common is empty).
    expect(office('Governor of Pennsylvania').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['residency', 'an inhabitant of Pennsylvania for the seven years before the election'],
      [
        'outside_employment_ban',
        'no member of Congress or holder of another office under the United States or Pennsylvania may exercise the office, except an attorney-at-law or a member of the National Guard or a reserve component',
      ],
      ['other', 'a citizen of the United States'],
    ]);
    expect(office('Attorney General of Pennsylvania').eligibility?.map((e) => e.value)[3]).toBe(
      'a citizen of the United States and a member of the bar of the Supreme Court of Pennsylvania',
    );
    // Pay is null: the Public Official Compensation Law states 1995 amounts raised each year.
    expect(office('Governor of Pennsylvania').pay_annual_cents).toBeNull();
    // Stage 2's offices: one per SLDU and SLDL district, and the congressional seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([50, 203, 17, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    // Art. II, §§ 5 and 6.
    const residency =
      'a citizen and inhabitant of Pennsylvania for four years and of the district for one year before the election, and a resident of the district during the term';
    const ban =
      'no member of Congress or holder of a paid office under the United States or Pennsylvania may be a member, except an attorney-at-law or a member of the National Guard or a reserve component';
    expect(
      chamberEligibility(run.template, 'state-senate', 'state:PA|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '25'],
      ['residency', residency],
      ['outside_employment_ban', ban],
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:PA|state-house')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '21'],
      ['residency', residency],
      ['outside_employment_ban', ban],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 7 December 2026 to 1,095 days after it. The Governor
    // and the Lieutenant Governor are elected every four years from 2022 (art. IV, §§ 3 and 4), so
    // in 2026 only: the primary on the third Tuesday of May (19 May; § 603(a)), one per party with
    // a primary, and the general on 3 November. The row officers are elected every four years from
    // 2024, so in 2028 only (the presidential-year primary on the fourth Tuesday of April).
    for (const title of ['Governor of Pennsylvania', 'Lieutenant Governor of Pennsylvania']) {
      expect(dates(office(title).slug), title).toEqual([
        '2026-05-19 primary democratic',
        '2026-05-19 primary republican',
        '2026-11-03 general',
      ]);
    }
    for (const title of [
      'Attorney General of Pennsylvania',
      'Auditor General of Pennsylvania',
      'State Treasurer of Pennsylvania',
    ]) {
      expect(
        electionsOf(run, office(title).slug).map((e) => [
          e.election_date.slice(0, 4),
          e.kind,
          e.party,
        ]),
        title,
      ).toEqual([
        ['2028', 'primary', 'democratic'],
        ['2028', 'primary', 'republican'],
        ['2028', 'general', null],
      ]);
    }
    // The PSERS seats are elected by the system's members, with no public contest.
    for (const o of officesOf(run, STATE).filter((x) => x.office_type_id === 'pension-board')) {
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    // The saved stage 2 refs were built before Pennsylvania had a template, so they name no
    // schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(253);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it("the Governor's 2026 tracks follow the petition and paper windows", () => {
    // 2026: the 13th Tuesday before 19 May is 17 February and the 10th is 10 March (5 p.m., § 908
    // and § 913(d)); the papers open on the 10th Wednesday, 11 March (§ 953(b)), and close on
    // 1 August, a Saturday, moved to Monday 3 August (1 Pa.C.S. § 1908).
    const elections = electionsOf(run, office('Governor of Pennsylvania').slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-02-17', '2026-03-10', '17:00']]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2026-03-11', '2026-08-03']]);
  });
});
