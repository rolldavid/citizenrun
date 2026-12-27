// California's counties family (D-950): its fragment checked alone, its moved entries against the
// single file, and its offices expanded over saved county units with the state's module composed
// with the family's part. Every expected value is written by hand from the fragment, the saved
// units and the cited sources, never computed by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { caCountiesPart } from '@citizenrun/rules/states/ca/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'counties.yaml');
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
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'counties');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const COLUSA = 'census:100617';
const LOS_ANGELES = 'census:123085';

/** The keys of the offices this family added; every other office of the fragment was moved. */
const ADDED = [
  'los-angeles-board-of-supervisors',
  'los-angeles-county-sheriff',
  'los-angeles-county-district-attorney',
  'los-angeles-county-assessor',
  'los-angeles-county-executive',
  'county-retirement-board-member-trustees',
];

/**
 * Moved entries this family completed or corrected, with the fields changed: each officer's
 * eligibility from the Government Code (§§ 24001, 24002, 24004.3, 25041, 26945, 27000.7), appended
 * after the moved items, and Los Angeles County exclusions (charter December start for supervisors,
 * sheriff, district attorney, and assessor; appointive row offices under art. IV, § 14).
 */
const CHANGED: Readonly<Record<string, readonly (keyof OfficeEntry)[]>> = {
  'board-of-supervisors': ['applies_to', 'eligibility'],
  'county-sheriff': ['applies_to', 'eligibility'],
  'county-district-attorney': ['applies_to', 'eligibility'],
  'county-assessor': ['applies_to', 'eligibility', 'term_years'],
  'county-clerk': ['applies_to', 'eligibility', 'term_years'],
  'county-auditor': ['applies_to', 'eligibility', 'term_years'],
  'county-treasurer': ['applies_to', 'eligibility', 'term_years'],
  'county-tax-collector': ['applies_to', 'eligibility', 'term_years'],
  'county-recorder': ['applies_to', 'eligibility', 'term_years'],
  'county-public-administrator': ['applies_to', 'eligibility', 'term_years'],
  'county-coroner': ['applies_to', 'eligibility', 'term_years'],
};

/**
 * Fields the statute pass adds to moved entries (D-942: O-D's term start and the statutes'
 * powers); the moved values themselves stay compared.
 */
const STATUTE_PASS_FIELDS: readonly (keyof OfficeEntry)[] = ['powers', 'term_start'];

let units: PilotUnits;
let run: PilotRun;
let dir: string;

type RulesPart = Parameters<typeof composeStateRules>[0]['parts'][number];

/** The ids of the sections `fragmentTemplateForTest` stubbed that no California module exports. */
function stubPart(template: StateTemplate, own: ReadonlySet<string>): RulesPart {
  const ids = (pick: (entry: { schedule: string; track_set: string }) => string) =>
    [
      ...template.legislature,
      template.federal.us_house,
      template.federal.us_senate,
      ...template.party_committee.offices,
      ...template.government_types.flatMap((type) => type.offices),
    ]
      .map(pick)
      .filter((id, i, all) => !own.has(id) && all.indexOf(id) === i);
  return {
    family: 'stubbed sections',
    schedules: ids((e) => e.schedule),
    trackSets: ids((e) => e.track_set),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ca-counties-'));
  const path = join(dir, 'ca.yaml');
  await writeFile(path, text);
  const own = new Set([...caRules.schedules, ...caRules.trackSets, ...caCountiesPart.schedules]);
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: composeStateRules({
      state: 'CA',
      holidays: (year) => caRules.holidays(year),
      base: caBaseRules,
      parts: [caCountiesPart, stubPart(template, own)],
    }),
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function summary(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function office(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map((e) => `${e.election_date} ${e.kind}`);
}

async function countyEntries(path: string): Promise<readonly OfficeEntry[]> {
  const parsed = parseYaml(await readFile(path, 'utf8'), path) as StateTemplate;
  return parsed.government_types.find((type) => type.key === 'county')?.offices ?? [];
}

describe('CA counties family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'counties', { officeTypeIds }, { state: 'CA' })).toEqual({
      ok: true,
    });
  });

  it('the moved entries are unchanged', async () => {
    const single = await countyEntries(SINGLE_FILE);
    const fragment = await countyEntries(FRAGMENT);
    // The superior court judge on the county type is the courts family's extension entry.
    expect(single.filter((e) => e.office_type === 'trial-judge').map((e) => e.key)).toEqual([
      'superior-court-judge',
    ]);
    const moved = single.filter((e) => e.office_type !== 'trial-judge');
    expect([...fragment.map((e) => e.key)].sort()).toEqual(
      [...moved.map((e) => e.key), ...ADDED].sort(),
    );
    for (const entry of moved) {
      const copy = fragment.find((e) => e.key === entry.key);
      const changed = [...(CHANGED[entry.key] ?? []), ...STATUTE_PASS_FIELDS];
      const keep = (e: OfficeEntry | undefined) =>
        Object.fromEntries(
          Object.entries(e ?? {}).filter(
            ([field]) => !changed.includes(field as keyof OfficeEntry),
          ),
        );
      expect(keep(copy), entry.key).toEqual(keep(entry));
      // No moved value is lost: the moved eligibility items come first, and only an entry that
      // applied to every county is narrowed.
      if (changed.includes('eligibility')) {
        expect(copy?.eligibility.slice(0, entry.eligibility.length), entry.key).toEqual(
          entry.eligibility,
        );
        expect(copy?.eligibility.length ?? 0, entry.key).toBeGreaterThan(entry.eligibility.length);
      }
      if (changed.includes('applies_to')) {
        expect(entry.applies_to, entry.key).toBeNull();
        expect(copy?.applies_to?.name_pattern, entry.key).toBe('^(?!Los Angeles County$)');
      }
    }
    const singleTemplate = parseYaml(
      await readFile(SINGLE_FILE, 'utf8'),
      'ca.yaml',
    ) as StateTemplate;
    const fragmentTemplate = parseYaml(await readFile(FRAGMENT, 'utf8'), 'counties.yaml') as Record<
      string,
      unknown
    >;
    expect(fragmentTemplate['county_pay']).toBe(singleTemplate.county_pay);
    const county = singleTemplate.government_types.find((type) => type.key === 'county');
    const fragmentCounty = (
      fragmentTemplate['government_types'] as StateTemplate['government_types']
    )[0];
    expect({ ...fragmentCounty, offices: [] }).toEqual({ ...county, offices: [] });
  });

  it('each saved unit expands to its offices', () => {
    // Colusa County: the general-law officers of Gov. Code § 24009(a) and Cal. Const. art. XI,
    // § 1(b), five supervisors by district (§§ 25000, 25040); no county retirement system.
    expect(summary(COLUSA)).toEqual([
      ['county-assessor', 'Colusa County Assessor', 1, false],
      ['county-row-other', 'Colusa County Auditor', 1, false],
      ['county-clerk', 'Colusa County Clerk', 1, false],
      ['county-row-other', 'Colusa County Coroner', 1, false],
      ['district-attorney', 'Colusa County District Attorney', 1, false],
      ['county-row-other', 'Colusa County Public Administrator', 1, false],
      ['county-row-other', 'Colusa County Recorder', 1, false],
      ['sheriff', 'Colusa County Sheriff', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 1', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 2', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 3', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 4', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 5', 1, false],
      ['county-row-other', 'Colusa County Tax Collector', 1, false],
      ['county-treasurer', 'Colusa County Treasurer', 1, false],
    ]);
    // Los Angeles County: its charter's elective officers (art. IV, § 12) and County Executive
    // (art. III-B, § 11.2), five supervisors, and the member-elected trustees of its 1937 Act
    // retirement system, a placeholder (the seat count follows the section its board adopted).
    expect(summary(LOS_ANGELES)).toEqual([
      ['county-assessor', 'Los Angeles County Assessor', 1, false],
      ['pension-board', 'Los Angeles County Board of Retirement, member-elected trustees', 1, true],
      ['district-attorney', 'Los Angeles County District Attorney', 1, false],
      ['county-executive', 'Los Angeles County Executive', 1, false],
      ['sheriff', 'Los Angeles County Sheriff', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 1', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 2', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 3', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 4', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 5', 1, false],
    ]);
  });

  it('a by-district county board gets one seat per district', () => {
    const supervisors = officesOf(run, COLUSA).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(supervisors.map((o) => [o.seats, o.district_key])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [1, `parent_fallback:${COLUSA}:district-${String(n)}`]),
    );
  });

  it('county officers carry the registered-voter rule', () => {
    const assessor = office('Colusa County Assessor');
    expect(assessor.eligibility?.map((e) => [e.kind, e.value, e.source_url])).toEqual([
      [
        'registered_voter',
        'registered voter of the county when nomination papers are issued',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=24001',
      ],
      [
        'other',
        'holds a valid appraiser certificate issued by the State Board of Equalization',
        'https://www.countyofmodoc.gov/DocumentCenter/View/1396/2026-Candidate-Guidelines-PDF',
      ],
    ]);
    const sheriff = office('Colusa County Sheriff');
    expect(sheriff.eligibility?.map((e) => e.kind)).toEqual(['registered_voter', 'other']);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. County officers at the gubernatorial
    // primary (Elections Code § 1300(b)); general-law sheriffs and district attorneys and the
    // Los Angeles County District Attorney at the presidential primary from 2028 (§ 1300(a), (d);
    // Charter art. IV, § 13); Los Angeles County Sheriff on the gubernatorial cycle (Charter
    // art. IV, § 13: 2026 and 2030); the County Executive at the 2028 presidential primary
    // (§ 8140) and general (Charter art. III-B, § 11.2).
    expect(dates('Colusa County Assessor')).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    expect(dates('Colusa County Sheriff')).toEqual(['2028-03-07 primary', '2028-11-07 general']);
    expect(dates('Los Angeles County District Attorney')).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    expect(dates('Los Angeles County Sheriff')).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    expect(dates('Los Angeles County Executive')).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    // The supervisors' years differ by county and the trustees' elections are the system's.
    expect(dates('Colusa County Supervisor, District 1')).toEqual([]);
    expect(dates('Los Angeles County Board of Retirement, member-elected trustees')).toEqual([]);
  });

  it('the County Executive files in the local nonpartisan window', () => {
    const primary = electionsOf(run, office('Los Angeles County Executive').slug).find(
      (e) => e.kind === 'primary',
    );
    expect(tracksOf(run, primary?.source_key ?? '').map((t) => t.track)).toEqual([
      'nonpartisan',
      'write_in',
    ]);
  });
});

const MERGED = join(repoRoot(), 'data', 'templates', 'ca');
const LEGINFO = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml';
const CHARTER = 'https://file.lacounty.gov/SDSInter/bos/supdocs/193728.pdf';

describe('California statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: caRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntry(key: string): OfficeEntry {
    const county = merged.template.template.government_types.find((type) => type.key === 'county');
    const entry = county?.offices.find((e) => e.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function powersOf(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return merged.expand.officePowers.filter((p) => p.office_key === found.slug);
  }

  it('statute powers carry their quotes', () => {
    // Each office's rows, by hand from the statute each power cites: [entry key, power id,
    // relevance, source].
    const gov = (section: string) => `${LEGINFO}?lawCode=GOV&sectionNum=${section}`;
    const board = 'board-of-supervisors';
    const expected: Record<string, readonly (readonly [string, string, number, string])[]> = {
      'Colusa County Supervisor, District 1': [
        [board, 'zoning-land-use', 3, gov('65850')],
        [board, 'building-energy-codes', 2, `${LEGINFO}?lawCode=HSC&sectionNum=17958.5`],
        [board, 'tax-abatements', 3, gov('53083')],
        [board, 'local-wage-labor-standards', 3, `${LEGINFO}?lawCode=LAB&sectionNum=1205`],
        [board, 'police-jail-budget', 3, gov('25303')],
        [board, 'public-health-programs', 3, `${LEGINFO}?lawCode=WIC&sectionNum=17001`],
        [board, 'local-transport-funding', 2, `${LEGINFO}?lawCode=SHC&sectionNum=941`],
        [board, 'property-tax-levy', 2, `${LEGINFO}?lawCode=RTC&sectionNum=2151`],
        [board, 'public-employee-bargaining', 3, gov('25300')],
        [
          board,
          'assessment-appeals',
          2,
          `${LEGINFO}?lawCode=CONS&sectionNum=SEC.%2016.&article=XIII`,
        ],
        [board, 'public-fund-investment', 2, gov('53607')],
        [board, 'local-campaign-finance', 3, gov('85702.5')],
      ],
      'Colusa County Sheriff': [['county-sheriff', 'jail-and-patrol', 3, gov('26605')]],
      'Colusa County District Attorney': [
        ['county-district-attorney', 'charging-decisions', 3, gov('26500')],
      ],
      'Colusa County Assessor': [
        ['county-assessor', 'property-assessment', 3, `${LEGINFO}?lawCode=RTC&sectionNum=405`],
      ],
      'Colusa County Clerk': [['county-clerk', 'election-administration', 2, gov('26802')]],
      'Colusa County Treasurer': [
        ['county-treasurer', 'public-fund-investment', 2, gov('27000.1')],
      ],
      'Los Angeles County Executive': [
        ['los-angeles-county-executive', 'public-employee-bargaining', 2, CHARTER],
        ['los-angeles-county-executive', 'police-jail-budget', 2, CHARTER],
      ],
    };
    const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
      String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
    for (const [title, rows] of Object.entries(expected)) {
      const powers = powersOf(title);
      // The stage's rows come sorted by their source key, so both sides are compared by power.
      expect(
        powers.map((p) => [p.power_id, p.relevance, p.source_url]).sort(byPower),
        title,
      ).toEqual(rows.map(([, power, relevance, url]) => [power, relevance, url]).sort(byPower));
      // Each row carries the template's own quote and source for that power.
      for (const [key, power] of rows) {
        const cited = countyEntry(key).powers.find((p) => p.power === power);
        const row = powers.find((p) => p.power_id === power);
        expect(cited, `${title} ${power}`).toBeDefined();
        expect([row?.quote, row?.source_url], `${title} ${power}`).toEqual([
          cited?.quote,
          cited?.source_url,
        ]);
      }
    }
    // Two quotes as the sections read them (Gov. Code § 26605; Charter art. III-B, § 11.16).
    expect(powersOf('Los Angeles County Sheriff')[0]?.quote).toBe(
      'the sheriff shall take charge of and be the sole and exclusive authority to keep the county jail and the prisoners in it',
    );
    expect(
      powersOf('Los Angeles County Executive').find(
        (p) => p.power_id === 'public-employee-bargaining',
      )?.quote,
    ).toBe(
      'Section 11.16. The County Executive or their designee shall be the sole representative of the public employer and shall have the duty to negotiate as such representative as required by federal or State law or County ordinance.',
    );
    // Every supervisor carries the board's list, Los Angeles County's included.
    expect(
      powersOf('Los Angeles County Supervisor, District 3')
        .map((p) => p.power_id)
        .sort(),
    ).toEqual(expected['Colusa County Supervisor, District 1']?.map(([, power]) => power).sort());
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The clerk's statute list replaces both national defaults: no section read gives the county
    // clerk a power to set election rules or enforce campaign finance law, so that one is gone.
    expect(powersOf('Colusa County Clerk').map((p) => [p.power_id, p.quote === null])).toEqual([
      ['election-administration', false],
    ]);
    // Each remaining county row officer of a type with no national default carries its own
    // statutory power row, quoted from the Government or Probate Code.
    const rowOfficerPowers: readonly [
      title: string,
      power: string,
      relevance: number,
      quote: string,
      url: string,
    ][] = [
      [
        'Colusa County Auditor',
        'public-fund-investment',
        2,
        'The auditor shall examine and settle the accounts of any persons indebted to the county or holding money payable into the county treasury, and shall certify the amount to the treasurer.',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=26900',
      ],
      [
        'Colusa County Recorder',
        'zoning-land-use',
        1,
        'The county recorder shall not refuse to record any instrument, paper, or notice that is authorized or required by statute, court order, or local ordinance that relates to the recordation of any instrument, paper, or notice that relates to real property',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=27201',
      ],
      [
        'Colusa County Coroner',
        'public-health-programs',
        2,
        'It shall be the duty of the coroner to inquire into and determine the circumstances, manner, and cause of all violent, sudden, or unusual deaths; unattended deaths;',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=27491',
      ],
      [
        'Colusa County Tax Collector',
        'property-tax-levy',
        2,
        'The tax-collector is ex officio license-collector, and as license-collector shall collect all county licenses and perform the duties prescribed by law and by the ordinances of the board of supervisors.',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=27400',
      ],
      [
        'Colusa County Public Administrator',
        'public-fund-investment',
        1,
        'If no personal representative has been appointed, the public administrator of a county shall take prompt possession or control of property of a decedent in the county that is deemed by the public administrator to be subject to loss, injury, waste, or misappropriation',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=PROB&sectionNum=7601',
      ],
    ];
    for (const [title, power, relevance, quote, url] of rowOfficerPowers) {
      expect(
        powersOf(title).map((p) => [p.power_id, p.relevance, p.quote, p.source_url]),
        title,
      ).toEqual([[power, relevance, quote, url]]);
    }
    // A placeholder office has no power rows, whatever its type's defaults.
    expect(powersOf('Los Angeles County Board of Retirement, member-elected trustees')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Charter art. III-B, § 11.2: "whose term shall begin at noon on the first Monday in December
    // after their election".
    const rule = countyEntry('los-angeles-county-executive').term_start?.value;
    expect(rule).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    });
    expect(rule === undefined ? null : termStartDate(rule, 2028)).toBe('2028-12-04');
    expect(rule === undefined ? null : termStartDate(rule, 2032)).toBe('2032-12-06');
    // Gov. Code § 24200 sets county officers to noon on the first Monday after January 1
    // succeeding their election (on or after January 2: 2027-01-04 and 2029-01-08).
    const firstMondayAfterJan1 = {
      kind: 'on_or_after' as const,
      month: 1,
      from_day: 2,
      weekday: 'mon' as const,
      year_offset: 1,
    };
    for (const key of [
      'board-of-supervisors',
      'county-sheriff',
      'county-district-attorney',
      'county-assessor',
      'county-clerk',
      'county-auditor',
      'county-treasurer',
      'county-tax-collector',
      'county-recorder',
      'county-public-administrator',
      'county-coroner',
    ]) {
      const start = countyEntry(key).term_start;
      expect(start?.value, key).toEqual(firstMondayAfterJan1);
      expect(start?.citation, key).toBe('Cal. Government Code § 24200');
      expect(termStartDate(start?.value ?? firstMondayAfterJan1, 2026), key).toBe('2027-01-04');
      expect(termStartDate(start?.value ?? firstMondayAfterJan1, 2028), key).toBe('2029-01-08');
    }
  });
});
