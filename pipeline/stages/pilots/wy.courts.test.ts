// Wyoming's courts fragment (data/templates/wy/courts.yaml) checked alone and expanded in process
// over the saved units with the family's own rules part (D-950). Every expected value below is
// written by hand from the fragment, the saved units and the cited sections, never computed by the
// code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wyCourtsPart } from '@citizenrun/rules/states/wy/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
      expect(e.term_start, e.key).toBeNull();
      expect(e.pay, e.key).toBeNull();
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
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.fee, t.closesTime]),
    ).toEqual([['incumbent', '2026-05-01', '2026-08-03', null, null]]);
  });
});
