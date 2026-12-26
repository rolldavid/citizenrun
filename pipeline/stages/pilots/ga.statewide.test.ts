// Georgia's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over two saved districts of each chamber. Stage 2 ran before the state had a template, so
// its refs carry no schedule; the test gives four of them what stage 2 gives a ref from the
// fragment's legislature and federal entries, written by hand. Every expected value below is worked
// by hand from the fragment, the saved units and the cited sections, never computed by the code
// under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import { gaRules } from '@citizenrun/rules/states/ga';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { gaHolidays } from '@citizenrun/rules/states/ga/holidays';
import { gaStatewidePart } from '@citizenrun/rules/states/ga/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const STATE = 'state:GA';
const STATE_DISTRICT = 'tiger:state:13';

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
    schedules: [...schedules].filter((id) => !gaStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !gaStatewidePart.trackSets.includes(id)),
  };
}

const BIENNIAL: Partial<OfficeRefRow> = {
  schedule: 'ga_biennial',
  track_set: 'ga_partisan',
  partisan: true,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:13001': {
    ...BIENNIAL,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:sldl:13001': {
    ...BIENNIAL,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:1301': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'GA',
    holidays: gaHolidays,
    parts: [gaStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ga-statewide-'));
  const templatePath = join(dir, 'ga.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, ...BIENNIAL };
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

/**
 * An even year's contests as the window lists them: each party's primary on the Tuesday of the
 * twenty-fourth week before the November election (§ 21-2-150), each runoff and the general's runoff
 * on the twenty-eighth day after (§ 21-2-501(a)(1)).
 */
const cycle = (primary: string, runoff: string, general: string, generalRunoff: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff republican`,
  `${general} general`,
  `${generalRunoff} general_runoff`,
];
// The window runs from 2025-11-03 (400 days back) to 2029-12-07.
const Y2026 = cycle('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01');
const Y2028 = cycle('2028-05-23', '2028-06-20', '2028-11-07', '2028-12-05');
// § 46-2-1.1(b)(2), (3): the 2025 special election on 4 November and its runoff on 2 December; the
// special primaries of 17 June and their runoffs of 15 July lie before the window.
const SPECIAL_2025 = ['2025-11-04 special', '2025-12-02 general_runoff'];

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Georgia'],
  ['statewide-executive-other', 'Commissioner of Agriculture of Georgia'],
  ['insurance-commissioner', 'Commissioner of Insurance of Georgia'],
  ['labor-commissioner', 'Commissioner of Labor of Georgia'],
  ['governor', 'Governor of Georgia'],
  ['statewide-executive-other', 'Lieutenant Governor of Georgia'],
  ['secretary-of-state', 'Secretary of State of Georgia'],
] as const;

describe('GA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'GA' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'GA',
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
      'commissioner-of-agriculture',
      'commissioner-of-insurance',
      'commissioner-of-labor',
      'public-service-commission-district-1',
      'public-service-commission-district-2',
      'public-service-commission-district-3',
      'public-service-commission-district-4',
      'public-service-commission-district-5',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of gaStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of gaStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE);
    const executives = state
      .filter((o) => EXECUTIVES.some(([, title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual(EXECUTIVES.map(([type, title]) => [type, title, 1, STATE_DISTRICT]));
    // Stage 2's refs: 56 Senate districts, 180 House districts, 14 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([56, 180, 14, 2]);
  });

  it('five commission seats statewide', () => {
    // Every voter of the state elects every seat (§ 46-2-1(a)); the district is a residency rule.
    const seats = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'utility-commission')
      .map((o) => [o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(seats).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        `Public Service Commissioner, District ${String(n)}`,
        1,
        STATE_DISTRICT,
      ]),
    );
  });

  it('elections follow the schedules', () => {
    // The executive officers are elected in 1986 and every fourth year (Const. art. V, §§ I, III):
    // 2026 only in the window.
    const y2030 = cycle('2030-05-21', '2030-06-18', '2030-11-05', '2030-12-03');
    const y2032 = cycle('2032-05-18', '2032-06-15', '2032-11-02', '2032-11-30');
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual([...Y2026, ...y2030]);
    }
    // The commission seats follow § 46-2-1.1(b): seats 1 and 4 in 2028, seat 5 in 2026, seats 2
    // and 3 at the 2025 special, seat 3 again in 2026; seat 2 next in 2030, past the window.
    const seat = (n: number) =>
      dates(stateOffice(`Public Service Commissioner, District ${String(n)}`));
    expect(seat(1)).toEqual(Y2028);
    expect(seat(2)).toEqual([...SPECIAL_2025, ...y2030]);
    expect(seat(3)).toEqual([...SPECIAL_2025, ...Y2026, ...y2032]);
    expect(seat(4)).toEqual(Y2028);
    expect(seat(5)).toEqual([...Y2026, ...y2032]);
    // The General Assembly and the seats in Congress: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:13001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:13001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:1301').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, ...y2032]);
  });

  it('the 2026 papers of a state senator', () => {
    // The 2026 calendar: qualifying from 9 a.m. on 2 March to noon on 6 March; an independent's
    // notice in the same week and petition from 22 June to noon on 14 July; the write-in notice
    // from 1 January to 8 September. A runoff takes no filing.
    const senator = refOf((r) => r.district_key === 'tiger:sldu:13001');
    const elections = electionsOf(run, senator.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const runoff = elections.find((e) => e.kind === 'general_runoff');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-03-02', '2026-03-06', '12:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-03-02', '2026-03-06', '12:00', '2026-07-14'],
      ['write_in', '2026-01-01', '2026-09-08', null, null],
    ]);
    expect(shape(runoff?.source_key)).toEqual([]);
  });

  it('House and Senate districts elect one member each', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:13001',
      'tiger:sldl:13180',
      'tiger:sldu:13001',
      'tiger:sldu:13056',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'GA',
        stateFips: '13',
        stateName: 'Georgia',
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
      ['tiger:sldl:13001', 'State Representative, District 1', 1],
      ['tiger:sldl:13180', 'State Representative, District 180', 1],
      ['tiger:sldu:13001', 'State Senator, District 1', 1],
      ['tiger:sldu:13056', 'State Senator, District 56', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .map((r) => [r.district_key, r.seats, r.schedule, r.term_years])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(chamberRefs).toEqual([
      ['tiger:sldl:13001', 1, 'ga_biennial', 2],
      ['tiger:sldl:13180', 1, 'ga_biennial', 2],
      ['tiger:sldu:13001', 1, 'ga_biennial', 2],
      ['tiger:sldu:13056', 1, 'ga_biennial', 2],
    ]);
  });
});

// D-942: the statute pass, on the merged template (every family's fragment) with the composed
// module, over this family's saved state unit. Each expected value is copied by hand from the
// fragment and the cited sections.
const MERGED = join(repoRoot(), 'data', 'templates', 'ga');
const LIBRARY =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/';
const CONSTITUTION = `${LIBRARY}2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0`;
const TITLE_21 = `${LIBRARY}t21-(v18)-2023-pdf.pdf`;
const TITLE_33 = `${LIBRARY}t33-ch1-22-(v24)-pdf.pdf`;
const TITLE_34 = `${LIBRARY}t34-(v26)-pdf.pdf`;
const TITLE_45 = `${LIBRARY}t45-(v33)-pdf.pdf?sfvrsn=c5ce751b_0`;
const TITLE_46 = `${LIBRARY}t46-(v34)-2025-pdf.pdf?sfvrsn=48adb3c4_0`;
const BOARD_OF_EDUCATION =
  '(a) There shall be a State Board of Education which shall consist of one member from each congressional district in the state appointed by the Governor and confirmed by the Senate.';
const LEGISLATIVE_POWER =
  'The legislative power of the state shall be vested in a General Assembly which shall consist of a Senate and a House of Representatives.';
const COMMISSION_RATES =
  '(a) The commission shall have exclusive power to determine what are just and reasonable rates and charges to be made by any person, firm, or corporation subject to its jurisdiction.';
const RESIGN_TO_RUN =
  'an elected state, county or municipal official who qualifies for this office vacates the office held when the new term begins more than 30 days before the old one ends';

describe('Georgia statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: gaRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The office's power rows, by power id, as [id, relevance, source_url, quote]. */
  function powersOf(title: string): unknown[][] {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug ?? '';
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0))
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  it('statute powers carry their quotes', () => {
    // The Governor: reviews and may veto every bill (art. V, § II, ¶ IV; the General Assembly
    // passes it and may override), and appoints the State Board of Education with the Senate's
    // consent (art. VIII, § II, ¶ I(a); relevance 1: appoints whoever decides).
    expect(powersOf('Governor of Georgia')).toEqual([
      ['state-education-policy', 1, CONSTITUTION, BOARD_OF_EDUCATION],
      [
        'state-legislation',
        2,
        CONSTITUTION,
        'The Governor may veto, approve, or take no action on any such bill or resolution.',
      ],
    ]);
    // The Secretary of State keeps the state's list of voters beside the county registrars
    // (§ 21-2-50(a)(14)); the State Election Board, which the Secretary left in 2024, makes the
    // election rules (§§ 21-2-30, 21-2-31), so that default is not carried.
    expect(powersOf('Secretary of State of Georgia')).toEqual([
      [
        'election-administration',
        2,
        TITLE_21,
        '(14) To maintain the official list of registered voters for this state and the list of inactive voters required by this chapter; and',
      ],
    ]);
    // The Attorney General prosecutes crimes against the state beside the district attorneys
    // (§ 45-15-10(1), (2)); no section read gives the office the labor-law default.
    expect(powersOf('Attorney General of Georgia')).toEqual([
      [
        'charging-decisions',
        2,
        TITLE_45,
        '(1) Prosecute in the criminal courts of this state any official, person, firm, or corporation which violates any criminal statute while dealing with or for the state or any official, employee, department, agency, board, bureau, commission, institution, or appointee thereof;',
      ],
    ]);
    expect(powersOf('Commissioner of Insurance of Georgia')).toEqual([
      [
        'insurance-rate-review',
        2,
        TITLE_33,
        'no such rate, rating plan, rating system, or underwriting rule shall become effective, nor may any premium be collected by any insurer thereunder, unless the filing has been received by the Commissioner in his or her office and such filing has been approved by the Commissioner or a period of 45 days has elapsed from the date such filing was received by the Commissioner during which time such filing has not been disapproved by the Commissioner.',
      ],
    ]);
    expect(powersOf('Commissioner of Labor of Georgia')).toEqual([
      [
        'labor-law-enforcement',
        2,
        TITLE_34,
        '(1) To superintend the enforcement of all labor laws in the State of Georgia, the enforcement of which is not otherwise specifically provided for, and all rules and regulations made pursuant to this title;',
      ],
    ]);
    // Each commission seat: the commission alone sets every rate and charge, a large user's
    // included (§ 46-2-23(a)), and approves each utility's resource plan (§ 46-3A-2(c)).
    for (const n of [1, 2, 3, 4, 5]) {
      expect(powersOf(`Public Service Commissioner, District ${String(n)}`), String(n)).toEqual([
        ['large-load-contracts', 3, TITLE_46, COMMISSION_RATES],
        ['utility-rates', 3, TITLE_46, COMMISSION_RATES],
        [
          'utility-resource-plans',
          3,
          TITLE_46,
          '(c) Within 120 days after the filing of each integrated resource plan, the commission shall approve and adopt an integrated resource plan.',
        ],
      ]);
    }
    // The Lieutenant Governor presides over the Senate (art. V, § I, ¶ III), and the Commissioner
    // of Agriculture serves ex officio in an advisory capacity to the State Soil and Water
    // Conservation Commission (O.C.G.A. § 2-6-23).
    expect(powersOf('Lieutenant Governor of Georgia')).toEqual([
      [
        'state-legislation',
        1,
        CONSTITUTION,
        'The Lieutenant Governor shall be the President of the Senate and shall have such executive duties as prescribed by the Governor and as may be prescribed by law not inconsistent with the powers of the Governor or other provisions of this Constitution.',
      ],
    ]);
    expect(powersOf('Commissioner of Agriculture of Georgia')).toEqual([
      [
        'soil-water-conservation',
        1,
        'https://unicourt.github.io/cic-code-ga/transforms/ga/ocga/r86/gov.ga.ocga.title.02.html',
        'The following persons shall serve ex officio in an advisory capacity to the State Soil and Water Conservation Commission: The associate dean for extension of the College of Agricultural and Environmental Sciences of the University of Georgia; The commissioner of natural resources; The associate dean of research of the College of Agricultural and Environmental Sciences of the University of Georgia; The executive director of the Agricultural Stabilization Conservation Service; The Georgia state director of the Farmer’s Home Administration; The director of the Southern Piedmont Conservation Research Center; The president of the Georgia Association of Conservation District Supervisors; The director of the State Forestry Commission; The Georgia supervisor of national forests of the U.S. Forestry Service; The state conservationist of the U.S. Natural Resources Conservation Service; The dean and director of the College of Agricultural and Environmental Sciences of the University of Georgia; The director of the Career, Technical, and Agricultural Education Division of the Department of Education; The Commissioner of Agriculture;',
      ],
    ]);
    // Chambers (stage 2): both chambers carry the constitution's legislative power, and the Senate
    // additionally confirms the State Board of Education.
    const [senate, house] = merged.template.template.legislature;
    expect(senate?.office_type).toBe('state-senate');
    expect(senate?.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote])).toEqual([
      ['state-legislation', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-health-law', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-education-policy', 1, CONSTITUTION, BOARD_OF_EDUCATION],
    ]);
    expect(house?.office_type).toBe('state-house');
    expect(house?.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote])).toEqual([
      ['state-legislation', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-health-law', 2, CONSTITUTION, LEGISLATIVE_POWER],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. III, § II, ¶ III: age, citizenship and residence; art. II, § II, ¶ III (the template's
    // common row): a registered voter; art. III, § II, ¶ IV(a) and (b): no member on active duty
    // and none holding a paid civil office; art. II, § II, ¶ V: resign to run.
    const items = (type: 'state-senate' | 'state-house') =>
      chamberEligibility(merged.template, type, `state:GA|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    const residency = [
      'residency',
      'a citizen of the United States, a citizen of Georgia for two years and a legal resident of the district for one year at the election',
      CONSTITUTION,
    ];
    const common = [
      'registered_voter',
      'a registered voter; not convicted of a felony involving moral turpitude unless civil rights are restored and ten years have passed since the sentence',
      CONSTITUTION,
    ];
    const tail = [
      [
        'outside_employment_ban',
        'holds no civil appointment or office with pay under the United States, Georgia or any other state',
        CONSTITUTION,
      ],
      ['resign_to_run', RESIGN_TO_RUN, CONSTITUTION],
      [
        'other',
        'not on active duty with any branch of the armed forces of the United States, unless a law provides otherwise',
        CONSTITUTION,
      ],
    ];
    expect(items('state-senate')).toEqual([
      ['min_age', '25', CONSTITUTION],
      residency,
      common,
      ...tail,
    ]);
    expect(items('state-house')).toEqual([
      ['min_age', '21', CONSTITUTION],
      residency,
      common,
      ...tail,
    ]);
  });

  it('terms start as the law says', () => {
    // Art. III, § II, ¶ V(a): a member serves until the next General Assembly convenes; § IV,
    // ¶ I(a): it organizes each odd-numbered year and meets on the second Monday in January.
    const secondMonday = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      if (rule === null) {
        throw new Error(`no term start for ${chamber.office_type}`);
      }
      expect(rule.value, chamber.office_type).toEqual(secondMonday);
      expect(rule.source_url, chamber.office_type).toBe(CONSTITUTION);
      expect(termStartDate(rule.value, 2024), chamber.office_type).toBe('2025-01-13');
      expect(termStartDate(rule.value, 2026), chamber.office_type).toBe('2027-01-11');
    }
    // A commissioner takes office on 1 January after the election (§ 46-2-1(d)(2)).
    const byKey = new Map(merged.template.template.statewide.map((e) => [e.key, e]));
    const seat = byKey.get('public-service-commission-district-5')?.term_start;
    if (seat === null || seat === undefined) {
      throw new Error('no term start for the commission seat');
    }
    expect([seat.source_url, termStartDate(seat.value, 2026)]).toEqual([TITLE_46, '2027-01-01']);
    // State transition schedule: statewide constitutional officers are inaugurated on Tuesday,
    // January 12, 2027 (second Tuesday in January).
    const secondTueJan = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'tue' },
      year_offset: 1,
    };
    const gov = byKey.get('governor');
    expect(gov?.term_start?.value).toEqual(secondTueJan);
    expect(gov?.roster_url).toBe('https://gov.georgia.gov/');
    for (const key of [
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'commissioner-of-agriculture',
      'commissioner-of-insurance',
      'commissioner-of-labor',
    ]) {
      expect(byKey.get(key)?.term_start?.value, key).toEqual(secondTueJan);
    }
  });
});
