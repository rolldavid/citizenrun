// Oregon's courts family (D-950): its fragment checked alone and validated, merged with the fixture
// template's other sections, against the family's rules part, and expanded over the captured county
// units of Baker (41001, the 8th judicial district), Gilliam (41021, the 7th) and Multnomah (41051,
// the 4th). Every expected value is written by hand from data/templates/or/courts.yaml and the
// sections it cites.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orRules } from '@citizenrun/rules/states/or';
import { orCourtsPart } from '@citizenrun/rules/states/or/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'courts');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'courts.yaml');

/** Oregon's 36 counties by GEOID, each a county government of the Census listing. */
const COUNTY_GEOIDS = [
  '41001', '41003', '41005', '41007', '41009', '41011', '41013', '41015', '41017', '41019',
  '41021', '41023', '41025', '41027', '41029', '41031', '41033', '41035', '41037', '41039',
  '41041', '41043', '41045', '41047', '41049', '41051', '41053', '41055', '41057', '41059',
  '41061', '41063', '41065', '41067', '41069', '41071',
]; // prettier-ignore

/** ORS 3.012(1): each judicial district's number of counties and of circuit judges. */
const DISTRICTS: readonly { counties: number; judges: number; title: string }[] = [
  { counties: 1, judges: 11, title: 'First' },
  { counties: 1, judges: 17, title: 'Second' },
  { counties: 1, judges: 15, title: 'Third' },
  { counties: 1, judges: 38, title: 'Fourth' },
  { counties: 1, judges: 13, title: 'Fifth' },
  { counties: 2, judges: 5, title: 'Sixth' },
  { counties: 5, judges: 4, title: 'Seventh' },
  { counties: 1, judges: 1, title: 'Eighth' },
  { counties: 1, judges: 2, title: 'Ninth' },
  { counties: 2, judges: 2, title: 'Tenth' },
  { counties: 1, judges: 9, title: 'Eleventh' },
  { counties: 1, judges: 3, title: 'Twelfth' },
  { counties: 1, judges: 5, title: 'Thirteenth' },
  { counties: 1, judges: 5, title: 'Fourteenth' },
  { counties: 2, judges: 6, title: 'Fifteenth' },
  { counties: 1, judges: 6, title: 'Sixteenth' },
  { counties: 1, judges: 3, title: 'Seventeenth' },
  { counties: 1, judges: 3, title: 'Eighteenth' },
  { counties: 1, judges: 3, title: 'Nineteenth' },
  { counties: 1, judges: 16, title: 'Twentieth' },
  { counties: 1, judges: 3, title: 'Twenty-First' },
  { counties: 2, judges: 3, title: 'Twenty-Second' },
  { counties: 1, judges: 5, title: 'Twenty-Third' },
  { counties: 2, judges: 1, title: 'Twenty-Fourth' },
  { counties: 1, judges: 4, title: 'Twenty-Fifth' },
  { counties: 1, judges: 1, title: 'Twenty-Sixth' },
  { counties: 1, judges: 2, title: 'Twenty-Seventh' },
];

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'OR',
  holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
  parts: [orCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the courts
 * part does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates with the part.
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

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'OR',
    holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
    parts: [orCourtsPart, stubPart(fragment, PART_RULES)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'or-courts-'));
  const templatePath = join(tmp, 'or.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function datesOf(title: string) {
  const [office] = officesOf(run, 'state:OR').filter((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
  ]);
}

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

describe('Oregon courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'OR' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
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
    expect(entries.map((e) => e.key)).toEqual([
      'justice-of-the-peace',
      'douglas-county-justice-of-the-peace',
      'supreme-court-justice',
      'court-of-appeals-judge',
      'tax-court-judge',
      ...DISTRICTS.map((_, i) => `circuit-judge-${String(i + 1)}`),
    ]);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...orCourtsPart.schedules, ...orCourtsPart.trackSets])].sort(),
    );
    // Every judge is a nonpartisan office (ORS 249.002(7)) with a six-year term.
    expect(entries.every((e) => e.partisan?.value === false && e.term_years?.value === 6)).toBe(
      true,
    );
  });

  it('the statewide courts are elected statewide, a body in part at every even-year election', () => {
    const statewide = fragment.template.statewide.filter((e) => e.district === null);
    expect(
      statewide.map((e) => [
        e.key,
        e.office_type,
        e.seats.count?.value,
        e.schedule,
        e.elected_in_part?.citation ?? null,
        e.wikidata_position,
        e.roster_url,
      ]),
    ).toEqual([
      [
        'supreme-court-justice',
        'state-appellate-judge',
        7,
        'or_court_judicial',
        'ORS 254.056(1)',
        'Q123706389',
        'https://www.courts.oregon.gov/courts/appellate/supreme/pages/justices.aspx',
      ],
      [
        'court-of-appeals-judge',
        'state-appellate-judge',
        13,
        'or_court_judicial',
        'ORS 254.056(1)',
        null,
        'https://www.courts.oregon.gov/courts/appellate/coa/pages/judges.aspx',
      ],
      [
        'tax-court-judge',
        'trial-judge',
        1,
        'or_court_position',
        null,
        null,
        'https://sos.oregon.gov/blue-book/government/pages/tax.aspx',
      ],
    ]);
  });

  it('circuit judges sit on their county unions', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => [s.id, s.counties.length])).toEqual(
      DISTRICTS.map((d, i) => [`court-district-${String(i + 1)}`, d.counties]),
    );
    // Every county is in exactly one judicial district (the family's share of the full-state check).
    const members = sets.flatMap((s) => s.counties);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    expect(sets.find((s) => s.id === 'court-district-7')?.counties).toEqual([
      '41021',
      '41027',
      '41055',
      '41065',
      '41069',
    ]);
    const judges = fragment.template.statewide.filter((e) => e.district !== null);
    expect(
      judges.map((e) => [
        e.key,
        e.title,
        e.seats.count?.value,
        e.district?.county_union,
        e.schedule,
        e.elected_in_part?.citation ?? null,
      ]),
    ).toEqual(
      DISTRICTS.map((d, i) => [
        `circuit-judge-${String(i + 1)}`,
        `Judge of the Circuit Court, ${d.title} Judicial District`,
        d.judges,
        `court-district-${String(i + 1)}`,
        d.judges > 1 ? 'or_court_judicial' : 'or_court_position',
        d.judges > 1 ? 'ORS 3.030' : null,
      ]),
    );
    expect(DISTRICTS.reduce((sum, d) => sum + d.judges, 0)).toBe(186);
  });

  it('each saved unit expands to its offices', () => {
    // The statewide courts on the state's district; the circuit courts of the captured counties on
    // their unions (the 4th narrowed to Multnomah, the 7th to Gilliam, the 8th to Baker). No court
    // office stands on a county.
    expect(courtOffices('state:OR')).toEqual([
      ['Judge of the Circuit Court, Eighth Judicial District', 'trial-judge', 1, false, 'county_union:OR:court-district-8'],
      ['Judge of the Circuit Court, Fourth Judicial District', 'trial-judge', 38, false, 'county_union:OR:court-district-4'],
      ['Judge of the Circuit Court, Seventh Judicial District', 'trial-judge', 4, false, 'county_union:OR:court-district-7'],
      ['Judge of the Oregon Court of Appeals', 'state-appellate-judge', 13, false, 'tiger:state:41'],
      ['Judge of the Oregon Tax Court', 'trial-judge', 1, false, 'tiger:state:41'],
      ['Justice of the Oregon Supreme Court', 'state-appellate-judge', 7, false, 'tiger:state:41'],
    ]); // prettier-ignore
    // Baker and Gilliam counties elect a justice of the peace (ORS 51.210); Multnomah does not.
    expect(courtOffices('census:183793')).toEqual([
      ['Baker County Justice of the Peace', 'justice-of-the-peace', 1, false, 'tiger:county:41001'],
    ]);
    expect(courtOffices('census:111584')).toEqual([
      [
        'Gilliam County Justice of the Peace',
        'justice-of-the-peace',
        1,
        false,
        'tiger:county:41021',
      ],
    ]);
    expect(courtOffices('census:173621')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-04 to 2029-12-08. The 2026 nominating election is the primary of
    // 19 May (ORS 254.056(2)); the period opens on the 250th day before it and closes on the 70th
    // (ORS 249.037(1)), at 5 p.m. (ORS 246.021(1)), and an incumbent closes seven days earlier
    // (ORS 260.034). The general of 3 November takes the two highest when no one had a majority
    // (ORS 249.088(1)(a)), with no paper filed for it; 2028 repeats the pair.
    const elected = [
      [
        '2026-05-19',
        'primary',
        null,
        ['incumbent', '2025-09-11', '2026-03-03', '17:00'],
        ['nonpartisan', '2025-09-11', '2026-03-10', '17:00'],
      ],
      ['2026-11-03', 'general', null],
    ];
    for (const title of [
      'Justice of the Oregon Supreme Court',
      'Judge of the Oregon Court of Appeals',
      'Judge of the Circuit Court, Fourth Judicial District',
      'Judge of the Circuit Court, Seventh Judicial District',
    ]) {
      const dates = datesOf(title);
      expect(dates.slice(0, 2)).toEqual(elected);
      expect(dates.slice(2).map((e) => [e[0], e[1]])).toEqual([
        ['2028-05-16', 'primary'],
        ['2028-11-07', 'general'],
      ]);
    }
    // A single judgeship's year is its own: with no derived cycle it has no election.
    expect(datesOf('Judge of the Oregon Tax Court')).toEqual([]);
    expect(datesOf('Judge of the Circuit Court, Eighth Judicial District')).toEqual([]);
  });
});

// The statute pass on the merged template (data/templates/or) with the state's composed rules, over
// the same captured counties. Every expected value is written by hand from the fragment and ORS
// 1.305, 105.110, 137.010, 138.052, 138.257 and 305.412. Oregon has no court elected by the voters of
// one county alone (each one-county judicial district of ORS 3.012(1) is its own county union) and no
// retention election (Or. Const. art. VII (Amended), sec. 1; ORS 3.030).
describe('Oregon statute pass, court', () => {
  const TEMPLATE_DIR = join(repoRoot(), 'data', 'templates', 'or');
  const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';
  const STATE_KEY = 'state:OR';
  let statute: PilotRun;
  let merged: StateTemplate;

  beforeAll(async () => {
    merged = StateTemplateSchema.parse(parseYaml(await readTemplateFile(TEMPLATE_DIR)));
    statute = await runPilotExpansion({
      templatePath: TEMPLATE_DIR,
      rules: orRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  // Entries come from the merged template as read from the folder; the run's own template is
  // narrowed to the captured units.
  function entry(key: string) {
    const found = merged.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function officeOf(key: string) {
    const title = entry(key).title;
    const found = officesOf(statute, STATE_KEY).find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office for ${key}`);
    }
    return found;
  }

  function powersOf(key: string) {
    return statute.expand.officePowers.filter((p) => p.office_key === officeOf(key).slug);
  }

  function courtKeys() {
    return merged.statewide.filter((e) => COURT_TYPES.has(e.office_type)).map((e) => e.key);
  }

  it('statute powers carry their quotes', () => {
    // The circuit courts of the captured counties: Multnomah (4th), Gilliam (7th), Baker (8th).
    for (const key of ['circuit-judge-4', 'circuit-judge-7', 'circuit-judge-8']) {
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance, p.source_url]),
        key,
      ).toEqual([
        ['bail-and-sentencing', 3, `${ORS}ors137.html`],
        ['housing-court', 2, `${ORS}ors105.html`],
      ]);
    }
    expect(
      powersOf('supreme-court-justice').map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([['bail-and-sentencing', 2, `${ORS}ors138.html`]]);
    expect(
      powersOf('court-of-appeals-judge').map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([['bail-and-sentencing', 2, `${ORS}ors138.html`]]);
    expect(powersOf('tax-court-judge').map((p) => [p.power_id, p.relevance, p.source_url])).toEqual(
      [['assessment-appeals', 2, `${ORS}ors305.html`]],
    );
    // Each row's quote is the entry's own, word for word (rows come sorted by power id).
    for (const key of [
      'supreme-court-justice',
      'court-of-appeals-judge',
      'tax-court-judge',
      'circuit-judge-4',
    ]) {
      const own = entry(key)
        .powers.map((p) => [p.power, p.quote, p.source_url])
        .sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
      expect(
        powersOf(key).map((p) => [p.power_id, p.quote, p.source_url]),
        key,
      ).toEqual(own);
    }
    expect(powersOf('circuit-judge-7').find((p) => p.power_id === 'housing-court')?.quote).toBe(
      'When a forcible entry is made upon any premises, or when an entry is made in a peaceable manner and possession is held by force, the person entitled to the premises may maintain in the county where the property is situated an action to recover the possession of the premises in the circuit court or before any justice of the peace of the county.',
    );
    expect(powersOf('tax-court-judge')[0]?.quote).toBe(
      'When the determination of real market value or the correct valuation of any property subject to special assessment is an issue before the tax court, the court has jurisdiction to determine the real market value or correct valuation on the basis of the evidence before the court, without regard to the values pleaded by the parties.',
    );
    // Every court entry of the merged template has its powers: 30 entries in all.
    expect(courtKeys()).toHaveLength(30);
    for (const key of courtKeys()) {
      expect(entry(key).powers.length, key).toBeGreaterThan(0);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('trial-judge') ?? new Map<string, number>())]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    // The Tax Court is a trial-judge office whose list replaces both defaults: it hears no criminal
    // case and no eviction (ORS 305.410), so neither default is carried, and no row is unquoted.
    expect(powersOf('tax-court-judge').map((p) => p.power_id)).toEqual(['assessment-appeals']);
    for (const key of [
      'supreme-court-justice',
      'court-of-appeals-judge',
      'tax-court-judge',
      'circuit-judge-8',
    ]) {
      for (const row of powersOf(key)) {
        expect(row.quote, `${key} ${row.power_id}`).not.toBeNull();
      }
    }
  });

  it('trial courts sit on their county unions', () => {
    // Gilliam (41021) is in the seventh judicial district with four other counties, Multnomah
    // (41051) is the fourth and Baker (41001) the eighth (ORS 3.012(1)(d), (g), (h)).
    const cases = [
      ['41021', 'Judge of the Circuit Court, Seventh Judicial District', 4],
      ['41051', 'Judge of the Circuit Court, Fourth Judicial District', 38],
      ['41001', 'Judge of the Circuit Court, Eighth Judicial District', 1],
    ] as const;
    for (const [geoid, title, seats] of cases) {
      const set = merged.county_sets.find((s) => s.counties.includes(geoid));
      expect(set, geoid).toBeDefined();
      const union = `county_union:OR:${set?.id ?? ''}`;
      const offices = officesOf(statute, STATE_KEY).filter((o) => o.district_key === union);
      expect(
        offices.map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key]),
        geoid,
      ).toEqual([[title, 'trial-judge', seats, 6, union]]);
    }
    expect(merged.county_sets.find((s) => s.counties.includes('41021'))?.counties).toEqual([
      '41021',
      '41027',
      '41055',
      '41065',
      '41069',
    ]);
  });

  it('terms start as the law says', () => {
    // ORS 1.305: the first Monday in January following the election, for every court entry.
    for (const key of courtKeys()) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(rule?.citation, key).toBe('ORS 1.305');
      expect(rule?.source_url, key).toBe(`${ORS}ors001.html`);
    }
    const rule = entry('circuit-judge-4').term_start;
    // A judge elected at the 2026 primary or general takes office on 4 January 2027.
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-04');
    expect(rule === null ? null : termStartDate(rule.value, 2028)).toBe('2029-01-01');
  });

  it('no court has a retention election', () => {
    for (const key of courtKeys()) {
      expect(entry(key).retention, key).toBeNull();
    }
    expect(statute.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
  });
});
