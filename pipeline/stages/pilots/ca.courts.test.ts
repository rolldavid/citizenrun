// California's courts fragment (data/templates/ca/courts.yaml) checked alone and expanded in process
// over the captured rows of Alpine County (06003), Los Angeles County (06037) and San Benito County
// (06069), with San Francisco's county district (06075), with the state's own rules module (D-950,
// D-951). Every expected value below is written by hand from the fragment, the capture's rows and
// the California rules module.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateRules } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'courts.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'courts');

const STATE_KEY = 'state:CA';
const ALPINE_COUNTY = 'census:161095';
const LOS_ANGELES_COUNTY = 'census:123085';
const SAN_BENITO_COUNTY = 'census:183755';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let dir: string;
let fragment: FragmentTemplate;
let run: PilotRun;

/**
 * caRules with the ids of the sections fragmentTemplateForTest stubs from the fixture template
 * (`ca_state_general` and the like), which give no contest and no track, so the stubbed sections
 * validate; every id of the fragment itself is answered by caRules.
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

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ca-courts-'));
  const templatePath = join(dir, 'ca.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(caRules, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The entries of this family, by key: office entries of a court type and county sets. */
function courtEntriesOf(template: StateTemplate): Map<string, unknown> {
  const offices: OfficeEntry[] = [
    ...template.statewide,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
  ];
  const out = new Map<string, unknown>();
  for (const entry of offices) {
    if (COURT_TYPES.has(entry.office_type)) {
      out.set(`office:${entry.key}`, entry);
    }
  }
  for (const set of template.county_sets) {
    out.set(`county_set:${set.id}`, set);
  }
  return out;
}

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

function rows(jurisdictionKey: string) {
  return courtOffices(jurisdictionKey)
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function countyEntries(template: StateTemplate): OfficeEntry[] {
  return template.government_types
    .filter((t) => t.key === 'county')
    .flatMap((t) => t.offices)
    .filter((o) => o.office_type === 'trial-judge');
}

describe('California courts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'courts', reference, { state: 'CA' })).toEqual({ ok: true });
  });

  it('the moved entries keep their structure alongside added pay and powers', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'ca.yaml'),
    );
    const moved = courtEntriesOf(single);
    const own = courtEntriesOf(fragment.template);
    // The single file's one court entry is the county type's superior court placeholder.
    expect([...moved.keys()]).toEqual(['office:superior-court-judge']);
    for (const [key, entry] of moved) {
      const current = own.get(key) as OfficeEntry | undefined;
      expect(current, key).toBeDefined();
      expect({ ...current, pay: null, powers: [] }, key).toEqual(entry);
      expect(current?.pay, key).toEqual({
        kind: 'salary',
        amount_cents: 24_472_700,
        period: 'year',
        source_url:
          'https://lao.ca.gov/handouts/crimjust/2026/New-Judgeships-Trial-Court-Judges-Salaries-Court-Facility-Projects-102126.pdf',
        quote:
          'Trial Court Judges’ Salaries Have Grown Slowly Over the Past Decade $200,042 $244,727',
        citation:
          'California Legislative Analyst’s Office, Oct. 21, 2026, p. 3 (2026-27 Superior Court base salary)',
      });
      expect(
        current?.powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual([
        ['bail-and-sentencing', 3, 'Cal. Penal Code § 1269b(c)'],
        ['housing-court', 2, 'Cal. Code Civ. Proc. § 1174(a)'],
      ]);
    }
  });

  it('every schedule and track set of the fragment is exported by the module', async () => {
    const parsed = parseYaml(await readFile(FRAGMENT, 'utf8'), 'courts.yaml') as {
      statewide: OfficeEntry[];
      government_types: { offices: OfficeEntry[] }[];
    };
    const entries = [...parsed.statewide, ...parsed.government_types.flatMap((t) => t.offices)];
    for (const entry of entries) {
      expect(caRules.schedules, entry.key).toContain(entry.schedule);
      expect(caRules.trackSets, entry.key).toContain(entry.track_set);
    }
    // Appellate retention at the gubernatorial general; superior courts at the primary.
    expect(new Set(entries.map((e) => `${e.office_type}/${e.schedule}/${e.track_set}`))).toEqual(
      new Set([
        'state-appellate-judge/ca_statewide_general/ca_judicial',
        'trial-judge/ca_judicial/ca_judicial',
        'trial-judge/ca_judicial/ca_superior_court',
      ]),
    );
  });

  it('the appellate districts divide every county once', () => {
    // Gov. Code § 69100(a) to (f): 12, 4, 23, 6, 9 and 4 counties.
    const districts = fragment.template.county_sets.filter((s) =>
      s.id.startsWith('ca-appellate-district-'),
    );
    expect(districts.map((s) => [s.id, s.counties.length])).toEqual([
      ['ca-appellate-district-1', 12],
      ['ca-appellate-district-2', 4],
      ['ca-appellate-district-3', 23],
      ['ca-appellate-district-4', 6],
      ['ca-appellate-district-5', 9],
      ['ca-appellate-district-6', 4],
    ]);
    const all = districts.flatMap((s) => s.counties);
    expect(new Set(all).size).toBe(58);
    expect(all.every((g) => /^06\d{3}$/.test(g))).toBe(true);
    const districtOf = (geoid: string) => districts.find((s) => s.counties.includes(geoid))?.id;
    expect(districtOf('06075')).toBe('ca-appellate-district-1');
    expect(districtOf('06037')).toBe('ca-appellate-district-2');
    expect(districtOf('06003')).toBe('ca-appellate-district-3');
    expect(districtOf('06073')).toBe('ca-appellate-district-4');
    expect(districtOf('06019')).toBe('ca-appellate-district-5');
    expect(districtOf('06069')).toBe('ca-appellate-district-6');
  });

  it('the courts of appeal hold the justices the Government Code gives', () => {
    // §§ 69101 to 69106: 5 x 4, 8 x 4, 11, 10 + 8 + 8, 10, 7.
    const counts = fragment.template.statewide
      .filter((e) => e.key.startsWith('court-of-appeal-district-'))
      .map((e) => [e.key, e.seats.count?.value, e.body_size?.value, e.district?.county_union]);
    expect(counts).toEqual([
      ['court-of-appeal-district-1', 20, 20, 'ca-appellate-district-1'],
      ['court-of-appeal-district-2', 32, 32, 'ca-appellate-district-2'],
      ['court-of-appeal-district-3', 11, 11, 'ca-appellate-district-3'],
      ['court-of-appeal-district-4', 26, 26, 'ca-appellate-district-4'],
      ['court-of-appeal-district-5', 10, 10, 'ca-appellate-district-5'],
      ['court-of-appeal-district-6', 7, 7, 'ca-appellate-district-6'],
    ]);
  });

  it('every county unit has its superior court entry', () => {
    const entries = countyEntries(fragment.template).filter((o) => o.placeholder !== true);
    expect(entries).toHaveLength(57);
    const losAngeles = entries.find((o) => o.applies_to?.name_pattern === '^Los Angeles County$');
    expect(losAngeles?.key).toBe('superior-court-los-angeles');
    expect(losAngeles?.seats.count?.value).toBe(510);
    expect(losAngeles?.body_size?.value).toBe(510);
    // The Judicial Council's 1,755 judgeships shown in a court, less San Francisco's 52 (on its
    // county union).
    const seats = entries.reduce((sum, o) => sum + (o.seats.count?.value ?? 0), 0);
    expect(seats).toBe(1755 - 52);
    const sf = fragment.template.statewide.find((e) => e.key === 'superior-court-san-francisco');
    expect(sf?.seats.count?.value).toBe(52);
    expect(sf?.district).toEqual({ county_union: 'ca-county-san-francisco' });
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds no Fourth or Fifth District county, so those entries are narrowed away
    // with their county sets; each kept set holds only its captured county.
    expect(rows(STATE_KEY)).toEqual([
      [
        'Justice of the Court of Appeal, First Appellate District',
        'state-appellate-judge',
        20,
        false,
        'county_union:CA:ca-appellate-district-1',
      ],
      [
        'Justice of the Court of Appeal, Second Appellate District',
        'state-appellate-judge',
        32,
        false,
        'county_union:CA:ca-appellate-district-2',
      ],
      [
        'Justice of the Court of Appeal, Sixth Appellate District',
        'state-appellate-judge',
        7,
        false,
        'county_union:CA:ca-appellate-district-6',
      ],
      [
        'Justice of the Court of Appeal, Third Appellate District',
        'state-appellate-judge',
        11,
        false,
        'county_union:CA:ca-appellate-district-3',
      ],
      [
        'Justice of the Supreme Court of California',
        'state-appellate-judge',
        7,
        false,
        'tiger:state:06',
      ],
      [
        'San Francisco County Superior Court Judge',
        'trial-judge',
        52,
        false,
        'county_union:CA:ca-county-san-francisco',
      ],
    ]);
    expect(rows(ALPINE_COUNTY)).toEqual([
      ['Alpine County Superior Court Judge', 'trial-judge', 2, false, 'tiger:county:06003'],
    ]);
    expect(rows(SAN_BENITO_COUNTY)).toEqual([
      ['San Benito County Superior Court Judge', 'trial-judge', 2, false, 'tiger:county:06069'],
    ]);
  });

  it("Los Angeles's superior court is one office of 510 judgeships", () => {
    // The Judicial Council's count ("Los Angeles Los Angeles J 510"), elected countywide by office
    // number; its own entry applies, so the county takes no placeholder.
    expect(rows(LOS_ANGELES_COUNTY)).toEqual([
      ['Los Angeles County Superior Court Judge', 'trial-judge', 510, false, 'tiger:county:06037'],
    ]);
    const court = courtOffices(LOS_ANGELES_COUNTY)[0];
    expect(court?.body_size).toBe(510);
    expect(court?.term_years).toBe(6);
  });

  it('courts of appeal sit on their county unions', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:CA:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:CA:ca-appellate-district-1',
      'county_union:CA:ca-appellate-district-2',
      'county_union:CA:ca-appellate-district-3',
      'county_union:CA:ca-appellate-district-6',
      'county_union:CA:ca-county-san-francisco',
    ]);
    const geometryKeys = new Set(run.expand.geometry.map((g) => g.source_key));
    for (const key of unions) {
      expect(geometryKeys.has(key), key).toBe(true);
    }
  });

  it('judgeships have no election year the sources give', () => {
    // A 12- or 6-year term on a schedule that gives every gubernatorial or every even year, with no
    // stagger: each seat's year follows its last vacancy or election, so no contest is written
    // (D-923).
    const offices = [
      ...courtOffices(STATE_KEY),
      ...courtOffices(ALPINE_COUNTY),
      ...courtOffices(SAN_BENITO_COUNTY),
      ...courtOffices(LOS_ANGELES_COUNTY),
    ];
    expect(offices).toHaveLength(9);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('every court office is nonpartisan', () => {
    for (const office of [...courtOffices(STATE_KEY), ...courtOffices(ALPINE_COUNTY)]) {
      expect(office.partisan, office.title).toBe(false);
    }
  });

  it('the appellate entries name the retention declaration and the trial entries the declaration of intention', () => {
    const appellate = fragment.template.statewide.find((e) => e.key === 'supreme-court');
    const alpine = countyEntries(fragment.template).find(
      (o) => o.applies_to?.name_pattern === '^Alpine County$',
    );
    if (appellate === undefined || alpine === undefined) {
      throw new Error('entries missing');
    }
    const ref = (entry: OfficeEntry, jurisdictionKind: 'state' | 'county') => ({
      state: 'CA',
      templateKey: entry.key,
      officeTypeId: entry.office_type,
      jurisdictionKind,
      countyGeoid: jurisdictionKind === 'county' ? '06003' : null,
      partisan: false,
      schedule: entry.schedule,
      trackSet: entry.track_set,
      staggerGroup: null,
      termYears: entry.term_years?.value ?? null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    });
    // Cal. Const. art. VI, § 16(d)(1): the declaration closes on 15 August before the general's
    // retention question.
    const retention = caRules.filingTracks({
      office: ref(appellate, 'state'),
      contest: { date: '2026-11-03', kind: 'retention', party: null },
    });
    expect(retention.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-08-15'],
    ]);
    // The 2026 primary of 2 June: the declaration of intention from the 127th to the 118th day
    // (26 January to 4 February 2026), and the write-in track.
    const intention = caRules.filingTracks({
      office: ref(alpine, 'county'),
      contest: { date: '2026-06-02', kind: 'primary', party: null },
    });
    expect(intention.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-01-26', '2026-02-04'],
      ['write_in', expect.any(String), expect.any(String)],
    ]);
  });
});

// The statute pass on the merged template (data/templates/ca/, every family's fragment), expanded
// with the composed module over the same saved units. Expected values are written by hand from the
// courts fragment: Cal. Penal Code § 1269b(c) and Code Civ. Proc. § 1174(a) for the superior
// courts' powers, Cal. Const. art. VI, § 16(d)(1) for the appellate retention rule (D-942, O-C to
// O-E). No court entry carries a term start: art. VI, § 16 begins a term "the Monday after January 1
// following their election", which no term-start rule of the schema states.
describe('California statute pass, court', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'ca');
  const LEGINFO = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml';
  const BAIL = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'It is the duty of the superior court judges in each county to prepare, adopt, and annually revise a uniform countywide schedule of bail for all bailable felony offenses and for all misdemeanor and infraction offenses except Vehicle Code infractions.',
    source_url: `${LEGINFO}?lawCode=PEN&sectionNum=1269b`,
  };
  const HOUSING = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'If upon the trial, the verdict of the jury, or, if the case be tried without a jury, the findings of the court be in favor of the plaintiff and against the defendant, judgment shall be entered for the possession of the premises',
    source_url: `${LEGINFO}?lawCode=CCP&sectionNum=1174`,
  };

  let merged: StateTemplate;
  let statute: PilotRun;

  beforeAll(async () => {
    merged = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/ca'),
    );
    statute = await runPilotExpansion({
      templatePath: MERGED,
      rules: caRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function courtsOf(jurisdictionKey: string) {
    return officesOf(statute, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
  }

  function powersOf(slug: string) {
    return statute.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  it('trial courts sit on their county unions', () => {
    // San Francisco, a city and county, is the one superior court on a county union.
    const [court, ...rest] = courtsOf(STATE_KEY).filter((o) => o.office_type_id === 'trial-judge');
    expect(rest).toEqual([]);
    expect([court?.title, court?.seats, court?.term_years, court?.district_key]).toEqual([
      'San Francisco County Superior Court Judge',
      52,
      6,
      'county_union:CA:ca-county-san-francisco',
    ]);
    const union = merged.county_sets.find((s) => s.id === 'ca-county-san-francisco');
    expect(union?.counties).toEqual(['06075']);
  });

  it('courts of one county are county offices', () => {
    expect(
      [ALPINE_COUNTY, SAN_BENITO_COUNTY, LOS_ANGELES_COUNTY].map((key) =>
        courtsOf(key).map((o) => [o.title, o.seats, o.term_years, o.partisan, o.district_key]),
      ),
    ).toEqual([
      [['Alpine County Superior Court Judge', 2, 6, false, 'tiger:county:06003']],
      [['San Benito County Superior Court Judge', 2, 6, false, 'tiger:county:06069']],
      [['Los Angeles County Superior Court Judge', 510, 6, false, 'tiger:county:06037']],
    ]);
  });

  it('statute powers carry their quotes', () => {
    const superior = [
      ...courtsOf(ALPINE_COUNTY),
      ...courtsOf(SAN_BENITO_COUNTY),
      ...courtsOf(LOS_ANGELES_COUNTY),
      ...courtsOf(STATE_KEY).filter((o) => o.office_type_id === 'trial-judge'),
    ];
    expect(superior).toHaveLength(4);
    for (const office of superior) {
      expect(powersOf(office.slug), office.title).toEqual([BAIL, HOUSING]);
    }
    // The Supreme Court reviews capital sentences and PUC orders; Courts of Appeal review criminal
    // convictions.
    const appellate = courtsOf(STATE_KEY).filter(
      (o) => o.office_type_id === 'state-appellate-judge',
    );
    expect(appellate).toHaveLength(5);
    for (const office of appellate) {
      const rows = powersOf(office.slug);
      if (office.title === 'Justice of the Supreme Court of California') {
        expect(
          rows.map((p) => [p.power_id, p.relevance]),
          office.title,
        ).toEqual([
          ['bail-and-sentencing', 2],
          ['utility-rates', 1],
        ]);
      } else {
        expect(
          rows.map((p) => [p.power_id, p.relevance]),
          office.title,
        ).toEqual([['bail-and-sentencing', 2]]);
      }
      for (const row of rows) {
        expect(row.quote, office.title).toBeTruthy();
        expect(row.source_url, office.title).toMatch(
          /^https:\/\/(?:supreme|appellate)\.courts\.ca\.gov\//,
        );
      }
    }
  });

  it('the appellate courts are retained by a majority on the question', () => {
    const entries = merged.statewide.filter((e) => e.office_type === 'state-appellate-judge');
    expect(entries.map((e) => e.key)).toEqual([
      'supreme-court',
      'court-of-appeal-district-1',
      'court-of-appeal-district-2',
      'court-of-appeal-district-3',
      'court-of-appeal-district-4',
      'court-of-appeal-district-5',
      'court-of-appeal-district-6',
    ]);
    for (const entry of entries) {
      expect(entry.retention?.threshold_pct.value, entry.key).toBe(50);
      expect(entry.retention?.comparison, entry.key).toBe('more_than');
      expect(entry.retention?.threshold_pct.quote, entry.key).toBe(
        'The candidate shall be elected upon receiving a majority of the votes on the question.',
      );
    }
    // Superior court judges are elected, never retained.
    const trial = [
      ...merged.statewide,
      ...merged.government_types.flatMap((t) => t.offices),
    ].filter((e) => e.office_type === 'trial-judge');
    expect(trial.every((e) => e.retention === null)).toBe(true);
  });
});
