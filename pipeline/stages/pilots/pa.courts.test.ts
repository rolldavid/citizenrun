// Pennsylvania's courts family (D-950): its fragment checked alone, merged with the fixture template's
// other sections, validated with the family's rules part and expanded over two saved county units
// (Allegheny, a one-county judicial district, and Snyder, of a two-county district). Every expected
// value is written by hand from data/templates/pa/courts.yaml, the sections it cites (42 Pa.C.S.
// §§ 901 and 911, Pa. Const. art. V), the saved units and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paCourtsPart } from '@citizenrun/rules/states/pa/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'courts');
const ALLEGHENY = 'census:193970';
const SNYDER = 'census:111857';

/** Pennsylvania's 67 counties by GEOID; Philadelphia (42101) is a city in the listing, not a county unit. */
const COUNTY_GEOIDS = [
  '42001', '42003', '42005', '42007', '42009', '42011', '42013', '42015', '42017', '42019',
  '42021', '42023', '42025', '42027', '42029', '42031', '42033', '42035', '42037', '42039',
  '42041', '42043', '42045', '42047', '42049', '42051', '42053', '42055', '42057', '42059',
  '42061', '42063', '42065', '42067', '42069', '42071', '42073', '42075', '42077', '42079',
  '42081', '42083', '42085', '42087', '42089', '42091', '42093', '42095', '42097', '42099',
  '42101', '42103', '42105', '42107', '42109', '42111', '42113', '42115', '42117', '42119',
  '42121', '42123', '42125', '42127', '42129', '42131', '42133',
]; // prettier-ignore

/** 42 Pa.C.S. § 911(a): the judges of each judicial district's court of common pleas, First to Sixtieth. */
const JUDGES_BY_DISTRICT = [
  93, 15, 9, 1, 43, 9, 15, 4, 7, 11, 11, 11, 2, 5, 15, 3, 2, 1, 15, 2,
  6, 2, 13, 5, 2, 3, 7, 2, 5, 3, 11, 21, 2, 1, 4, 7, 2, 26, 5, 3,
  2, 2, 7, 2, 9, 2, 5, 2, 4, 7, 4, 4, 4, 1, 1, 3, 2, 2, 1, 2,
]; // prettier-ignore

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'PA',
  holidays: (year) => ({ state: 'PA', year, holidays: federalHolidays(year) }),
  parts: [paCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the party committee), which the courts part does not export: a stand-in part
 * gives them no contest and no track, so the merged fragment validates with the part.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'PA',
    holidays: (year) => ({ state: 'PA', year, holidays: federalHolidays(year) }),
    parts: [paCourtsPart, stubPart(fragment, PART_RULES)],
  });
  dir = await mkdtemp(join(tmpdir(), 'pa-courts-'));
  const templatePath = join(dir, 'pa.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: '2026-12-07',
    now: new Date('2026-12-07T12:00:00.000Z'),
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The court offices of one jurisdiction: title, type, seats, district, placeholder. */
function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => (FAMILY_OFFICE_TYPES.courts as readonly string[]).includes(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

function statewide(key: string) {
  const entry = fragment.template.statewide.find((e) => e.key === key);
  if (entry === undefined) {
    throw new Error(`no statewide entry ${key}`);
  }
  return entry;
}

describe('Pennsylvania courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'PA' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'PA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // The fragment writes statewide entries, county sets and the county type's extension entry; the
    // fixture's other sections and the counties family's county type were stubbed.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = courtEntries();
    // Three statewide courts, sixty courts of common pleas, the Philadelphia Municipal Court and the
    // magisterial district judges.
    expect(entries).toHaveLength(65);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...paCourtsPart.schedules, ...paCourtsPart.trackSets])].sort(),
    );
    expect([...new Set(entries.map((e) => e.office_type))].sort()).toEqual([
      'justice-of-the-peace',
      'state-appellate-judge',
      'trial-judge',
    ]);
  });

  it('the statewide courts and their seats', () => {
    const view = (key: string) => {
      const e = statewide(key);
      return [
        e.title,
        e.seats.count?.value,
        e.term_years?.value,
        e.schedule,
        e.track_set,
        e.district,
        e.roster_url,
      ];
    };
    expect(view('supreme-court')).toEqual([
      'Justice of the Supreme Court of Pennsylvania',
      7,
      10,
      'pa_court_judicial',
      'pa_court_partisan',
      null,
      'https://www.pacourts.us/courts/supreme-court/supreme-court-justices',
    ]);
    expect(view('superior-court')).toEqual([
      'Judge of the Superior Court of Pennsylvania',
      15,
      10,
      'pa_court_judicial',
      'pa_court_partisan',
      null,
      'https://www.pacourts.us/courts/superior-court/superior-court-judges',
    ]);
    expect(view('commonwealth-court')).toEqual([
      'Judge of the Commonwealth Court of Pennsylvania',
      9,
      10,
      'pa_court_judicial',
      'pa_court_partisan',
      null,
      'https://www.pacourts.us/courts/commonwealth-court-judges',
    ]);
    expect(view('philadelphia-municipal-court')).toEqual([
      'Judge of the Philadelphia Municipal Court',
      27,
      6,
      'pa_court_judicial',
      'pa_court_cross_file',
      { county_union: 'court-district-1' },
      'https://www.pacourts.us/courts/minor-courts/philadelphia-municipal-court-judges',
    ]);
  });

  it('common pleas judges sit on their judicial district', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 60 }, (_, i) => `court-district-${String(i + 1)}`),
    );
    const members = sets.flatMap((s) => s.counties);
    expect(members).toHaveLength(67);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    // The seven two-county districts of 42 Pa.C.S. § 901(a).
    expect(sets.filter((s) => s.counties.length === 2).map((s) => [s.id, s.counties])).toEqual([
      ['court-district-17', ['42109', '42119']],
      ['court-district-26', ['42037', '42093']],
      ['court-district-37', ['42053', '42123']],
      ['court-district-39', ['42055', '42057']],
      ['court-district-41', ['42067', '42099']],
      ['court-district-44', ['42113', '42131']],
      ['court-district-59', ['42023', '42047']],
    ]);
    const pleas = fragment.template.statewide.filter((e) =>
      e.key.startsWith('common-pleas-court-'),
    );
    expect(pleas.map((e) => [e.key, e.seats.count?.value, e.district?.county_union])).toEqual(
      JUDGES_BY_DISTRICT.map((n, i) => [
        `common-pleas-court-${String(i + 1)}`,
        n,
        `court-district-${String(i + 1)}`,
      ]),
    );
    expect(JUDGES_BY_DISTRICT.reduce((a, b) => a + b, 0)).toBe(470);
    // § 911(b) names a one-county district's court after its county, § 911(c) a multicounty one's
    // after the district.
    expect(statewide('common-pleas-court-1').title).toBe(
      'Judge of the Court of Common Pleas of Philadelphia County',
    );
    expect(statewide('common-pleas-court-5').title).toBe(
      'Judge of the Court of Common Pleas of Allegheny County',
    );
    expect(statewide('common-pleas-court-17').title).toBe(
      'Judge of the Court of Common Pleas of the Seventeenth Judicial District',
    );
    expect(pleas.every((e) => e.track_set === 'pa_court_cross_file')).toBe(true);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // The magisterial districts of each county are set by the Supreme Court (art. V, § 7(b);
    // 42 Pa.C.S. § 1503), so the county type carries one placeholder entry for them.
    const types = fragment.template.government_types.filter((t) => t.key === 'county');
    const entries = types.flatMap((t) => t.offices).filter((e) => COURT_TYPES.has(e.office_type));
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      key: 'magisterial-district-judge',
      office_type: 'justice-of-the-peace',
      applies_to: null,
      title: '{jurisdiction} Magisterial District Judge',
      seats: { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      body_size: null,
      stagger: [],
      schedule: 'pa_court_magisterial',
      track_set: 'pa_court_cross_file',
      retention: null,
      placeholder: true,
    });
    expect(entry?.term_years?.value).toBe(6);
    // No other entry of the county type has the office type, so every county gets this one.
    expect(
      fragment.template.government_types
        .flatMap((t) => t.offices)
        .filter((e) => e.office_type === 'justice-of-the-peace'),
    ).toHaveLength(1);
  });

  it('retention belongs to the judges of courts of record', () => {
    const entries = courtEntries();
    const retained = entries.filter((e) => e.retention !== null).map((e) => e.office_type);
    expect(retained).toHaveLength(64);
    expect(new Set(retained)).toEqual(new Set(['state-appellate-judge', 'trial-judge']));
    for (const e of entries.filter((x) => x.retention !== null)) {
      expect([e.retention?.threshold_pct.value, e.retention?.comparison]).toEqual([
        50,
        'more_than',
      ]);
      expect(e.retention?.threshold_pct.citation).toBe('Pa. Const. art. V, § 15(b)');
    }
    expect(entries.every((e) => e.partisan?.value === true)).toBe(true);
  });

  it('elections follow the schedules', () => {
    const superior = {
      state: 'PA',
      templateKey: 'superior-court',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: true,
      schedule: 'pa_court_judicial',
      trackSet: 'pa_court_partisan',
      staggerGroup: null,
      termYears: 10,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(
      rules.contests({ office: superior, year: 2027 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2027-05-18', 'primary', 'democratic'],
      ['2027-05-18', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
      ['2027-11-02', 'retention', null],
    ]);
    expect(rules.contests({ office: superior, year: 2026 })).toEqual([]);
    const district = {
      ...superior,
      templateKey: 'magisterial-district-judge',
      officeTypeId: 'justice-of-the-peace',
      jurisdictionKind: 'county' as const,
      countyGeoid: '42003',
      schedule: 'pa_court_magisterial',
      trackSet: 'pa_court_cross_file',
      termYears: 6,
    };
    expect(rules.contests({ office: district, year: 2027 }).map((c) => c.kind)).toEqual([
      'primary',
      'primary',
      'general',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The state: the three appellate courts (Pa. Const. art. V, § 2(b); 42 Pa.C.S. §§ 541, 561:
    // 7, 15 and 9) on the state's district, and the courts of common pleas of the two captured
    // judicial districts on their county unions (§ 911(a): the Fifth, Allegheny, 43 judges; the
    // Seventeenth, Snyder and Union, 2). The narrowing keeps only the captured counties' sets.
    expect(courtOffices('state:PA')).toEqual([
      [
        'Judge of the Commonwealth Court of Pennsylvania',
        'state-appellate-judge',
        9,
        'tiger:state:42',
        false,
      ],
      [
        'Judge of the Superior Court of Pennsylvania',
        'state-appellate-judge',
        15,
        'tiger:state:42',
        false,
      ],
      [
        'Justice of the Supreme Court of Pennsylvania',
        'state-appellate-judge',
        7,
        'tiger:state:42',
        false,
      ],
      [
        'Judge of the Court of Common Pleas of Allegheny County',
        'trial-judge',
        43,
        'county_union:PA:court-district-5',
        false,
      ],
      [
        'Judge of the Court of Common Pleas of the Seventeenth Judicial District',
        'trial-judge',
        2,
        'county_union:PA:court-district-17',
        false,
      ],
    ]);
  });

  it('every county gets one magisterial district judge office from the placeholder entry', () => {
    // No county has a sourced count of magisterial districts, so each takes the placeholder entry's
    // office: one seat titled for the county, placeholder true, every act-on field null, on the
    // county's own district (08 section 5.6 rule 2, PIPE-expand step 2).
    expect(courtOffices(ALLEGHENY)).toEqual([
      [
        'Allegheny County Magisterial District Judge',
        'justice-of-the-peace',
        1,
        'tiger:county:42003',
        true,
      ],
    ]);
    expect(courtOffices(SNYDER)).toEqual([
      [
        'Snyder County Magisterial District Judge',
        'justice-of-the-peace',
        1,
        'tiger:county:42109',
        true,
      ],
    ]);
    for (const key of [ALLEGHENY, SNYDER]) {
      const [office] = officesOf(run, key).filter(
        (o) => o.office_type_id === 'justice-of-the-peace',
      );
      expect([office?.term_years, office?.seats_up_next, office?.pay_annual_cents], key).toEqual([
        null,
        null,
        null,
      ]);
    }
  });

  it('the saved units take the elections of their schedules', () => {
    // pa_court_magisterial: the municipal primary per party and the municipal election of each odd
    // year in the window (2 November 2025 to 6 December 2029); a placeholder office takes each.
    const [office] = officesOf(run, SNYDER).filter(
      (o) => o.office_type_id === 'justice-of-the-peace',
    );
    expect(dates(office?.slug ?? '')).toEqual([
      '2025-11-04 general',
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ]);
    // The 2027 primary: petitions from the 13th to the 10th Tuesday before 18 May (16 February to
    // 9 March), cross-filed in each party's primary.
    const primary = electionsOf(run, office?.slug ?? '').find(
      (e) => e.election_date === '2027-05-18' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.petition_opens, t.closes_on]),
    ).toEqual([['party_primary', '2027-02-16', '2027-03-09']]);
    // The appellate and common pleas seats have ten-year terms and no cited years: the odd-year
    // schedule would elect a seat more often than its term, so no year is guessed (D-923).
    for (const o of officesOf(run, 'state:PA')) {
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
  });
});
