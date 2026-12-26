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
import { maRules } from '@citizenrun/rules/states/ma';
import { maHolidays } from '@citizenrun/rules/states/ma/holidays';
import { maStatewidePart } from '@citizenrun/rules/states/ma/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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

// The constitution's rules for the chambers' members, in the merged order (job restrictions, then
// `other`): amend. art. VIII, pt. 2, c. 6, art. II, amend. art. LXV, and the bribery clause of
// pt. 2, c. 6, art. II.
const OUTSIDE_JUDGE_OR_FEDERAL =
  'a judge of a Massachusetts court (the court of sessions excepted) or a holder of a federal office (postmasters excepted) may not hold the office at the same time';
const NO_OTHER_OFFICE =
  'may hold no other Massachusetts office except those the constitution allows, and no office, pension or salary from any other state or government';
const CHAMBER_RULES: readonly (readonly [string, string])[] = [
  [
    'outside_employment_ban',
    'a judge of a Massachusetts court (the court of sessions excepted) or a holder of a federal office (postmasters excepted) may not at the same time have a seat',
  ],
  [
    'outside_employment_ban',
    'a justice of the Supreme Judicial Court, the Secretary, the Attorney General, the Solicitor General, the Treasurer and Receiver-General, a judge or register of probate, a sheriff, a register of deeds, the clerks the article names or a customs officer may not at the same time have a seat',
  ],
  [
    'outside_employment_ban',
    'may not, during the term, be appointed to an office created, or whose pay was increased, during the term, nor be paid extra for a recess committee or commission',
  ],
  [
    'other',
    'not convicted, in due course of law, of bribery or corruption in obtaining an election or appointment',
  ],
];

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
        chamber.term_start && !('kind' in chamber.term_start.value)
          ? chamber.term_start.value.nth_weekday
          : undefined,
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
        ['residency', 'other'],
      ],
      [
        'state-house',
        'State Representative, {label}',
        2,
        null,
        ['A:all:2022+2'],
        { n: 1, weekday: 'wed' },
        ['residency', 'other'],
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
    // The statute pass adds the incompatible offices of amend. art. VIII and pt. 2, c. 6, art. II.
    expect(office('Governor of Massachusetts').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['residency', 'an inhabitant of Massachusetts for the seven years before the election'],
      ['outside_employment_ban', OUTSIDE_JUDGE_OR_FEDERAL],
      ['outside_employment_ban', NO_OTHER_OFFICE],
    ]);
    expect(office('State Auditor of Massachusetts').eligibility?.map((e) => e.value)).toEqual([
      'an inhabitant of Massachusetts for the five years before the election',
    ]);
    // Governor pay is populated from the verified statutory biennial adjustment.
    expect(office('Governor of Massachusetts').pay_annual_cents).toBe(24349254);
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
    // Art. CI, §§ 1 and 2; the statute pass adds the constitution's incompatible offices and the
    // bribery disqualification (CHAMBER_RULES).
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
      ...CHAMBER_RULES,
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:MA|state-house')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['residency', 'an inhabitant of the district for the year before the election'],
      ...CHAMBER_RULES,
    ]);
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
        '2030-09-17 primary democratic',
        '2030-09-17 primary republican',
        '2030-11-05 general',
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

describe('Massachusetts statute pass, statewide', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'ma');
  const CONSTITUTION = 'https://malegislature.gov/Laws/Constitution';
  const LAWS = 'https://malegislature.gov/Laws/GeneralLaws/';
  const PRIM = `${LAWS}PartI/TitleIV/Chapter32/Section23`;
  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder, read as the pipeline reads it.
    expect((await readTemplateFile(MERGED)).length).toBeGreaterThan(0);
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: maRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffices(title: string) {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found.length, title).toBeGreaterThan(0);
    return found;
  }

  /** Each office's rows as [power id, relevance, source URL], in the expansion's power-id order. */
  function powerRows(title: string) {
    return mergedOffices(title).map((o) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === o.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url]),
    );
  }

  function statewideEntry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function chamber(type: 'state-senate' | 'state-house') {
    const found = merged.template.template.legislature.find((c) => c.office_type === type);
    if (found === undefined) {
      throw new Error(`no chamber ${type}`);
    }
    return found;
  }

  // Written by hand from the fragment: the judicial nominations (pt. 2, c. 2, § 1, art. IX), the
  // certification of the state election with the council (c. 54, § 116), the Commissioner of
  // Insurance (c. 26, § 6), the seat on the PRIM board (c. 32, § 23(2A)(a)), the nine appointed
  // members of the Board of Elementary and Secondary Education (c. 15, § 1E) and the veto (pt. 2,
  // c. 1, § 1, art. II), ordered by power id.
  const GOVERNOR = [
    ['bail-and-sentencing', 1, CONSTITUTION],
    ['election-administration', 2, `${LAWS}PartI/TitleVIII/Chapter54/Section116`],
    ['insurance-rate-review', 1, `${LAWS}PartI/TitleII/Chapter26/Section6`],
    ['pension-investment', 2, PRIM],
    ['state-education-policy', 1, `${LAWS}PartI/TitleII/Chapter15/Section1E`],
    ['state-legislation', 2, CONSTITUTION],
  ];

  it('statute powers carry their quotes', () => {
    const [governor] = mergedOffices('Governor of Massachusetts');
    const rows = merged.expand.officePowers.filter((p) => p.office_key === governor?.slug);
    expect(rows.map((p) => [p.power_id, p.relevance, p.source_url])).toEqual(GOVERNOR);
    const written = new Map(statewideEntry('governor').powers.map((p) => [p.power, p]));
    expect(written.size).toBe(GOVERNOR.length);
    for (const row of rows) {
      expect(row.quote, row.power_id).toBe(written.get(row.power_id)?.quote);
      expect(row.quote?.length ?? 0, row.power_id).toBeGreaterThan(0);
    }
    expect(rows.find((p) => p.power_id === 'state-legislation')?.quote).toBe(
      'No bill or resolve of the senate or house of representatives shall become a law, and have force as such, until it shall have been laid before the governor for his revisal; and if he, upon such revision, approve thereof, he shall signify his approbation by signing the same.',
    );
    expect(rows.find((p) => p.power_id === 'insurance-rate-review')?.quote).toBe(
      'Upon the expiration of the term of office of a commissioner, his successor shall be appointed by the governor for a term coterminous with that of the governor, and shall serve at the pleasure of the governor.',
    );
  });

  it('every statewide office of the pass carries its statute powers', () => {
    // C. 12, § 10 and c. 149, § 2 (the Attorney General); c. 54, §§ 40 and 25B(i) (the
    // Secretary); c. 32, § 23(2A)(a) and c. 29, § 38 (the Treasurer); pt. 2, c. 2, § 1, art. IX
    // and c. 54, § 115 (the councillors); c. 32, § 23(2A)(a) (the retirement and PRIM boards).
    expect(powerRows('Attorney General of Massachusetts')).toEqual([
      [
        ['charging-decisions', 2, `${LAWS}PartI/TitleII/Chapter12/Section10`],
        ['labor-law-enforcement', 2, `${LAWS}PartI/TitleXXI/Chapter149/Section2`],
      ],
    ]);
    expect(powerRows('Secretary of the Commonwealth of Massachusetts')).toEqual([
      [
        ['election-administration', 2, `${LAWS}PartI/TitleVIII/Chapter54/Section40`],
        ['election-rules-enforcement', 2, `${LAWS}PartI/TitleVIII/Chapter54/Section25B`],
      ],
    ]);
    expect(powerRows('Treasurer and Receiver-General of Massachusetts')).toEqual([
      [
        ['pension-investment', 2, PRIM],
        ['public-fund-investment', 3, `${LAWS}PartI/TitleIII/Chapter29/Section38`],
      ],
    ]);
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(powerRows(`Governor's Councillor, District ${String(n)}`)).toEqual([
        [
          ['bail-and-sentencing', 1, CONSTITUTION],
          ['election-administration', 2, `${LAWS}PartI/TitleVIII/Chapter54/Section115`],
        ],
      ]);
    }
    expect(powerRows(PRIM_T)).toEqual([[['pension-investment', 3, PRIM]]]);
    expect(powerRows(PRIM_S)).toEqual([[['pension-investment', 3, PRIM]]]);
    expect(powerRows(SRB)).toEqual([[['pension-investment', 2, PRIM]]]);
    expect(powerRows(TRB)).toEqual([[['pension-investment', 2, PRIM]]]);
    // The councillors' grant is the whole sentence of art. IX; the Governor's quote stops at the
    // nomination, so no quote is shared between the two bodies.
    const councilQuote = statewideEntry('governors-council').powers[0]?.quote ?? '';
    const governorQuote = statewideEntry('governor').powers[0]?.quote ?? '';
    expect(councilQuote).toContain('by and with the advice and consent of the council');
    expect(governorQuote).not.toBe(councilQuote);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Lieutenant Governor sits on the Council and exercises its constitutional warrant power;
    // the State Auditor audits state accounts under M.G.L. c. 11, § 12.
    expect(powerRows('Lieutenant Governor of Massachusetts')).toEqual([
      [['public-fund-investment', 1, CONSTITUTION]],
    ]);
    expect(powerRows('State Auditor of Massachusetts')).toEqual([
      [['public-fund-investment', 2, `${LAWS}PartI/TitleII/Chapter11/Section12`]],
    ]);
    expect(statewideEntry('lieutenant-governor').powers.map((p) => [p.power, p.relevance])).toEqual(
      [['public-fund-investment', 1]],
    );
    expect(statewideEntry('state-auditor').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-fund-investment', 2],
    ]);
    // Both chambers carry their constitutional lawmaking powers with quotes.
    expect(chamber('state-senate').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['state-legislation', 2],
      ['state-health-law', 2],
    ]);
    expect(chamber('state-house').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['state-legislation', 2],
      ['state-health-law', 2],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    expect(
      chamberEligibility(merged.template, 'state-senate', `${STATE}|state-senate`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      [
        'residency',
        'an inhabitant of Massachusetts for the five years before the election, and of the district when elected',
      ],
      ...CHAMBER_RULES,
    ]);
    expect(
      chamberEligibility(merged.template, 'state-house', `${STATE}|state-house`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['residency', 'an inhabitant of the district for the year before the election'],
      ...CHAMBER_RULES,
    ]);
    for (const type of ['state-senate', 'state-house'] as const) {
      const rules = [...chamber(type).eligibility, ...chamber(type).job_restrictions];
      expect(new Set(rules.map((rule) => rule.source_url)), type).toEqual(new Set([CONSTITUTION]));
    }
    expect(chamber('state-house').job_restrictions[2]?.citation).toBe(
      'Mass. Const. amend. art. LXV',
    );
  });

  it('terms start as the law says', () => {
    // Amend. art. LXXXII (art. LXIV, § 1): the members' terms "begin with the first Wednesday in
    // January succeeding their election", the Secretary's, Treasurer's, Auditor's and Attorney
    // General's "with the third Wednesday in January succeeding their election". 1 January 2027
    // is a Friday.
    const senate = chamber('state-senate').term_start;
    expect(senate?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'wed' },
      year_offset: 1,
    });
    expect(chamber('state-house').term_start?.value).toEqual(senate?.value);
    expect(senate ? termStartDate(senate.value, 2026) : null).toBe('2027-01-06');
    const secretary = statewideEntry('secretary-of-the-commonwealth').term_start;
    expect(secretary?.citation).toBe('Mass. Const. amend. art. LXXXII (art. LXIV, § 1)');
    expect(secretary ? termStartDate(secretary.value, 2026) : null).toBe('2027-01-20');
    for (const key of ['governor', 'lieutenant-governor']) {
      const start = statewideEntry(key).term_start;
      expect(start?.value, key).toEqual({
        kind: 'on_or_after',
        month: 1,
        from_day: 2,
        weekday: 'thu',
        year_offset: 1,
      });
      expect(start ? termStartDate(start.value, 2026) : null, key).toBe('2027-01-07');
    }
    expect(statewideEntry('governor').roster_url).toBe(
      'https://www.mass.gov/orgs/office-of-the-governor',
    );
    expect(statewideEntry('governors-council').term_start, 'governors-council').toBeNull();
  });
});
