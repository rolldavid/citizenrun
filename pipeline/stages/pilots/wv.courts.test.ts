// West Virginia's courts fragment (data/templates/wv/courts.yaml) checked alone and expanded in
// process over the captured rows of Kanawha (54039), Pleasants (54073) and Wirt (54105) counties
// with the state's own row, with the family's rules part (D-950, D-951). Every expected value below
// is written by hand from the fragment, W. Va. Code §§ 3-1-16, 3-1-17, 3-5-1, 50-1-2, 51-1-1,
// 51-2-1, 51-2A-3 and 51-11-6, and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  WV_COURT_APPEALS,
  WV_COURT_CIRCUIT,
  WV_COURT_FAMILY,
  WV_COURT_MAGISTRATE,
  WV_COURT_MUNICIPAL_LOCAL,
  WV_COURT_MUNICIPAL_LOCAL_FILING,
  WV_COURT_NONPARTISAN,
  WV_COURT_SUPREME,
  wvCourtsPart,
} from '@citizenrun/rules/states/wv/courts';
import { wvRules } from '@citizenrun/rules/states/wv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'courts');

const STATE_KEY = 'state:WV';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);
/** The 55 county GEOIDs of the Census county code list (54001 to 54109, odd). */
const ALL_COUNTIES = Array.from(
  { length: 55 },
  (_, i) => `54${String(2 * i + 1).padStart(3, '0')}`,
);

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'WV',
  holidays: (year) => ({ state: 'WV', year, holidays: federalHolidays(year) }),
  parts: [wvCourtsPart],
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
let countyKeys: ReadonlyMap<string, string>;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  rules = withStubIds(PART_RULES, fragment.template);
});

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

function rows(jurisdictionKey: string) {
  return courtOffices(jurisdictionKey)
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0));
}

function countyKey(name: string): string {
  const key = countyKeys.get(name);
  if (key === undefined) {
    throw new Error(`the capture holds no ${name}`);
  }
  return key;
}

function setsOf(prefix: string) {
  return fragment.template.county_sets.filter((s) => s.id.startsWith(prefix));
}

describe('West Virginia courts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'courts', reference, { state: 'WV' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'WV',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it('ids carry the family prefix and each is named by the fragment', () => {
    const entries = [
      ...fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type)),
      ...fragment.template.government_types.flatMap((t) =>
        t.offices.filter((e) => COURT_TYPES.has(e.office_type)),
      ),
    ];
    // Charleston's municipal judge (charter § 35) beside the state's courts.
    expect(entries).toHaveLength(2 + 30 + 27 + 55 + 1);
    for (const entry of entries) {
      expect(wvCourtsPart.schedules, entry.key).toContain(entry.schedule);
      expect(entry.track_set, entry.key).toBe(
        entry.schedule === WV_COURT_MUNICIPAL_LOCAL
          ? WV_COURT_MUNICIPAL_LOCAL_FILING
          : WV_COURT_NONPARTISAN,
      );
    }
    for (const id of [...wvCourtsPart.schedules, ...wvCourtsPart.trackSets]) {
      expect(id.startsWith('wv_court_'), id).toBe(true);
      expect(
        entries.some((e) => e.schedule === id || e.track_set === id),
        id,
      ).toBe(true);
    }
    expect(new Set(entries.map((e) => e.schedule))).toEqual(
      new Set([
        WV_COURT_SUPREME,
        WV_COURT_APPEALS,
        WV_COURT_CIRCUIT,
        WV_COURT_FAMILY,
        WV_COURT_MAGISTRATE,
        WV_COURT_MUNICIPAL_LOCAL,
      ]),
    );
  });

  it('the appellate courts hold their justices and judges in turn', () => {
    // § 51-1-1: five justices; § 3-1-16(b): one in 2016, two in 2020 and two in 2024, each every
    // twelfth year after. § 51-11-3(d): three appeals judges; § 3-1-16(c): one in each of 2024,
    // 2026 and 2028, each every tenth year after.
    const appellate = fragment.template.statewide
      .filter((e) => e.office_type === 'state-appellate-judge')
      .map((e) => [
        e.key,
        e.seats.count?.value,
        e.term_years?.value,
        e.stagger.map((g) => [g.seats, g.first, g.every]),
        e.wikidata_position,
        e.district,
      ]);
    expect(appellate).toEqual([
      [
        'supreme-court-justice',
        5,
        12,
        [
          [1, 2016, 12],
          [2, 2020, 12],
          [2, 2024, 12],
        ],
        'Q131405552',
        null,
      ],
      [
        'intermediate-court-of-appeals-judge',
        3,
        10,
        [
          [1, 2024, 10],
          [1, 2026, 10],
          [1, 2028, 10],
        ],
        'Q111181684',
        null,
      ],
    ]);
  });

  it('the circuits and family court circuits divide every county once and hold their judges', () => {
    // § 51-2-1(b): 30 circuits from 1 January 2025 with 80 judges; § 51-2A-3(b): 27 family court
    // circuits with 48 judges.
    for (const [prefix, count, judges] of [
      ['court-circuit-', 30, 80],
      ['court-family-', 27, 48],
    ] as const) {
      const sets = setsOf(prefix);
      expect(sets, prefix).toHaveLength(count);
      const all = sets.flatMap((s) => s.counties);
      expect([...all].sort(), prefix).toEqual(ALL_COUNTIES);
      const keyPrefix = prefix === 'court-circuit-' ? 'circuit-judge-' : 'family-court-judge-';
      const entries = fragment.template.statewide.filter((e) => e.key.startsWith(keyPrefix));
      expect(entries.map((e) => e.district?.county_union)).toEqual(sets.map((s) => s.id));
      expect(
        entries.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0),
        prefix,
      ).toBe(judges);
    }
    const circuitOf = (geoid: string) =>
      setsOf('court-circuit-').find((s) => s.counties.includes(geoid))?.id;
    expect(circuitOf('54039')).toBe('court-circuit-8'); // Kanawha
    expect(circuitOf('54105')).toBe('court-circuit-3'); // Wirt, with Doddridge, Pleasants and Ritchie
    expect(circuitOf('54071')).toBe('court-circuit-26'); // Pendleton ("Pendelton" in the statute)
    expect(circuitOf('54003')).toBe('court-circuit-27'); // Berkeley ("Berkley" in the statute)
    expect(setsOf('court-circuit-3')[0]?.counties).toEqual(['54017', '54073', '54085', '54105']);
  });

  it('every county has its magistrates', () => {
    // § 50-1-2(c): the magistrates of each of the 55 counties from 1 January 2025.
    const county = fragment.template.government_types.find((t) => t.key === 'county');
    const magistrates = county?.offices ?? [];
    expect(magistrates).toHaveLength(55);
    const names = magistrates.map((e) => e.applies_to?.name_pattern);
    expect(new Set(names).size).toBe(55);
    expect(magistrates.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(169);
    const kanawha = magistrates.find((e) => e.key === 'magistrate-kanawha');
    expect([kanawha?.applies_to?.name_pattern, kanawha?.seats.count?.value]).toEqual([
      '^Kanawha County$',
      13,
    ]);
    for (const entry of magistrates) {
      expect(entry.office_type).toBe('trial-judge');
      expect(entry.schedule).toBe(WV_COURT_MAGISTRATE);
      expect(entry.partisan?.value).toBe(false);
    }
  });
});

describe('West Virginia courts fragment expanded over the saved units', () => {
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wv-courts-'));
    const templatePath = join(dir, 'wv.yaml');
    await writeFile(templatePath, fragment.text);
    const units = await loadPilotUnits(FIXTURE);
    countyKeys = new Map(
      units.jurisdictions.filter((j) => j.kind === 'county').map((j) => [j.name, j.source_key]),
    );
    run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
  }, 60_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds Kanawha, Pleasants and Wirt: the Third and Eighth circuits and the Third,
    // Fifth and Eleventh family court circuits keep their captured counties; the others are removed
    // with their entries.
    expect(rows(STATE_KEY)).toEqual([
      [
        'Family Court Judge, Eleventh Family Court Circuit',
        'trial-judge',
        5,
        8,
        false,
        'county_union:WV:court-family-11',
      ],
      [
        'Family Court Judge, Fifth Family Court Circuit',
        'trial-judge',
        2,
        8,
        false,
        'county_union:WV:court-family-5',
      ],
      [
        'Family Court Judge, Third Family Court Circuit',
        'trial-judge',
        2,
        8,
        false,
        'county_union:WV:court-family-3',
      ],
      [
        'Judge of the Circuit Court, Eighth Judicial Circuit',
        'trial-judge',
        8,
        8,
        false,
        'county_union:WV:court-circuit-8',
      ],
      [
        'Judge of the Circuit Court, Third Judicial Circuit',
        'trial-judge',
        2,
        8,
        false,
        'county_union:WV:court-circuit-3',
      ],
      [
        'Judge of the Intermediate Court of Appeals of West Virginia',
        'state-appellate-judge',
        3,
        10,
        false,
        'tiger:state:54',
      ],
      [
        'Justice of the Supreme Court of Appeals of West Virginia',
        'state-appellate-judge',
        5,
        12,
        false,
        'tiger:state:54',
      ],
    ]);
    for (const [name, seats, geoid] of [
      ['Kanawha County', 13, '54039'],
      ['Pleasants County', 2, '54073'],
      ['Wirt County', 2, '54105'],
    ] as const) {
      expect(rows(countyKey(name)), name).toEqual([
        [`${name} Magistrate`, 'trial-judge', seats, 4, false, `tiger:county:${geoid}`],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // Window 2025-10-12 to 2029-11-15. The justices' group A (2016, every 12) elects one seat on
    // 9 May 2028; the appeals judges' group B on 12 May 2026 and group C on 9 May 2028; the
    // magistrates on 9 May 2028; the circuit and family judges next in 2032, past the window.
    const elections = (key: string) =>
      courtOffices(key).flatMap((o) =>
        electionsOf(run, o.slug).map((e) => [o.title, e.election_date, e.kind, e.party]),
      );
    expect(elections(STATE_KEY)).toEqual([
      [
        'Judge of the Intermediate Court of Appeals of West Virginia',
        '2026-05-12',
        'general',
        null,
      ],
      [
        'Judge of the Intermediate Court of Appeals of West Virginia',
        '2028-05-09',
        'general',
        null,
      ],
      ['Justice of the Supreme Court of Appeals of West Virginia', '2028-05-09', 'general', null],
      ['Family Court Judge, Eleventh Family Court Circuit', '2032-05-11', 'general', null],
      ['Family Court Judge, Fifth Family Court Circuit', '2032-05-11', 'general', null],
      ['Family Court Judge, Third Family Court Circuit', '2032-05-11', 'general', null],
      ['Judge of the Circuit Court, Eighth Judicial Circuit', '2032-05-11', 'general', null],
      ['Judge of the Circuit Court, Eighth Judicial Circuit', '2032-11-02', 'general_runoff', null],
      ['Judge of the Circuit Court, Third Judicial Circuit', '2032-05-11', 'general', null],
      ['Judge of the Circuit Court, Third Judicial Circuit', '2032-11-02', 'general_runoff', null],
    ]);
    expect(elections(countyKey('Kanawha County'))).toEqual([
      ['Kanawha County Magistrate', '2028-05-09', 'general', null],
    ]);
    // The seats up at the next election on or after today: one justice (group A) and one appeals
    // judge (group C) in 2028, all thirteen of Kanawha's magistrates; none in the window for the
    // circuit and family judges.
    const upNext = (key: string) =>
      courtOffices(key)
        .map((o) => [o.title, o.seats_up_next])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(upNext(STATE_KEY)).toEqual([
      ['Family Court Judge, Eleventh Family Court Circuit', 5],
      ['Family Court Judge, Fifth Family Court Circuit', 2],
      ['Family Court Judge, Third Family Court Circuit', 2],
      ['Judge of the Circuit Court, Eighth Judicial Circuit', 8],
      ['Judge of the Circuit Court, Third Judicial Circuit', 2],
      ['Judge of the Intermediate Court of Appeals of West Virginia', 1],
      ['Justice of the Supreme Court of Appeals of West Virginia', 1],
    ]);
    expect(upNext(countyKey('Kanawha County'))).toEqual([['Kanawha County Magistrate', 13]]);
  });

  it('judges sit on their circuits’ county unions', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:WV:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:WV:court-circuit-3',
      'county_union:WV:court-circuit-8',
      'county_union:WV:court-family-11',
      'county_union:WV:court-family-3',
      'county_union:WV:court-family-5',
    ]);
    const geometryKeys = new Set(run.expand.geometry.map((g) => g.source_key));
    for (const key of unions) {
      expect(geometryKeys.has(key), key).toBe(true);
    }
  });
});

// The statute pass on the merged template (data/templates/wv/), expanded with the composed module
// over the same saved units. Every expected value is written by hand from W. Va. Code §§ 50-1-1,
// 50-2-1, 50-2-3, 51-2-2, 55-3A-1 and 62-1C-1 and data/relevance-defaults.yaml.
describe('West Virginia statute pass, court', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wv');
  let merged: PilotRun;
  let kanawha: string;

  beforeAll(async () => {
    const units = await loadPilotUnits(FIXTURE);
    const found = units.jurisdictions.find(
      (j) => j.kind === 'county' && j.name === 'Kanawha County',
    );
    if (found === undefined) {
      throw new Error('the capture holds no Kanawha County');
    }
    kanawha = found.source_key;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: wvRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }

  function entry(key: string): OfficeEntry {
    const template = merged.template.template;
    const found = [
      ...template.statewide,
      ...template.government_types.flatMap((t) => t.offices),
    ].find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  const CIRCUIT_CRIMES =
    'The circuit court shall have original and general jurisdiction in all of the following matters: (1) Habeas corpus; (2) Mandamus; (3) Quo warranto; (4) Prohibition; (5) Crimes; and (6) Misdemeanors.';
  const EVICTION_EITHER_COURT =
    'A person desiring to remove a tenant from residential rental property may apply for relief to the magistrate court or the circuit court of the county in which the property is located, by verified petition,';
  const MAGISTRATE_BAIL =
    'A magistrate shall have the authority to issue arrest warrants in all criminal matters, to issue warrants for search and seizure and, except in cases involving capital offenses, to set and admit to bail';
  const MAGISTRATE_EVICTION =
    'Magistrate courts shall have jurisdiction of all matters involving unlawful entry or detainer of real property or involving wrongful occupation of residential rental property, so long as the title to such property is not in dispute.';
  const BAIL_REVIEW =
    'The amount of bail or the discretionary denial of bail at any stage of the proceedings may be reviewed by summary petition first to the lower appellate court, if any, and thereafter by summary petition to the Supreme Court of Appeals or any judge thereof.';

  it('statute powers carry their quotes', () => {
    expect(powersOf(STATE_KEY, 'Judge of the Circuit Court, Eighth Judicial Circuit')).toEqual([
      ['bail-and-sentencing', 3, CIRCUIT_CRIMES, 'https://code.wvlegislature.gov/51-2-2/'],
      ['housing-court', 2, EVICTION_EITHER_COURT, 'https://code.wvlegislature.gov/55-3A-1/'],
    ]);
    expect(powersOf(kanawha, 'Kanawha County Magistrate')).toEqual([
      ['bail-and-sentencing', 3, MAGISTRATE_BAIL, 'https://code.wvlegislature.gov/50-2-3/'],
      ['housing-court', 2, MAGISTRATE_EVICTION, 'https://code.wvlegislature.gov/50-2-1/'],
    ]);
    expect(powersOf(STATE_KEY, 'Justice of the Supreme Court of Appeals of West Virginia')).toEqual(
      [['bail-and-sentencing', 2, BAIL_REVIEW, 'https://code.wvlegislature.gov/62-1C-1/']],
    );
    // § 51-11-4(b)(1): appellate jurisdiction over all circuit court civil final judgments.
    expect(
      powersOf(STATE_KEY, 'Judge of the Intermediate Court of Appeals of West Virginia'),
    ).toEqual([
      [
        'housing-court',
        1,
        'Final judgments or orders of a circuit court in all civil cases, including, but not limited to, those in which there is a request for legal or equitable relief, entered after June 30, 2022',
        'https://code.wvlegislature.gov/51-11-4/',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Family court judges ground civil-contempt alternatives to incarceration (§ 51-2A-9(c),
    // relevance 2) and domestic-violence protective orders granting possession of the residence
    // (§ 48-27-503(1) via § 51-2A-2(a)(12), relevance 1), replacing the unquoted trial-judge
    // national defaults (3 and 2).
    const familyContempt =
      'Upon a finding that a person is in civil contempt, the court, when otherwise appropriate and in its discretion, and as an alternative to incarceration, may place the person on work release, in a weekend jail program, in an existing community service program, in an existing day-reporting center program, in any other existing community corrections program or on home confinement until the person has purged himself or herself of the contempt.';
    const familyProtectiveOrder =
      'The terms of a protective order may include: (1) Granting possession to the petitioner of the residence or household jointly resided in at the time the abuse occurred;';
    expect(entry('family-court-judge-11').powers).toEqual([
      {
        power: 'bail-and-sentencing',
        relevance: 2,
        source_url: 'https://code.wvlegislature.gov/51-2A-9/',
        quote: familyContempt,
        citation: 'W. Va. Code § 51-2A-9(c)',
      },
      {
        power: 'housing-court',
        relevance: 1,
        source_url: 'https://code.wvlegislature.gov/48-27-503/',
        quote: familyProtectiveOrder,
        citation:
          'W. Va. Code § 48-27-503(1); family court domestic violence jurisdiction under W. Va. Code § 51-2A-2(a)(12)',
      },
    ]);
    expect(powersOf(STATE_KEY, 'Family Court Judge, Eleventh Family Court Circuit')).toEqual([
      ['bail-and-sentencing', 2, familyContempt, 'https://code.wvlegislature.gov/51-2A-9/'],
      ['housing-court', 1, familyProtectiveOrder, 'https://code.wvlegislature.gov/48-27-503/'],
    ]);
    const slug = office(STATE_KEY, 'Family Court Judge, Eleventh Family Court Circuit').slug;
    expect(
      merged.expand.officePowers.filter((p) => p.office_key === slug).map((p) => p.confidence),
    ).toEqual(['low', 'low']);
  });

  it('trial courts sit on their county unions', () => {
    const circuit = office(STATE_KEY, 'Judge of the Circuit Court, Eighth Judicial Circuit');
    expect([
      circuit.office_type_id,
      circuit.seats,
      circuit.term_years,
      circuit.partisan,
      circuit.district_key,
    ]).toEqual(['trial-judge', 8, 8, false, 'county_union:WV:court-circuit-8']);
    expect(
      merged.template.template.county_sets.find((s) => s.id === 'court-circuit-8')?.counties,
    ).toEqual(['54039']);
    const family = office(STATE_KEY, 'Family Court Judge, Eleventh Family Court Circuit');
    expect([family.seats, family.term_years, family.district_key]).toEqual([
      5,
      8,
      'county_union:WV:court-family-11',
    ]);
  });

  it('courts of one county are county offices', () => {
    const magistrate = office(kanawha, 'Kanawha County Magistrate');
    expect([
      magistrate.office_type_id,
      magistrate.seats,
      magistrate.term_years,
      magistrate.partisan,
      magistrate.district_key,
    ]).toEqual(['trial-judge', 13, 4, false, 'tiger:county:54039']);
  });

  it('terms start as the law says', () => {
    const january1After = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const magistrate = entry('magistrate-kanawha').term_start;
    expect([magistrate?.value, magistrate?.citation, magistrate?.source_url]).toEqual([
      january1After,
      'W. Va. Code § 50-1-1',
      'https://code.wvlegislature.gov/50-1-1/',
    ]);
    const circuit = entry('circuit-judge-8').term_start;
    expect([circuit?.value, circuit?.citation]).toEqual([january1After, 'W. Va. Code § 51-2-1(e)']);
    // Elected on the 2024 primary day, both terms begin on 1 January 2025 (§ 50-1-1; § 51-2-1(e)).
    for (const rule of [magistrate, circuit]) {
      if (rule === null) {
        throw new Error('no term start');
      }
      expect(termStartDate(rule.value, 2024)).toBe('2025-01-01');
    }
  });
});
