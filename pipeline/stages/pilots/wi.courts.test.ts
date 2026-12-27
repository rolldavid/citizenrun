// Wisconsin's courts fragment (data/templates/wi/courts.yaml) checked alone and expanded in process
// over the captured rows of Clark County (55019), Milwaukee County (55079), Pepin County (55091) and
// St. Croix County (55109) with the state's own row, with the family's rules part (D-950, D-951).
// Every expected value below is written by hand from the fragment, the Wisconsin Constitution's
// article VII, Wis. Stat. 752.03, 752.04, 752.11, 753.01 and 753.06, and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { WI_COURT_SPRING, wiCourtsPart } from '@citizenrun/rules/states/wi/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'courts');

const STATE_KEY = 'state:WI';
const MILWAUKEE_COUNTY = 'census:136508';
const CLARK_COUNTY = 'census:177054';
const ST_CROIX_COUNTY = 'census:191830';
const PEPIN_COUNTY = 'census:211251';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'WI',
  holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
  parts: [wiCourtsPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

let dir: string;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'wi-courts-'));
  const templatePath = join(dir, 'wi.yaml');
  await writeFile(templatePath, fragment.text);
  rules = withStubIds(PART_RULES, fragment.template);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

function rows(jurisdictionKey: string) {
  return courtOffices(jurisdictionKey)
    .map(
      (o) =>
        [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key] as const,
    )
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Wisconsin courts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'courts', reference, { state: 'WI' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'WI',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every entry of the fragment is a court on the part's schedule and track set.
    const localCourts = fragment.template.government_types
      .flatMap((t) => t.offices)
      .filter((e) => COURT_TYPES.has(e.office_type));
    // Municipal judge entries for cities/villages, Milwaukee's three branches, and towns.
    expect(localCourts.map((e) => e.key)).toEqual([
      'municipal-judge-city',
      'municipal-judge-milwaukee-branch-1',
      'municipal-judge-milwaukee-branch-2',
      'municipal-judge-milwaukee-branch-3',
      'municipal-judge-town',
    ]);
    const courts = fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type));
    // One supreme court, four appeals districts, 69 circuits, and 70 joint municipal courts.
    expect(courts).toHaveLength(144);
    for (const entry of [...courts, ...localCourts]) {
      expect(entry.schedule, entry.key).toBe(WI_COURT_SPRING);
      expect(wiCourtsPart.trackSets, entry.key).toContain(entry.track_set);
      expect(entry.retention, entry.key).toBeNull();
    }
    // Municipal judges serve 4-year nonpartisan terms commencing May 1 (Wis. Stat. 755.02).
    const jointMuni = courts.filter((e) => e.key.startsWith('municipal-judge-joint-'));
    expect(jointMuni).toHaveLength(70);
    for (const entry of [...jointMuni, ...localCourts]) {
      expect(entry.term_years?.value, entry.key).toBe(4);
      expect(entry.partisan?.value, entry.key).toBe(false);
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 5,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect(
        entry.term_start === null ? null : termStartDate(entry.term_start.value, 2027),
        entry.key,
      ).toBe('2027-05-01');
    }
    // And each id of the part is named by an entry of the fragment.
    for (const id of wiCourtsPart.schedules) {
      expect(
        courts.some((e) => e.schedule === id),
        id,
      ).toBe(true);
    }
    for (const id of wiCourtsPart.trackSets) {
      expect(
        courts.some((e) => e.track_set === id),
        id,
      ).toBe(true);
    }
  });

  it('the appeals districts divide every county once and hold the judges the statute gives', () => {
    // 752.11(1): District I is Milwaukee; II has 12 counties, III 35 and IV 24. 752.03: 4, 4, 3
    // and 5 judges.
    const sets = fragment.template.county_sets.filter((s) => s.id.startsWith('court-appeals-'));
    expect(sets.map((s) => [s.id, s.counties.length])).toEqual([
      ['court-appeals-district-1', 1],
      ['court-appeals-district-2', 12],
      ['court-appeals-district-3', 35],
      ['court-appeals-district-4', 24],
    ]);
    const all = sets.flatMap((s) => s.counties);
    expect(all).toHaveLength(72);
    expect(new Set(all).size).toBe(72);
    expect(all.every((g) => /^55\d{3}$/.test(g))).toBe(true);
    const districtOf = (geoid: string) => sets.find((s) => s.counties.includes(geoid))?.id;
    expect(districtOf('55079')).toBe('court-appeals-district-1'); // Milwaukee
    expect(districtOf('55133')).toBe('court-appeals-district-2'); // Waukesha
    expect(districtOf('55109')).toBe('court-appeals-district-3'); // St. Croix
    expect(districtOf('55091')).toBe('court-appeals-district-3'); // Pepin
    expect(districtOf('55019')).toBe('court-appeals-district-4'); // Clark
    const judges = fragment.template.statewide
      .filter((e) => e.key.startsWith('court-of-appeals-judge-'))
      .map((e) => [e.key, e.seats.count?.value, e.district?.county_union]);
    expect(judges).toEqual([
      ['court-of-appeals-judge-district-1', 4, 'court-appeals-district-1'],
      ['court-of-appeals-judge-district-2', 4, 'court-appeals-district-2'],
      ['court-of-appeals-judge-district-3', 3, 'court-appeals-district-3'],
      ['court-of-appeals-judge-district-4', 5, 'court-appeals-district-4'],
    ]);
    expect(judges.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(16);
  });

  it('the circuits divide every county once and hold the branches 753.06 gives', () => {
    const sets = fragment.template.county_sets.filter((s) => s.id.startsWith('court-circuit-'));
    expect(sets).toHaveLength(69);
    const all = sets.flatMap((s) => s.counties);
    expect(all).toHaveLength(72);
    expect(new Set(all).size).toBe(72);
    // The three two-county circuits.
    expect(sets.filter((s) => s.counties.length === 2).map((s) => [s.id, s.counties])).toEqual([
      ['court-circuit-buffalo-pepin', ['55011', '55091']],
      ['court-circuit-florence-forest', ['55037', '55041']],
      ['court-circuit-menominee-shawano', ['55078', '55115']],
    ]);
    const circuits = fragment.template.statewide.filter((e) => e.key.startsWith('circuit-judge-'));
    expect(circuits).toHaveLength(69);
    const branches = (key: string) => circuits.find((e) => e.key === key)?.seats.count?.value;
    expect(branches('circuit-judge-milwaukee')).toBe(47);
    expect(branches('circuit-judge-dane')).toBe(17);
    expect(branches('circuit-judge-clark')).toBe(2);
    expect(branches('circuit-judge-st-croix')).toBe(4);
    expect(branches('circuit-judge-buffalo-pepin')).toBe(1);
    expect(circuits.reduce((sum, e) => sum + Number(e.seats.count?.value), 0)).toBe(261);
    for (const entry of circuits) {
      expect(entry.district?.county_union, entry.key).toBe(
        entry.key.replace('circuit-judge-', 'court-circuit-'),
      );
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds Clark, Milwaukee, Pepin and St. Croix, so the unions of appeals districts I,
    // III and IV and of their four circuits are kept, each narrowed to its captured counties, and
    // the others are removed with their entries.
    expect(rows(STATE_KEY)).toEqual([
      [
        'Circuit Court Judge, Buffalo and Pepin Counties',
        'trial-judge',
        1,
        6,
        false,
        'county_union:WI:court-circuit-buffalo-pepin',
      ],
      [
        'Circuit Court Judge, Clark County',
        'trial-judge',
        2,
        6,
        false,
        'county_union:WI:court-circuit-clark',
      ],
      [
        'Circuit Court Judge, Milwaukee County',
        'trial-judge',
        47,
        6,
        false,
        'county_union:WI:court-circuit-milwaukee',
      ],
      [
        'Circuit Court Judge, St. Croix County',
        'trial-judge',
        4,
        6,
        false,
        'county_union:WI:court-circuit-st-croix',
      ],
      [
        'Judge of the Wisconsin Court of Appeals, District I',
        'state-appellate-judge',
        4,
        6,
        false,
        'county_union:WI:court-appeals-district-1',
      ],
      [
        'Judge of the Wisconsin Court of Appeals, District III',
        'state-appellate-judge',
        3,
        6,
        false,
        'county_union:WI:court-appeals-district-3',
      ],
      [
        'Judge of the Wisconsin Court of Appeals, District IV',
        'state-appellate-judge',
        5,
        6,
        false,
        'county_union:WI:court-appeals-district-4',
      ],
      [
        'Justice of the Wisconsin Supreme Court',
        'state-appellate-judge',
        7,
        10,
        false,
        'tiger:state:55',
      ],
      [
        'Municipal Judge, North Shore Municipal Court',
        'trial-judge',
        1,
        4,
        false,
        'county_union:WI:court-circuit-milwaukee',
      ],
    ]);
    // The family writes no county entry: the counties carry no court office.
    for (const county of [CLARK_COUNTY, MILWAUKEE_COUNTY, PEPIN_COUNTY, ST_CROIX_COUNTY]) {
      expect(rows(county), county).toEqual([]);
    }
  });

  it('judges sit on their county unions', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:WI:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:WI:court-appeals-district-1',
      'county_union:WI:court-appeals-district-3',
      'county_union:WI:court-appeals-district-4',
      'county_union:WI:court-circuit-buffalo-pepin',
      'county_union:WI:court-circuit-clark',
      'county_union:WI:court-circuit-milwaukee',
      'county_union:WI:court-circuit-st-croix',
    ]);
    const geometryKeys = new Set(run.expand.geometry.map((g) => g.source_key));
    for (const key of unions) {
      expect(geometryKeys.has(key), key).toBe(true);
    }
  });

  it('appellate judgeships stay undated while staggered circuits carry their spring election cycles', () => {
    const offices = courtOffices(STATE_KEY);
    expect(offices).toHaveLength(9);
    const byTitle = new Map(offices.map((o) => [o.title, o]));
    for (const title of [
      'Justice of the Wisconsin Supreme Court',
      'Judge of the Wisconsin Court of Appeals, District I',
      'Judge of the Wisconsin Court of Appeals, District III',
      'Judge of the Wisconsin Court of Appeals, District IV',
    ]) {
      const office = byTitle.get(title);
      expect(office, title).toBeDefined();
      expect(electionsOf(run, office?.slug ?? ''), title).toEqual([]);
    }
    const dates = (title: string) =>
      electionsOf(run, byTitle.get(title)?.slug ?? '').map((e) => e.election_date);
    expect(dates('Circuit Court Judge, Milwaukee County')).toEqual([
      '2026-04-07',
      '2027-04-06',
      '2028-04-04',
      '2029-04-03',
    ]);
    expect(byTitle.get('Circuit Court Judge, Milwaukee County')?.seats_up_next).toBe(11);
    const milwaukee2027 = electionsOf(
      run,
      byTitle.get('Circuit Court Judge, Milwaukee County')?.slug ?? '',
    ).find((e) => e.election_date === '2027-04-06');
    expect(
      tracksOf(run, milwaukee2027?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-12-01', '2027-01-05', '17:00']]);
    expect(dates('Circuit Court Judge, Clark County')).toEqual(['2029-04-03']);
    expect(dates('Circuit Court Judge, St. Croix County')).toEqual(['2026-04-07', '2028-04-04']);
    expect(dates('Circuit Court Judge, Buffalo and Pepin Counties')).toEqual(['2030-04-02']);
  });

  it('stagger groups schedule 59 circuit court branches for 6 April 2027 across 68 verified circuits', () => {
    const circuits = fragment.template.statewide.filter((e) => e.key.startsWith('circuit-judge-'));
    const staggered = circuits.filter((e) => e.stagger.length > 0);
    expect(staggered).toHaveLength(68);
    expect(circuits.find((e) => e.key === 'circuit-judge-wood')?.stagger).toEqual([]);
    const branches2027 = staggered.reduce(
      (sum, e) => sum + e.stagger.filter((g) => g.first === 2027).reduce((s, g) => s + g.seats, 0),
      0,
    );
    expect(branches2027).toBe(59);
  });

  it('every court office is nonpartisan', () => {
    for (const office of courtOffices(STATE_KEY)) {
      expect(office.partisan, office.title).toBe(false);
    }
  });
});

// The statute pass on the merged template (data/templates/wi, every family's fragment) with the
// state's composed rules, over the wave's capture (D-942, D-950). Each expected value is written by
// hand from the fragment and Wis. Stat. 70.47 (13), 799.44 (1), 973.01 (1), 752.04, 753.01 and
// 753.06 and the Wisconsin Constitution's article VII, sec. 4 (1).
describe('Wisconsin statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'wi');
  const STAT = 'https://docs.legis.wisconsin.gov/document/statutes/';
  const CIRCUITS = [
    'circuit-judge-buffalo-pepin',
    'circuit-judge-clark',
    'circuit-judge-milwaukee',
    'circuit-judge-st-croix',
  ] as const;
  const APPELLATE = [
    'supreme-court-justice',
    'court-of-appeals-judge-district-1',
    'court-of-appeals-judge-district-3',
    'court-of-appeals-judge-district-4',
  ] as const;
  let statute: PilotRun;

  beforeAll(async () => {
    statute = await runPilotExpansion({
      templatePath: FOLDER,
      rules: wiRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = statute.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function officeOf(key: string) {
    const title = entry(key).title;
    const found = officesOf(statute, STATE_KEY).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office for ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(key: string) {
    return statute.expand.officePowers.filter((p) => p.office_key === officeOf(key).slug);
  }

  it('statute powers carry their quotes', () => {
    for (const key of CIRCUITS) {
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance, p.source_url]),
        key,
      ).toEqual([
        ['assessment-appeals', 2, `${STAT}70.47(13)`],
        ['bail-and-sentencing', 3, `${STAT}973.01`],
        ['housing-court', 3, `${STAT}799.44`],
      ]);
      // Each row's quote is the entry's own, word for word (rows come sorted by power id).
      const own = entry(key)
        .powers.map((p) => [p.power, p.quote, p.source_url])
        .sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
      expect(
        powersOf(key).map((p) => [p.power_id, p.quote, p.source_url]),
        key,
      ).toEqual(own);
    }
    expect(
      powersOf('circuit-judge-milwaukee').find((p) => p.power_id === 'housing-court')?.quote,
    ).toBe(
      'In an eviction action, if the court finds that the plaintiff is entitled to possession, the court shall immediately enter an order for judgment for the restitution of the premises to the plaintiff.',
    );
    expect(
      powersOf('circuit-judge-clark').find((p) => p.power_id === 'bail-and-sentencing')?.quote,
    ).toBe(
      'Except as provided in sub. (3), whenever a court sentences a person to imprisonment in the Wisconsin state prisons for a felony committed on or after December 31, 1999, or a misdemeanor committed on or after February 1, 2003, the court shall impose a bifurcated sentence under this section.',
    );
    // Every circuit of the state carries the same three powers (the fragment whole: the run keeps
    // only the circuits of the captured counties).
    const circuits = fragment.template.statewide.filter((e) => e.key.startsWith('circuit-judge-'));
    expect(circuits).toHaveLength(69);
    for (const e of circuits) {
      expect(
        e.powers.map((p) => [p.power, p.relevance, p.citation]),
        e.key,
      ).toEqual([
        ['bail-and-sentencing', 3, 'Wis. Stat. 973.01(1)'],
        ['housing-court', 3, 'Wis. Stat. 799.44(1)'],
        ['assessment-appeals', 2, 'Wis. Stat. 70.47(13)'],
      ]);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // `state-appellate-judge` has no national default; the Supreme Court (Wis. Const. art. VII,
    // § 3(2)) and Court of Appeals (Wis. Stat. § 752.01(1)) carry their grounded appellate
    // jurisdiction powers at relevance 2.
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    expect(entry('supreme-court-justice').powers).toEqual([
      {
        power: 'bail-and-sentencing',
        relevance: 2,
        source_url: 'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/top.pdf',
        quote:
          'The supreme court has appellate jurisdiction over all courts and may hear original actions and proceedings. The supreme court may issue all writs necessary in aid of its jurisdiction.',
        citation: 'Wis. Const. art. VII, § 3(2)',
      },
    ]);
    expect(
      powersOf('supreme-court-justice').map((p) => [
        p.power_id,
        p.relevance,
        p.quote,
        p.source_url,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        2,
        'The supreme court has appellate jurisdiction over all courts and may hear original actions and proceedings. The supreme court may issue all writs necessary in aid of its jurisdiction.',
        'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/top.pdf',
      ],
    ]);
    for (const key of APPELLATE.filter((k) => k !== 'supreme-court-justice')) {
      expect(entry(key).powers, key).toEqual([
        {
          power: 'bail-and-sentencing',
          relevance: 2,
          source_url: 'https://docs.legis.wisconsin.gov/statutes/statutes/752/01',
          quote: 'The court of appeals has appellate jurisdiction as provided by law.',
          citation: 'Wis. Stat. § 752.01(1)',
        },
      ]);
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance, p.quote, p.source_url]),
        key,
      ).toEqual([
        [
          'bail-and-sentencing',
          2,
          'The court of appeals has appellate jurisdiction as provided by law.',
          'https://docs.legis.wisconsin.gov/statutes/statutes/752/01',
        ],
      ]);
    }
    // A circuit's list replaces the trial-judge defaults: housing-court at the statute's 3, not
    // the default's 2, and every row quoted.
    expect([...(defaults.get('trial-judge') ?? new Map<string, number>())]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    for (const row of powersOf('circuit-judge-st-croix')) {
      expect(row.quote, row.power_id).not.toBeNull();
    }
  });

  it('trial courts sit on their county unions', () => {
    // Pepin (55091) is in the two-county circuit of Buffalo and Pepin; Clark (55019) and St. Croix
    // (55109) are circuits of their own (753.06).
    const cases = [
      ['55091', 'Circuit Court Judge, Buffalo and Pepin Counties', 1, ['55011', '55091']],
      ['55019', 'Circuit Court Judge, Clark County', 2, ['55019']],
      ['55109', 'Circuit Court Judge, St. Croix County', 4, ['55109']],
    ] as const;
    for (const [geoid, title, seats, counties] of cases) {
      // The county list as the fragment writes it (the run narrows each union to the captured
      // counties).
      const set = fragment.template.county_sets.find(
        (s) => s.id.startsWith('court-circuit-') && s.counties.includes(geoid),
      );
      expect(set?.counties, geoid).toEqual(counties);
      const union = `county_union:WI:${set?.id ?? ''}`;
      const offices = officesOf(statute, STATE_KEY).filter(
        (o) => o.district_key === union && o.office_type_id === 'trial-judge',
      );
      expect(
        offices.map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key]),
        geoid,
      ).toEqual([[title, 'trial-judge', seats, 6, union]]);
    }
  });

  it('a court of one county sits on a union of that county alone', () => {
    // Milwaukee County is a circuit of its own (753.06 (1)); like every circuit it is a statewide
    // entry on its county union, so the county's own unit carries no court office.
    const set = statute.template.template.county_sets.find(
      (s) => s.id === 'court-circuit-milwaukee',
    );
    expect(set?.counties).toEqual(['55079']);
    const office = officeOf('circuit-judge-milwaukee');
    expect([office.office_type_id, office.seats, office.district_key]).toEqual([
      'trial-judge',
      47,
      'county_union:WI:court-circuit-milwaukee',
    ]);
    expect(
      officesOf(statute, MILWAUKEE_COUNTY).filter((o) => COURT_TYPES.has(o.office_type_id)),
    ).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Art. VII, sec. 4 (1), 752.04 and 753.01: August 1 next after the spring election.
    const cases = [
      ['supreme-court-justice', 'Wis. Const. art. VII, sec. 4(1)'],
      ['court-of-appeals-judge-district-3', 'Wis. Stat. 752.04'],
      ['circuit-judge-clark', 'Wis. Stat. 753.01'],
    ] as const;
    for (const [key, citation] of cases) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({ month: 8, day: 1, nth_weekday: null, year_offset: 0 });
      expect(rule?.citation, key).toBe(citation);
      expect(rule === null ? null : termStartDate(rule.value, 2027), key).toBe('2027-08-01');
    }
    // Every court entry of the state has its start.
    for (const e of statute.template.template.statewide.filter((x) =>
      COURT_TYPES.has(x.office_type),
    )) {
      expect(e.term_start, e.key).not.toBeNull();
    }
  });

  it('no court has a retention election', () => {
    for (const e of statute.template.template.statewide.filter((x) =>
      COURT_TYPES.has(x.office_type),
    )) {
      expect(e.retention, e.key).toBeNull();
    }
    expect(statute.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
  });
});
