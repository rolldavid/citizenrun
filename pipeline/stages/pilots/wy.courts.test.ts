// Wyoming's courts fragment (data/templates/wy/courts.yaml) checked alone and expanded in process
// over the saved units with the family's own rules part (D-950). Every expected value below is
// written by hand from the fragment, the saved units and the cited sections, never computed by the
// code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wyRules } from '@citizenrun/rules/states/wy';
import { wyCourtsPart } from '@citizenrun/rules/states/wy/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy', 'courts');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);
const STATE_KEY = 'state:WY';
const STATE_DISTRICT = 'tiger:state:56';
const BIG_HORN = 'census:177831';
const NIOBRARA = 'census:136949';
const LARAMIE = 'census:115476';
const TITLE_05 = 'https://wyoleg.gov/statutes/compress/title05.pdf';
const CONSTITUTION = 'https://wyoleg.gov/statutes/compress/title97.pdf';
const BUDGET =
  'https://www.wyocourts.gov/app/uploads/2025/11/Updated-WJB-Biennium-Budget-2027-2028.pdf';
const TITLE_07 = 'https://wyoleg.gov/statutes/compress/title07.pdf';
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wy');
/** The term-start rule every court's section states: the first Monday in January after the election. */
const FIRST_MONDAY_OF_JANUARY = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

/** Wyoming's 23 counties: GEOIDs 56001 to 56045 by odd numbers (stage-out/s01-base/WY/). */
const WY_COUNTIES = Array.from({ length: 23 }, (_, i) => `56${String(2 * i + 1).padStart(3, '0')}`);

/** The 23 county units' names, in GEOID order (stage-out/s01-base/WY/). */
const WY_COUNTY_NAMES = [
  'Albany County',
  'Big Horn County',
  'Campbell County',
  'Carbon County',
  'Converse County',
  'Crook County',
  'Fremont County',
  'Goshen County',
  'Hot Springs County',
  'Johnson County',
  'Laramie County',
  'Lincoln County',
  'Natrona County',
  'Niobrara County',
  'Park County',
  'Platte County',
  'Sheridan County',
  'Sublette County',
  'Sweetwater County',
  'Teton County',
  'Uinta County',
  'Washakie County',
  'Weston County',
];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block, the party committee and the stubbed government types), which the courts part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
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
      wyCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      wyCourtsPart.trackSets,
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
    state: 'WY',
    // The statewide family owns Wyoming's holidays; no date here is moved by a holiday.
    holidays: (year) => ({ state: 'WY', year, holidays: federalHolidays(year) }),
    parts: [wyCourtsPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'wy-courts-'));
  const templatePath = join(dir, 'wy.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

function entry(key: string) {
  const found = courtEntries().find((e) => e.key === key);
  if (found === undefined) {
    throw new Error(`no court entry ${key}`);
  }
  return found;
}

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

describe('Wyoming courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'WY' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'WY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it('every schedule and track set of the fragment is the part’s', () => {
    const courts = courtEntries();
    // The Supreme Court (5-2-102), the chancery court (5-13-101), the district and circuit courts of
    // the nine judicial districts (5-3-101, 5-9-102) and the full-time circuit court magistrates
    // (5-9-206, 5-9-207).
    expect(courts.map((e) => e.key)).toEqual([
      'circuit-court-magistrate',
      'supreme-court-justice',
      'chancery-court-judge',
      ...Array.from({ length: 9 }, (_, i) => `district-court-${String(i + 1)}`),
      ...Array.from({ length: 9 }, (_, i) => `circuit-court-${String(i + 1)}`),
    ]);
    for (const e of courts) {
      expect(e.schedule, e.key).toBe('wy_court_retention');
      expect(e.track_set, e.key).toBe(
        e.key === 'circuit-court-magistrate' ? 'wy_court_magistrate' : 'wy_court_retention',
      );
      expect(wyCourtsPart.schedules).toContain(e.schedule);
      expect(wyCourtsPart.trackSets).toContain(e.track_set);
      // Retention is a question with no party.
      expect(e.partisan?.value, e.key).toBe(false);
      // Which year a seat is up follows its judge's appointment: no stagger.
      expect(e.stagger, e.key).toEqual([]);
      // Every court's term begins on the first Monday in January after the general election
      // (art. 5, sec. 4(g); 5-9-109; 5-13-106; 5-9-207(a)).
      expect(e.term_start?.value, e.key).toEqual(FIRST_MONDAY_OF_JANUARY);
      if (e.key === 'circuit-court-magistrate') {
        expect(e.pay, e.key).toEqual({ local: true });
      } else {
        const [amountCents, label, dollarStr] =
          e.key === 'supreme-court-justice'
            ? [18725000, 'Supreme Court justice', '$187,250']
            : e.key === 'chancery-court-judge'
              ? [17120000, 'Chancery Court judge', '$171,200']
              : e.key.startsWith('district-court-')
                ? [17120000, 'District Court judge', '$171,200']
                : [15370000, 'Circuit Court judge', '$153,700'];
        expect(e.pay, e.key).toEqual({
          kind: 'salary',
          amount_cents: amountCents,
          period: 'year',
          source_url:
            'https://wyoleg.gov/InterimCommittee/2026/02-2026101906-01_SalariesSetinStatuteFollowUpfinal.pdf#page=4',
          quote:
            'Supreme Court Justices District Court Judge Circuit Court Judge Chancery Court Judge District Attorneys Current salary $187,250 $171,200 $153,700 $171,200 $145,000 Count 5 27 24 1 2',
          citation: `Wyoming Legislative Service Office, October 2, 2026, Table 2, p. 4. Current annual salary for a ${label}, ${dollarStr}. Excludes proposed changes and benefits.`,
        });
      }
      expect(e.wikidata_position, e.key).toBeNull();
    }
    // Both ids the part exports are named by the fragment, and no other.
    expect([...new Set(courts.map((e) => e.schedule))]).toEqual(wyCourtsPart.schedules);
    expect([...new Set(courts.map((e) => e.track_set))].sort()).toEqual(
      [...wyCourtsPart.trackSets].sort(),
    );
    // A majority voting yes retains a justice or judge (art. 5, sec. 4(h)); no section gives a
    // magistrate's threshold.
    for (const e of courts) {
      if (e.key === 'circuit-court-magistrate') {
        expect(e.retention).toBeNull();
        continue;
      }
      expect(e.retention?.threshold_pct.value, e.key).toBe(50);
      expect(e.retention?.threshold_pct.citation, e.key).toBe('Wyo. Const. art. 5, § 4(h)');
      expect(e.retention?.comparison, e.key).toBe('more_than');
    }
  });

  it('seats and terms follow their sections', () => {
    const view = (key: string) => {
      const e = entry(key);
      return [
        e.seats.count?.value,
        e.seats.count?.citation,
        e.term_years?.value,
        e.term_years?.citation,
      ];
    };
    expect(view('supreme-court-justice')).toEqual([
      5,
      'W.S. 5-2-102',
      8,
      'Wyo. Const. art. 5, § 4(f)',
    ]);
    expect(view('chancery-court-judge')).toEqual([
      1,
      'Wyoming Judicial Branch, 2027-2028 Biennium Budget Request, p. iii: Chancery Court, 1 judge (W.S. 5-13-103 allows no more than three)',
      6,
      'W.S. 5-13-106',
    ]);
    // 5-3-102(a): two in the second, fourth, fifth and eighth, three in the ninth, four in the
    // first, third, sixth and seventh: 27.
    const district = Array.from({ length: 9 }, (_, i) => entry(`district-court-${String(i + 1)}`));
    expect(district.map((e) => e.seats.count?.value)).toEqual([4, 2, 4, 2, 2, 4, 4, 2, 3]);
    expect(district.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(27);
    for (const e of district) {
      expect([e.term_years?.value, e.term_years?.source_url], e.key).toEqual([6, CONSTITUTION]);
      expect(e.seats.count?.citation, e.key).toBe('W.S. 5-3-102(a)');
    }
    // The budget request lists 3, 2, 4, 1, 2, 3, 3, 2 and 4 judges by circuit: 24, the number it
    // states. Four-year terms (5-9-109).
    const circuit = Array.from({ length: 9 }, (_, i) => entry(`circuit-court-${String(i + 1)}`));
    expect(circuit.map((e) => e.seats.count?.value)).toEqual([3, 2, 4, 1, 2, 3, 3, 2, 4]);
    expect(circuit.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(24);
    for (const e of circuit) {
      expect(e.seats.count?.source_url, e.key).toBe(BUDGET);
      expect([e.term_years?.value, e.term_years?.citation], e.key).toEqual([4, 'W.S. 5-9-109']);
    }
    expect(view('circuit-court-magistrate')).toEqual([1, 'W.S. 5-9-206(a)', 4, 'W.S. 5-9-207(a)']);
  });

  it('district judges sit on their county unions', () => {
    // 5-3-101(a): nine judicial districts, each named by its counties; the circuits share their
    // boundaries (5-9-102(a)).
    const sets = fragment.template.county_sets.filter((s) => s.id.startsWith('court-'));
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 9 }, (_, i) => `court-judicial-district-${String(i + 1)}`),
    );
    expect(sets.flatMap((s) => s.counties).sort()).toEqual(WY_COUNTIES);
    expect(sets.map((s) => [s.id, s.counties, s.citation])).toEqual([
      ['court-judicial-district-1', ['56021'], 'W.S. 5-3-101(a)(i)'],
      ['court-judicial-district-2', ['56001', '56007'], 'W.S. 5-3-101(a)(ii)'],
      ['court-judicial-district-3', ['56023', '56037', '56041'], 'W.S. 5-3-101(a)(iii)'],
      ['court-judicial-district-4', ['56019', '56033'], 'W.S. 5-3-101(a)(iv)'],
      ['court-judicial-district-5', ['56003', '56017', '56029', '56043'], 'W.S. 5-3-101(a)(v)'],
      ['court-judicial-district-6', ['56005', '56011', '56045'], 'W.S. 5-3-101(a)(vi)'],
      ['court-judicial-district-7', ['56025'], 'W.S. 5-3-101(a)(vii)'],
      ['court-judicial-district-8', ['56009', '56015', '56027', '56031'], 'W.S. 5-3-101(a)(viii)'],
      ['court-judicial-district-9', ['56013', '56035', '56039'], 'W.S. 5-3-101(a)(ix)'],
    ]);
    for (const s of sets) {
      expect(s.source_url, s.id).toBe(TITLE_05);
    }
    for (let n = 1; n <= 9; n++) {
      for (const court of ['district', 'circuit']) {
        const e = entry(`${court}-court-${String(n)}`);
        expect(e.district?.county_union, e.key).toBe(`court-judicial-district-${String(n)}`);
        expect(e.roster_url?.startsWith('https://www.wyocourts.gov/court/'), e.key).toBe(true);
      }
    }
    // The appellate and chancery courts are statewide, with the court's own roster.
    expect(entry('supreme-court-justice').district).toBeNull();
    expect(entry('supreme-court-justice').roster_url).toBe(
      'https://www.wyocourts.gov/supreme-court/',
    );
    expect(entry('chancery-court-judge').district).toBeNull();
    expect(entry('chancery-court-judge').roster_url).toBe(
      'https://www.wyocourts.gov/court/chancery-court/',
    );
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds the state and the Laramie, Big Horn and Niobrara county units, so the
    // judicial districts narrow to the first (Laramie), fifth (with Big Horn) and eighth (with
    // Niobrara): the Supreme Court and the chancery court on the state's district, and the three
    // districts' district and circuit courts on their county unions.
    const view = courtOffices(STATE_KEY)
      .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key, o.partisan])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(view).toEqual([
      [
        'Judge of the Chancery Court of the State of Wyoming',
        'trial-judge',
        1,
        6,
        STATE_DISTRICT,
        false,
      ],
      [
        'Judge of the Circuit Court, Eighth Judicial District',
        'trial-judge',
        2,
        4,
        'county_union:WY:court-judicial-district-8',
        false,
      ],
      [
        'Judge of the Circuit Court, Fifth Judicial District',
        'trial-judge',
        2,
        4,
        'county_union:WY:court-judicial-district-5',
        false,
      ],
      [
        'Judge of the Circuit Court, First Judicial District',
        'trial-judge',
        3,
        4,
        'county_union:WY:court-judicial-district-1',
        false,
      ],
      [
        'Judge of the District Court, Eighth Judicial District',
        'trial-judge',
        2,
        6,
        'county_union:WY:court-judicial-district-8',
        false,
      ],
      [
        'Judge of the District Court, Fifth Judicial District',
        'trial-judge',
        2,
        6,
        'county_union:WY:court-judicial-district-5',
        false,
      ],
      [
        'Judge of the District Court, First Judicial District',
        'trial-judge',
        4,
        6,
        'county_union:WY:court-judicial-district-1',
        false,
      ],
      [
        'Justice of the Wyoming Supreme Court',
        'state-appellate-judge',
        5,
        8,
        STATE_DISTRICT,
        false,
      ],
    ]);
  });

  it('a full-time magistrate stands on its own county', () => {
    // The Judicial Branch's own pages list a full-time magistrate standing for retention in Big Horn
    // and Niobrara counties; 5-9-207(b) puts the question to the county's voters.
    const magistrates = (key: string) =>
      courtOffices(key).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.district_key,
      ]);
    expect(magistrates(BIG_HORN)).toEqual([
      [
        'Full-time magistrate of the circuit court, Big Horn County',
        'trial-judge',
        1,
        4,
        'tiger:county:56003',
      ],
    ]);
    expect(magistrates(NIOBRARA)).toEqual([
      [
        'Full-time magistrate of the circuit court, Niobrara County',
        'trial-judge',
        1,
        4,
        'tiger:county:56027',
      ],
    ]);
    expect(magistrates(LARAMIE)).toEqual([]);
    expect(run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id))).toHaveLength(10);
    expect(
      run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id) && o.placeholder),
    ).toEqual([]);
  });

  it('judgeships have no election year the sources give', () => {
    // An eight-, six- or four-year retention cycle on an every-even-year schedule, with no stagger:
    // the seat's year follows its judge's appointment, so no contest is written (D-923).
    for (const office of run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id))) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('the family covers its counties', () => {
    // The family's share of the full-state check: the courts write no government type of their
    // own, only the magistrate's county extension entry, whose pattern names exactly the two
    // counties the Judicial Branch lists with a full-time magistrate standing for retention, of
    // the 23 county units of stage-out/s01-base/WY/ (their names as stage 1 writes them).
    expect(WY_COUNTY_NAMES).toHaveLength(23);
    const pattern = new RegExp(
      entry('circuit-court-magistrate').applies_to?.name_pattern ?? '(?!)',
    );
    expect(WY_COUNTY_NAMES.filter((name) => pattern.test(name))).toEqual([
      'Big Horn County',
      'Niobrara County',
    ]);
  });

  it('the rules give the retention general and the sitting judge’s declaration', () => {
    // A district court office: its retention contest is the general election, and its only paper
    // is the judge's declaration of intent, from six to three months before (art. 5, sec. 4(h)).
    const office = {
      state: 'WY',
      templateKey: 'district-court-5',
      officeTypeId: 'trial-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'wy_court_retention',
      trackSet: 'wy_court_retention',
      staggerGroup: null,
      termYears: 6,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office, year: 2026 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-11-03', 'retention', null],
    ]);
    expect(rules.contests({ office, year: 2027 })).toEqual([]);
    expect(
      rules
        .filingTracks({ office, contest: { date: '2026-11-03', kind: 'retention', party: null } })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.fee?.value, t.closesTime]),
    ).toEqual([['incumbent', '2026-05-01', '2026-08-03', { kind: 'none' }, null]]);
  });
});

// The statute pass on the merged template (data/templates/wy/, every family's fragment), expanded
// with the registered module over the same saved units: the state with the Laramie, Big Horn and
// Niobrara county units, so the first, fifth and eighth judicial districts and the Big Horn and
// Niobrara magistrates. Every expected value is written by hand from the cited sections.
describe('Wyoming statute pass, court', () => {
  const SUPREME_COURT = 'Justice of the Wyoming Supreme Court';
  const CHANCERY_COURT = 'Judge of the Chancery Court of the State of Wyoming';
  const DISTRICT_COURT_1 = 'Judge of the District Court, First Judicial District';
  const CIRCUIT_COURT_1 = 'Judge of the Circuit Court, First Judicial District';
  const MAGISTRATE_BIG_HORN = 'Full-time magistrate of the circuit court, Big Horn County';
  // W.S. 7-10-104(a): a justice is one of the officers who may admit to bail.
  const BAIL_ADMISSION =
    '(a) A person charged with the commission of any bailable offense may be admitted to bail by: (i) A justice of the supreme court; (ii) A district judge or district court commissioner of the district in which the person is charged; or (iii) A circuit judge, or magistrate of the county in which the person is charged.';
  // Wyo. Const. art. 5, sec. 10.
  const DISTRICT_JURISDICTION =
    'The district court shall have original jurisdiction of all causes both at law and in equity and in all criminal cases, of all matters of probate and insolvency and of such special cases and proceedings as are not otherwise provided for.';
  // W.S. 5-9-129.
  const MISDEMEANORS =
    'Circuit courts have original jurisdiction in all misdemeanor criminal cases.';
  // W.S. 5-9-128(a), through paragraph (v).
  const EVICTIONS =
    '(a) Each circuit court has exclusive original civil jurisdiction within the boundaries of the state for: (i) An action where the prayer for recovery is an amount not exceeding fifty thousand dollars ($50,000.00), exclusive of court costs; (ii) Actions to recover specific personal property the value of which does not exceed fifty thousand dollars ($50,000.00), exclusive of court costs and shall be prosecuted in accordance with W.S. 1-15-301 through 1-15-306; (iii) Actions to foreclose or enforce a lien on or security interest in personal property perfected under the Uniform Commercial Code, W.S. 34.1-1-101 through 34.1-10-104, when the amount claimed on the lien or security interest does not exceed fifty thousand dollars ($50,000.00), exclusive of court costs; (iv) Actions for small claims as provided by W.S. 1-21-201 through 1-21-205; (v) Actions for forcible entry or detainer as provided by W.S. 1-21-1001 through 1-21-1016;';
  // W.S. 5-9-132(a).
  const MAGISTRATE_BAIL =
    'Judges and magistrates of the circuit court shall have the power and the duty to decide promptly the bail application of any person arrested for a violation of state law within the county, whether or not the formal document charging the person with a violation of state law has been filed with the court.';
  // Wyo. Const. art. 5, sec. 5.
  const RETIREMENT = {
    kind: 'other',
    value: 'the office becomes vacant at the age of seventy',
    quote:
      'The office of every such justice and judge shall become vacant when the incumbent reaches the age of seventy (70) years, as the legislature may prescribe;',
    source_url: CONSTITUTION,
  };

  type PowerRow = readonly [string, number, string | null, string | null];

  let merged: PilotRun;
  let mergedTemplate: StateTemplate;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'WY',
      officeTypeIds,
      powerIds,
      rules: wyRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    mergedTemplate = result.template;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: wyRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's court entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(mergedTemplate)
      .map((item) => item.entry)
      .filter((e) => e.key === key && COURT_TYPES.has(e.office_type));
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one court entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, found ${String(found.length)}`);
    }
    return office;
  }

  /** The office's power rows as [power, relevance, source_url, quote], by power id. */
  function powerRows(unit: string, title: string): PowerRow[] {
    const office = mergedOffice(unit, title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('the merged folder carries this fragment', () => {
    for (const e of courtEntries()) {
      expect(mergedEntry(e.key), e.key).toEqual(e);
    }
    // The Supreme Court, the nine district courts, the nine circuit courts and the magistrate
    // quote their powers; the chancery court's sections grant none a power id names.
    expect(courtEntries().filter((e) => e.powers.length > 0)).toHaveLength(20);
    expect(entry('chancery-court-judge').powers).toEqual([]);
  });

  it('statute powers carry their quotes', () => {
    expect(powerRows(STATE_KEY, SUPREME_COURT)).toEqual([
      ['bail-and-sentencing', 2, TITLE_07, BAIL_ADMISSION],
    ]);
    // Felonies are the district court's (art. 5, sec. 10); misdemeanours and evictions are the
    // circuit court's (5-9-129; 5-9-128(a)(v), exclusive); a magistrate decides bail (5-9-132(a)).
    for (const district of ['First', 'Fifth', 'Eighth']) {
      expect(
        powerRows(STATE_KEY, `Judge of the District Court, ${district} Judicial District`),
        district,
      ).toEqual([['bail-and-sentencing', 3, CONSTITUTION, DISTRICT_JURISDICTION]]);
      expect(
        powerRows(STATE_KEY, `Judge of the Circuit Court, ${district} Judicial District`),
        district,
      ).toEqual([
        ['bail-and-sentencing', 2, TITLE_05, MISDEMEANORS],
        ['housing-court', 3, TITLE_05, EVICTIONS],
      ]);
    }
    expect(powerRows(BIG_HORN, MAGISTRATE_BIG_HORN)).toEqual([
      ['bail-and-sentencing', 2, TITLE_05, MAGISTRATE_BAIL],
    ]);
    expect(
      powerRows(NIOBRARA, 'Full-time magistrate of the circuit court, Niobrara County'),
    ).toEqual(powerRows(BIG_HORN, MAGISTRATE_BIG_HORN));
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('trial-judge') ?? [])]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    // The chancery court's entry gives no power, so the type's defaults stand, unquoted.
    expect(powerRows(STATE_KEY, CHANCERY_COURT)).toEqual([
      ['bail-and-sentencing', 3, null, null],
      ['housing-court', 2, null, null],
    ]);
    // A district court's list replaces them: no eviction row, since the circuit court's
    // jurisdiction of forcible entry and detainer is exclusive (5-9-128(a)(v)).
    expect(powerRows(STATE_KEY, DISTRICT_COURT_1).map((r) => r[0])).toEqual([
      'bail-and-sentencing',
    ]);
  });

  it('trial courts sit on their county unions', () => {
    // Laramie County is the first judicial district (5-3-101(a)(i)); its district court has four
    // judges (5-3-102(a)) and its circuit court three (the budget request's listing).
    const view = (title: string) => {
      const office = mergedOffice(STATE_KEY, title);
      return [office.office_type_id, office.seats, office.term_years, office.district_key];
    };
    expect(view(DISTRICT_COURT_1)).toEqual([
      'trial-judge',
      4,
      6,
      'county_union:WY:court-judicial-district-1',
    ]);
    expect(view(CIRCUIT_COURT_1)).toEqual([
      'trial-judge',
      3,
      4,
      'county_union:WY:court-judicial-district-1',
    ]);
    // Big Horn, Hot Springs, Park and Washakie are the fifth (5-3-101(a)(v)).
    expect(view('Judge of the District Court, Fifth Judicial District')).toEqual([
      'trial-judge',
      2,
      6,
      'county_union:WY:court-judicial-district-5',
    ]);
    expect(view('Judge of the Circuit Court, Fifth Judicial District')).toEqual([
      'trial-judge',
      2,
      4,
      'county_union:WY:court-judicial-district-5',
    ]);
    expect(mergedEntry('circuit-court-5').district?.county_union).toBe('court-judicial-district-5');
    expect(
      mergedTemplate.county_sets.find((s) => s.id === 'court-judicial-district-5')?.counties,
    ).toEqual(['56003', '56017', '56029', '56043']);
  });

  it('courts of one county are county offices', () => {
    // A full-time magistrate stands for retention in the county where appointed (5-9-207(b)).
    const office = mergedOffice(BIG_HORN, MAGISTRATE_BIG_HORN);
    expect([office.office_type_id, office.seats, office.term_years, office.district_key]).toEqual([
      'trial-judge',
      1,
      4,
      'tiger:county:56003',
    ]);
    expect(
      officesOf(merged, LARAMIE).filter((o) => o.title.startsWith('Full-time magistrate')),
    ).toEqual([]);
  });

  it('terms start as the law says', () => {
    const cited = (key: string) => {
      const start = mergedEntry(key).term_start;
      return [start?.value, start?.citation, start?.source_url];
    };
    expect(cited('supreme-court-justice')).toEqual([
      FIRST_MONDAY_OF_JANUARY,
      'Wyo. Const. art. 5, § 4(g)',
      CONSTITUTION,
    ]);
    expect(cited('district-court-9')).toEqual([
      FIRST_MONDAY_OF_JANUARY,
      'Wyo. Const. art. 5, § 4(g)',
      CONSTITUTION,
    ]);
    expect(cited('circuit-court-4')).toEqual([FIRST_MONDAY_OF_JANUARY, 'W.S. 5-9-109', TITLE_05]);
    expect(cited('chancery-court-judge')).toEqual([
      FIRST_MONDAY_OF_JANUARY,
      'W.S. 5-13-106',
      TITLE_05,
    ]);
    expect(cited('circuit-court-magistrate')).toEqual([
      FIRST_MONDAY_OF_JANUARY,
      'W.S. 5-9-207(a)',
      TITLE_05,
    ]);
    const start = mergedEntry('supreme-court-justice').term_start;
    if (start === null) {
      throw new Error('no term start');
    }
    // Retained on 3 November 2026, a justice begins the new term on Monday 4 January 2027; after
    // the 2028 general election, on Monday 1 January 2029.
    expect(termStartDate(start.value, 2026)).toBe('2027-01-04');
    expect(termStartDate(start.value, 2028)).toBe('2029-01-01');
  });

  it('judges retire at seventy', () => {
    // Art. 5, sec. 5 reaches the justices and the district judges; no section read gives the
    // circuit or chancery courts the same row.
    const retirement = (unit: string, title: string) =>
      (mergedOffice(unit, title).eligibility ?? [])
        .filter((item) => item.quote?.includes('age of seventy') === true)
        .map((item) => ({
          kind: item.kind,
          value: item.value,
          quote: item.quote,
          source_url: item.source_url,
        }));
    expect(retirement(STATE_KEY, SUPREME_COURT)).toEqual([RETIREMENT]);
    expect(retirement(STATE_KEY, DISTRICT_COURT_1)).toEqual([RETIREMENT]);
    expect(retirement(STATE_KEY, CIRCUIT_COURT_1)).toEqual([]);
    expect(retirement(STATE_KEY, CHANCERY_COURT)).toEqual([]);
  });
});
