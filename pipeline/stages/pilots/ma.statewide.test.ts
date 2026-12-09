// Massachusetts's statewide family (D-950, D-951): its fragment checked alone, validated as a whole
// template and expanded over the saved state unit and stage 2's office refs with the family's
// rules part on Massachusetts's legal holidays. Every expected value below is written by hand from
// the fragment, the saved units and the cited sections, never computed by the code under test. The
// test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { maHolidays } from '@citizenrun/rules/states/ma/holidays';
import { maStatewidePart } from '@citizenrun/rules/states/ma/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma', 'statewide');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:MA';
const STATE_DISTRICT = 'tiger:state:25';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ma_local_odd', 'ma_state_general', 'ma_state_primary'],
  trackSets: ['ma_nonpartisan', 'ma_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'MA',
  holidays: maHolidays,
  parts: [maStatewidePart, stubSections],
});

let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ma-statewide-'));
  const templatePath = join(dir, 'ma.yaml');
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

const SRB =
  "State Board of Retirement, members elected by the members of the state employees' retirement system";
const TRB =
  "Teachers' Retirement Board, members elected by the members of the teachers' retirement system";
const PRIM_T =
  "Pension Reserves Investment Management Board, member elected by the members of the teachers' retirement system";
const PRIM_S =
  "Pension Reserves Investment Management Board, member elected by the members of the state employees' retirement system";

describe('MA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MA' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const fragment = await fragmentTemplateForTest(FRAGMENT);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MA',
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

  it('the statewide offices of the constitution and the retirement laws', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // Mass. Const. amend. arts. XVI, XVII and LXXXII (art. LXIV); M.G.L. c. 10, § 18, c. 15, § 16
    // and c. 32, § 23(2A)(a). The utility, insurance, labor and land offices are appointed.
    expect(
      statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.arrangement,
        entry.seats.count?.value ?? entry.seats.district_count?.value,
        entry.term_years?.value,
        entry.stagger.map((group) => `${String(group.first)}+${String(group.every)}`).join(),
        entry.schedule,
        entry.track_set,
        entry.wikidata_position,
      ]),
    ).toEqual([
      [
        'governor',
        'governor',
        'at_large',
        1,
        4,
        '2022+4',
        'ma_state_election',
        'ma_partisan',
        null,
      ],
      [
        'lieutenant-governor',
        'statewide-executive-other',
        'at_large',
        1,
        4,
        '2022+4',
        'ma_state_election',
        'ma_partisan',
        null,
      ],
      [
        'secretary-of-the-commonwealth',
        'secretary-of-state',
        'at_large',
        1,
        4,
        '2022+4',
        'ma_state_election',
        'ma_partisan',
        null,
      ],
      [
        'attorney-general',
        'attorney-general',
        'at_large',
        1,
        4,
        '2022+4',
        'ma_state_election',
        'ma_partisan',
        null,
      ],
      [
        'treasurer-and-receiver-general',
        'state-treasurer',
        'at_large',
        1,
        4,
        '2022+4',
        'ma_state_election',
        'ma_partisan',
        'Q7836752',
      ],
      [
        'state-auditor',
        'statewide-executive-other',
        'at_large',
        1,
        4,
        '2022+4',
        'ma_state_election',
        'ma_partisan',
        'Q6784375',
      ],
      [
        'governors-council',
        'statewide-executive-other',
        'by_district',
        8,
        2,
        '',
        'ma_state_election',
        'ma_partisan',
        'Q6784274',
      ],
      [
        'state-retirement-board-elected-members',
        'pension-board',
        'at_large',
        2,
        3,
        '',
        'ma_pension_board',
        'ma_pension_board',
        null,
      ],
      [
        'teachers-retirement-board-elected-members',
        'pension-board',
        'at_large',
        2,
        4,
        '',
        'ma_pension_board',
        'ma_pension_board',
        null,
      ],
      [
        'prim-board-teachers-member',
        'pension-board',
        'at_large',
        1,
        3,
        '',
        'ma_pension_board',
        'ma_pension_board',
        null,
      ],
      [
        'prim-board-state-employees-member',
        'pension-board',
        'at_large',
        1,
        3,
        '',
        'ma_pension_board',
        'ma_pension_board',
        null,
      ],
    ]);
    // No county-set office in this family: every entry is on the state's own district.
    expect(statewide.every((entry) => entry.district === null)).toBe(true);
  });

  it('both chambers follow the constitution', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Art. LXIV, § 1: both chambers elected biennially, terms from the first Wednesday in January;
    // art. CI: one member per district.
    expect(
      legislature.map((chamber) => [
        chamber.office_type,
        chamber.title,
        chamber.term_years?.value,
        chamber.seats_per_district,
        chamber.district_groups.map(
          (group) =>
            `${group.group}:${String(group.districts)}:${String(group.first)}+${String(group.every)}`,
        ),
        chamber.term_start?.value.nth_weekday,
        chamber.eligibility.map((item) => item.kind),
      ]),
    ).toEqual([
      [
        'state-senate',
        'State Senator, {label}',
        2,
        null,
        ['A:all:2022+2'],
        { n: 1, weekday: 'wed' },
        ['residency'],
      ],
      [
        'state-house',
        'State Representative, {label}',
        2,
        null,
        ['A:all:2022+2'],
        { n: 1, weekday: 'wed' },
        ['residency'],
      ],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(maStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(maStatewidePart.trackSets));
    expect(
      StateTemplateSchema.shape.parties_with_primaries.parse(own['parties_with_primaries']),
    ).toEqual(['democratic', 'republican']);
  });

  it('each saved unit expands to its offices', () => {
    // Six executive offices, the eight councillor districts (each a stand-in district of the state
    // until a councillor-district layer is loaded) and the four retirement-board entries.
    const council = (n: number) => [
      `Governor's Councillor, District ${String(n)}`,
      'statewide-executive-other',
      `parent_fallback:${STATE}:district-${String(n)}`,
      1,
    ];
    expect(
      officesOf(run, STATE)
        .map((o) => [o.title, o.office_type_id, o.district_key, o.seats])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual(
      [
        ['Attorney General of Massachusetts', 'attorney-general', STATE_DISTRICT, 1],
        ['Governor of Massachusetts', 'governor', STATE_DISTRICT, 1],
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(council),
        ['Lieutenant Governor of Massachusetts', 'statewide-executive-other', STATE_DISTRICT, 1],
        [PRIM_S, 'pension-board', STATE_DISTRICT, 1],
        [PRIM_T, 'pension-board', STATE_DISTRICT, 1],
        ['Secretary of the Commonwealth of Massachusetts', 'secretary-of-state', STATE_DISTRICT, 1],
        ['State Auditor of Massachusetts', 'statewide-executive-other', STATE_DISTRICT, 1],
        [SRB, 'pension-board', STATE_DISTRICT, 2],
        [TRB, 'pension-board', STATE_DISTRICT, 2],
        ['Treasurer and Receiver-General of Massachusetts', 'state-treasurer', STATE_DISTRICT, 1],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    // Pt. 2, c. 2, § 1, art. II: seven years an inhabitant; art. XVII: five years for the
    // Secretary, Treasurer, Auditor and Attorney General.
    expect(office('Governor of Massachusetts').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['residency', 'an inhabitant of Massachusetts for the seven years before the election'],
    ]);
    expect(office('State Auditor of Massachusetts').eligibility?.map((e) => e.value)).toEqual([
      'an inhabitant of Massachusetts for the five years before the election',
    ]);
    // Pay is null: the salaries are adjusted from base amounts by later determinations.
    expect(office('Governor of Massachusetts').pay_annual_cents).toBeNull();
    // Stage 2's offices: one per SLDU and SLDL district, and the congressional seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([40, 160, 9, 2]);
    // The named districts keep their TIGER names (the 10th Bristol District, not "District 10").
    expect(units.knownRefs.find((ref) => ref.district_key === 'tiger:sldl:25019')?.slug).toBe(
      'ma-massachusetts-10th-bristol-district',
    );
  });

  it('legislative offices take their chamber eligibility', () => {
    // Art. CI, §§ 1 and 2.
    expect(
      chamberEligibility(run.template, 'state-senate', 'state:MA|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      [
        'residency',
        'an inhabitant of Massachusetts for the five years before the election, and of the district when elected',
      ],
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:MA|state-house')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([['residency', 'an inhabitant of the district for the year before the election']]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 7 December 2026 to 1,095 days after it. The six
    // executive offices are elected every four years from 2022, so in 2026 only: the state primary
    // of St. 2025, c. 34, § 1 (1 September), one per party, and the state election on 3 November.
    for (const title of [
      'Governor of Massachusetts',
      'Lieutenant Governor of Massachusetts',
      'Secretary of the Commonwealth of Massachusetts',
      'Attorney General of Massachusetts',
      'Treasurer and Receiver-General of Massachusetts',
      'State Auditor of Massachusetts',
    ]) {
      expect(dates(office(title).slug), title).toEqual([
        '2026-09-01 primary democratic',
        '2026-09-01 primary republican',
        '2026-11-03 general',
      ]);
    }
    // The councillors are elected biennially: 2026, and 2028 on section 28's seventh Tuesday
    // before 7 November (19 September).
    expect(dates(office("Governor's Councillor, District 3").slug)).toEqual([
      '2026-09-01 primary democratic',
      '2026-09-01 primary republican',
      '2026-11-03 general',
      '2028-09-19 primary democratic',
      '2028-09-19 primary republican',
      '2028-11-07 general',
    ]);
    // The board seats are elected by the systems' members, with no public contest.
    for (const o of officesOf(run, STATE).filter((x) => x.office_type_id === 'pension-board')) {
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    // The saved stage 2 refs were built before Massachusetts had a template, so they name no
    // schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(200);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it("the Governor's 2026 tracks follow the two-step deadlines", () => {
    // Party papers: the registrars by 5 May (28 days before), the state secretary by the first
    // Tuesday in June (2 June) at 5 p.m. (§§ 7, 48; the Secretary's calendar gives the hour).
    // Unenrolled papers: the registrars by 28 July, the state secretary by the last Tuesday in
    // August (25 August) before 5 p.m. (§ 10).
    const elections = electionsOf(run, office('Governor of Massachusetts').slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-05-05', '2026-06-02', '17:00']]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['independent', '2026-07-28', '2026-08-25', '17:00']]);
  });
});
