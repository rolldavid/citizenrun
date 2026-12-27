// Maryland's courts family (D-950): its fragment checked alone and its court offices expanded in
// process over the saved units of Allegany (24001), Carroll (24013) and Montgomery (24031) counties
// and Baltimore city (24510), with the family's rules part. Every expected value is written by hand
// from data/templates/md/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { mdCourtsPart } from '@citizenrun/rules/states/md/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-03-01';
const NOW = new Date('2026-03-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md', 'courts');

const STATE_KEY = 'state:MD';
const ALLEGANY = 'census:166361';
const CARROLL = 'census:105977';
const MONTGOMERY = 'census:190427';
const BALTIMORE_CITY = 'census:208246';

/** Maryland's 23 counties and Baltimore city by GEOID: 24001 to 24047, the odd numbers but 24007, and 24510. */
const COUNTY_GEOIDS = [
  ...Array.from({ length: 24 }, (_, i) => `24${String(2 * i + 1).padStart(3, '0')}`).filter(
    (geoid) => geoid !== '24007',
  ),
  '24510',
];

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'MD',
  holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
  parts: [mdCourtsPart],
});

/**
 * The ids the fixture sections name that the courts part does not export (the legislature, the
 * federal block and the party committee): a stand-in part gives them no contest and no track, so
 * the merged fragment validates and expands with the part.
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
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  rules = composeStateRules({
    state: 'MD',
    holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
    parts: [mdCourtsPart, stubPart(fragment, PART_RULES)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'md-courts-'));
  const templatePath = join(scratch, 'md.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

const courtOffices = (key: string) =>
  officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));

const view = (key: string) =>
  courtOffices(key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.term_years,
    o.partisan,
    o.district_key,
  ]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(key: string, title: string): string {
  return only(courtOffices(key).filter((o) => o.title === title)).slug;
}

const courtEntries = () =>
  templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));

describe('Maryland courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'MD' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'MD',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's other sections were stubbed, with the counties family's county type and
    // the municipal family's city type that the court entries extend.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'government_types:municipality',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('ids carry the family prefix and each is named by the fragment', () => {
    const named = new Set(courtEntries().flatMap((e) => [e.schedule, e.track_set]));
    const own = [...new Set([...mdCourtsPart.schedules, ...mdCourtsPart.trackSets])].sort();
    expect([...named].sort()).toEqual(own);
    for (const id of own) {
      expect(id.startsWith('md_court_'), id).toBe(true);
    }
  });

  it('every county and Baltimore City has its circuit court and its orphans’ court as the Constitution gives them', () => {
    const entries = courtEntries();
    const circuit = entries.filter((e) => e.key.startsWith('circuit-judge-'));
    const orphans = entries.filter((e) => e.key.startsWith('orphans-court-judge-'));
    // One circuit court per county and Baltimore City (art. IV, § 20(a)); judges per § 1-503.
    expect(circuit).toHaveLength(COUNTY_GEOIDS.length);
    expect(circuit.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(
      2 +
        13 +
        21 +
        3 +
        1 +
        4 +
        4 +
        5 +
        1 +
        6 +
        1 +
        6 +
        5 +
        1 +
        24 +
        25 +
        1 +
        3 +
        1 +
        1 +
        6 +
        4 +
        3 +
        35,
    );
    // Three orphans' court judges everywhere but Harford, Howard and Montgomery (art. IV, § 40).
    expect(orphans).toHaveLength(COUNTY_GEOIDS.length - 3);
    expect(orphans.every((e) => e.seats.count?.value === 3)).toBe(true);
    for (const county of ['harford', 'howard', 'montgomery']) {
      expect(
        orphans.some((e) => e.key === `orphans-court-judge-${county}`),
        county,
      ).toBe(false);
    }
    // Circuit judges without a party label (Election Law § 9-210(g)(3)); orphans' court judges on
    // the party ballot (§ 9-210(a)(7)).
    expect(circuit.every((e) => e.partisan?.value === false)).toBe(true);
    expect(orphans.every((e) => e.partisan?.value === true)).toBe(true);
    // Baltimore City's two courts are entries of the city type, narrowed to the city by name.
    const city = fragment.template.government_types.find((t) => t.key === 'municipality');
    expect(city?.offices.map((o) => [o.key, o.applies_to?.name_pattern])).toEqual([
      ['circuit-judge-baltimore-city', '^Baltimore city$'],
      ['orphans-court-judge-baltimore-city', '^Baltimore city$'],
    ]);
  });

  it('the appellate courts stand by appellate judicial circuit', () => {
    const sets = new Map(fragment.template.county_sets.map((s) => [s.id, s.counties]));
    // Art. IV, § 14: the seven appellate judicial circuits cover every county and Baltimore City once.
    expect([...sets.keys()]).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => `court-appellate-circuit-${String(n)}`),
    );
    expect([...sets.values()].flat().sort()).toEqual(COUNTY_GEOIDS);
    expect(sets.get('court-appellate-circuit-2')).toEqual(['24005', '24025']);
    expect(sets.get('court-appellate-circuit-6')).toEqual(['24510']);
    const statewide = fragment.template.statewide;
    expect(statewide.map((e) => [e.key, e.district?.county_union ?? null])).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => [
        `supreme-court-justice-${String(n)}`,
        `court-appellate-circuit-${String(n)}`,
      ]),
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => [
        `appellate-court-judge-${String(n)}`,
        `court-appellate-circuit-${String(n)}`,
      ]),
      ['appellate-court-judge-at-large', null],
    ]);
    // A county-union office has no Wikidata item (validator rule 6); the at-large judges have the
    // Appellate Court's roster (D-965). Each stands for retention by a majority.
    for (const e of statewide) {
      expect(e.wikidata_position, e.key).toBeNull();
      expect(e.retention?.threshold_pct.value, e.key).toBe(50);
      expect([e.schedule, e.track_set], e.key).toEqual([
        'md_court_appellate',
        'md_court_retention',
      ]);
    }
    expect(
      statewide.find((e) => e.key === 'appellate-court-judge-at-large')?.seats.count?.value,
    ).toBe(8);
  });

  it('each saved unit expands to its offices', () => {
    // The appellate courts of the Third, Sixth and Seventh circuits on their unions (the harness
    // keeps a union only for the counties the saved units hold) and the at-large judges statewide.
    expect(view(STATE_KEY)).toEqual([
      [
        'Judge of the Appellate Court of Maryland, At Large',
        'state-appellate-judge',
        8,
        10,
        false,
        'tiger:state:24',
      ],
      [
        'Judge of the Appellate Court of Maryland, Seventh Appellate Judicial Circuit',
        'state-appellate-judge',
        1,
        10,
        false,
        'county_union:MD:court-appellate-circuit-7',
      ],
      [
        'Judge of the Appellate Court of Maryland, Sixth Appellate Judicial Circuit',
        'state-appellate-judge',
        1,
        10,
        false,
        'county_union:MD:court-appellate-circuit-6',
      ],
      [
        'Judge of the Appellate Court of Maryland, Third Appellate Judicial Circuit',
        'state-appellate-judge',
        1,
        10,
        false,
        'county_union:MD:court-appellate-circuit-3',
      ],
      [
        'Justice of the Supreme Court of Maryland, Seventh Appellate Judicial Circuit',
        'state-appellate-judge',
        1,
        10,
        false,
        'county_union:MD:court-appellate-circuit-7',
      ],
      [
        'Justice of the Supreme Court of Maryland, Sixth Appellate Judicial Circuit',
        'state-appellate-judge',
        1,
        10,
        false,
        'county_union:MD:court-appellate-circuit-6',
      ],
      [
        'Justice of the Supreme Court of Maryland, Third Appellate Judicial Circuit',
        'state-appellate-judge',
        1,
        10,
        false,
        'county_union:MD:court-appellate-circuit-3',
      ],
    ]);
    expect(view(ALLEGANY)).toEqual([
      [
        'Judge of the Circuit Court for Allegany County',
        'trial-judge',
        2,
        15,
        false,
        'tiger:county:24001',
      ],
      [
        "Judge of the Orphans' Court for Allegany County",
        'trial-judge',
        3,
        4,
        true,
        'tiger:county:24001',
      ],
    ]);
    expect(view(CARROLL)).toEqual([
      [
        'Judge of the Circuit Court for Carroll County',
        'trial-judge',
        4,
        15,
        false,
        'tiger:county:24013',
      ],
      [
        "Judge of the Orphans' Court for Carroll County",
        'trial-judge',
        3,
        4,
        true,
        'tiger:county:24013',
      ],
    ]);
    // Montgomery's circuit judges sit as its orphans' court (art. IV, § 40(a)): no orphans' court office.
    expect(view(MONTGOMERY)).toEqual([
      [
        'Judge of the Circuit Court for Montgomery County',
        'trial-judge',
        24,
        15,
        false,
        'tiger:county:24031',
      ],
    ]);
    expect(view(BALTIMORE_CITY)).toEqual([
      [
        'Judge of the Circuit Court for Baltimore City',
        'trial-judge',
        35,
        15,
        false,
        'tiger:place:2404000',
      ],
      [
        "Judge of the Orphans' Court for Baltimore City",
        'trial-judge',
        3,
        4,
        true,
        'tiger:place:2404000',
      ],
    ]);
  });

  it('orphans’ court pay follows the Estates and Trusts Article where it states an amount', () => {
    const pay = (key: string, title: string) =>
      only(courtOffices(key).filter((o) => o.title === title)).pay_annual_cents;
    // § 2-108(h)(1): Carroll's judges, $15,000 a year; Allegany's pay is the county's.
    expect(pay(CARROLL, "Judge of the Orphans' Court for Carroll County")).toBe(1_500_000);
    expect(pay(ALLEGANY, "Judge of the Orphans' Court for Allegany County")).toBeNull();
  });

  it('the appellate unions are built from the saved counties', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:'))
      .map((d) => [d.source_key, d.name])
      .sort();
    expect(unions).toEqual([
      ['county_union:MD:court-appellate-circuit-3', 'Third Appellate Judicial Circuit'],
      ['county_union:MD:court-appellate-circuit-6', 'Sixth Appellate Judicial Circuit'],
      ['county_union:MD:court-appellate-circuit-7', 'Seventh Appellate Judicial Circuit'],
    ]);
  });

  it('elections follow the schedules', () => {
    // Window 2025-01-25 to 2029-02-28. The orphans' courts are elected with the Governor (art. XVII,
    // § 2): each principal party's primary on the fourth Tuesday in June (Election Law
    // § 8-201(a)(2)(i)) and the general election, 2026 only in the window.
    for (const [key, title] of [
      [ALLEGANY, "Judge of the Orphans' Court for Allegany County"],
      [CARROLL, "Judge of the Orphans' Court for Carroll County"],
      [BALTIMORE_CITY, "Judge of the Orphans' Court for Baltimore City"],
    ] as const) {
      const slug = officeSlug(key, title);
      expect(electionView(slug), title).toEqual([
        ['2026-06-23', 'primary', 'democratic'],
        ['2026-06-23', 'primary', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
      const [democratic, , general] = electionsOf(run, slug);
      // The certificate of candidacy by 9 p.m. on the last Tuesday in February (§ 5-303(a)(1)),
      // with the local board (§ 5-302(c)(1)).
      expect(
        tracksOf(run, democratic?.source_key ?? '').map((t) => [
          t.track,
          t.closes_on,
          t.closes_time,
          t.fee_cents,
          t.where_to_file,
        ]),
        title,
      ).toEqual([['party_primary', '2026-02-24', '21:00', 2500, 'the local board of elections']]);
      // The petition by 5 p.m. on the first Monday in August (§ 5-703) and the write-in certificate
      // by 5 p.m. on the 7th day before early voting begins (§ 5-303(c)).
      expect(
        tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
        title,
      ).toEqual([
        ['independent', '2026-08-03', '17:00'],
        ['write_in', '2026-10-15', '17:00'],
      ]);
    }
    // Circuit judges stand at the first even-year general election after their 15-year term ends
    // (art. IV, § 5), while appellate judges stand for retention on appointment-driven cycles
    // (art. IV, § 5A) with no stored term end here.
    expect(
      electionView(officeSlug(BALTIMORE_CITY, 'Judge of the Circuit Court for Baltimore City')),
    ).toEqual([
      ['2026-06-23', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-04-25', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(
      electionView(officeSlug(MONTGOMERY, 'Judge of the Circuit Court for Montgomery County')),
    ).toEqual([
      ['2026-06-23', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(
      electionView(officeSlug(ALLEGANY, 'Judge of the Circuit Court for Allegany County')),
    ).toEqual([
      ['2038-06-22', 'primary', null],
      ['2038-11-02', 'general', null],
    ]);
    expect(
      electionView(officeSlug(CARROLL, 'Judge of the Circuit Court for Carroll County')),
    ).toEqual([
      ['2030-06-25', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    for (const [key, title] of [
      [STATE_KEY, 'Judge of the Appellate Court of Maryland, At Large'],
      [STATE_KEY, 'Justice of the Supreme Court of Maryland, Seventh Appellate Judicial Circuit'],
    ] as const) {
      expect(electionView(officeSlug(key, title)), title).toEqual([]);
    }
  });
});

describe('Maryland statute pass, court', () => {
  // The merged template (data/templates/md/) with the registered module, over the family's saved
  // units of Allegany, Carroll and Montgomery counties and Baltimore city.
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'md'));
    template = StateTemplateSchema.parse(parseYaml(text));
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'md'),
      rules: mdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  const STATUTE = 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText';
  const CRIMINAL = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'Each has full common-law and equity powers and jurisdiction in all civil and criminal cases within its county',
    source_url: `${STATUTE}?article=gcj&section=1-501&enactments=false`,
  };
  const EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'The tenant or the landlord may appeal from the judgment of the District Court to the circuit court for any county at any time within 4 days from the rendition of the judgment.',
    source_url: `${STATUTE}?article=grp&section=8-401&enactments=false`,
  };

  function mergedCourts(key: string) {
    return officesOf(merged, key).filter((o) => COURT_TYPES.has(o.office_type_id));
  }

  function mergedOffice(key: string, title: string) {
    return only(mergedCourts(key).filter((o) => o.title === title));
  }

  function powersOf(key: string, title: string) {
    const slug = mergedOffice(key, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  const mergedCourtEntries = () =>
    templateOfficeEntries(template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));

  it('statute powers carry their quotes', () => {
    // Courts and Judicial Proceedings § 1-501 gives each circuit court every criminal case of its
    // county; Real Property § 8-401(i)(1) brings the District Court's eviction judgments to it on
    // appeal, so it decides housing cases as one of two courts.
    for (const [key, title] of [
      [ALLEGANY, 'Judge of the Circuit Court for Allegany County'],
      [MONTGOMERY, 'Judge of the Circuit Court for Montgomery County'],
      [BALTIMORE_CITY, 'Judge of the Circuit Court for Baltimore City'],
    ] as const) {
      expect(powersOf(key, title), title).toEqual([CRIMINAL, EVICTIONS]);
    }
    const circuit = mergedCourtEntries().filter((e) => e.key.startsWith('circuit-judge-'));
    expect(circuit).toHaveLength(COUNTY_GEOIDS.length);
    for (const entry of circuit) {
      expect(
        entry.powers.map((p) => [p.power, p.relevance, p.citation]),
        entry.key,
      ).toEqual([
        ['bail-and-sentencing', 3, 'Md. Code, Courts and Judicial Proceedings § 1-501'],
        ['housing-court', 2, 'Md. Code, Real Property § 8-401(i)(1)'],
      ]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Each orphans' court carries its statutory equity/contempt (Estates and Trusts § 2-103) and
    // probate administration (§ 2-102(a)(1)) powers, replacing the trial-judge national defaults.
    const orphansPowers = [
      {
        power_id: 'bail-and-sentencing',
        relevance: 1,
        quote:
          'The court has the same legal and equitable powers to effectuate its jurisdiction, punish contempts, and carry out its orders, judgments, and decrees as a court of record with general jurisdiction in equity.',
        source_url: `${STATUTE}?article=get&section=2-103&enactments=false`,
      },
      {
        power_id: 'public-fund-investment',
        relevance: 1,
        quote:
          'The court may: (i) Conduct judicial probate; (ii) Direct the conduct of a personal representative; (iii) Summon witnesses; and (iv) Issue orders that may be: 1. Required in the course of the administration of an estate of a decedent',
        source_url: `${STATUTE}?article=get&section=2-102&enactments=false`,
      },
    ];
    expect(powersOf(CARROLL, "Judge of the Orphans' Court for Carroll County")).toEqual(
      orphansPowers,
    );
    // Both appellate courts carry appellate review under Md. Code, Cts. & Jud. Proc. §§ 12-201
    // and 12-308.
    expect(
      powersOf(
        STATE_KEY,
        'Justice of the Supreme Court of Maryland, Seventh Appellate Judicial Circuit',
      ).map((p) => [p.power_id, p.relevance]),
    ).toEqual([['bail-and-sentencing', 2]]);
    expect(
      powersOf(STATE_KEY, 'Judge of the Appellate Court of Maryland, At Large').map((p) => [
        p.power_id,
        p.relevance,
      ]),
    ).toEqual([['bail-and-sentencing', 2]]);
    for (const entry of mergedCourtEntries().filter(
      (e) => !e.key.startsWith('circuit-judge-') && e.office_type !== 'state-appellate-judge',
    )) {
      expect(
        entry.powers.map((p) => [p.power, p.relevance, p.citation]),
        entry.key,
      ).toEqual([
        ['bail-and-sentencing', 1, 'Md. Code, Estates and Trusts § 2-103'],
        ['public-fund-investment', 1, 'Md. Code, Estates and Trusts § 2-102(a)(1)'],
      ]);
    }
  });

  it('courts of one county are county offices', () => {
    // Art. IV, § 20(a): a circuit court for each county and for Baltimore City; § 40: an orphans'
    // court in each but Harford, Howard and Montgomery. § 1-503(a)(15): Montgomery 24 judges.
    const view = (key: string) =>
      mergedCourts(key)
        .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(view(MONTGOMERY)).toEqual([
      [
        'Judge of the Circuit Court for Montgomery County',
        'trial-judge',
        24,
        15,
        'tiger:county:24031',
      ],
    ]);
    expect(view(CARROLL)).toEqual([
      ['Judge of the Circuit Court for Carroll County', 'trial-judge', 4, 15, 'tiger:county:24013'],
      ["Judge of the Orphans' Court for Carroll County", 'trial-judge', 3, 4, 'tiger:county:24013'],
    ]);
    expect(view(BALTIMORE_CITY)).toEqual([
      [
        'Judge of the Circuit Court for Baltimore City',
        'trial-judge',
        35,
        15,
        'tiger:place:2404000',
      ],
      [
        "Judge of the Orphans' Court for Baltimore City",
        'trial-judge',
        3,
        4,
        'tiger:place:2404000',
      ],
    ]);
    // Maryland elects no trial court by a group of counties: no trial judge sits on a union.
    expect(mergedCourts(STATE_KEY).filter((o) => o.office_type_id === 'trial-judge')).toEqual([]);
  });

  it('court terms use the constitutional qualification window', () => {
    // Md. Const. art. XVII, sec. 4: terms commence upon qualification after the election,
    // expressed as a post-election window through December 31.
    const mdWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 8 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    };
    for (const entry of mergedCourtEntries()) {
      expect(entry.term_start?.value, entry.key).toEqual(mdWindow);
    }
  });

  it('the registered rules give the appellate courts a retention question and no seat a year', () => {
    const justice = mergedOffice(
      STATE_KEY,
      'Justice of the Supreme Court of Maryland, Seventh Appellate Judicial Circuit',
    );
    const ref = {
      state: 'MD',
      templateKey: 'supreme-court-justice-7',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'md_court_appellate',
      trackSet: 'md_court_retention',
      staggerGroup: null,
      termYears: 10,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(
      mdRules.contests({ office: ref, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2026-11-03', 'retention', null]]);
    expect(mdRules.contests({ office: ref, year: 2027 })).toEqual([]);
    // No source gives a seat's year (art. IV, § 5A(c): a year after the appointment, then every
    // ten years): no election in the expansion (D-923).
    expect(electionsOf(merged, justice.slug)).toEqual([]);
  });
});
