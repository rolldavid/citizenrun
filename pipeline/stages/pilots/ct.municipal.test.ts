// Connecticut's municipal family (D-950): the fragment `data/templates/ct/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part on Connecticut's
// legal holidays, over saved units: Hartford and Waterbury (charters cited), New Britain (a city on
// the placeholder), Litchfield borough (a borough inside a town), Andover and Glastonbury (towns on
// the defaults, under and over 10,000) and Union (the May town). Every expected value below is
// written by hand from the fragment, its cited sections and the saved listing rows, never computed
// by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { ctMunicipalPart } from '@citizenrun/rules/states/ct/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'municipal');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'ct',
  'municipal',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const HARTFORD = 'census:161441'; // population 122,129
const WATERBURY = 'census:101696'; // population 115,908
const NEW_BRITAIN = 'census:161442'; // population 75,871; its charter is not read
const LITCHFIELD_BOROUGH = 'census:101692'; // population 1,211; inside Litchfield town
const ANDOVER = 'census:161508'; // population 3,177
const GLASTONBURY = 'census:161468'; // population 35,553
const UNION = 'census:161512'; // population 805; elects on the first Monday of May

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
    schedules: [...schedules].filter((id) => !ctMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !ctMunicipalPart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctMunicipalPart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ct-municipal-'));
  const templatePath = join(dir, 'ct.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

// The November municipal elections in the window (400 days before 2026-12-15 to 1,095 after):
// 2027-11-02 with its primary moved to 2027-09-14 (§ 9-376(a)(2)), and 2029-11-06 with its primary
// on the fifty-sixth day before, 2029-09-11.
const NOVEMBER = [
  '2027-09-14 primary democratic',
  '2027-09-14 primary republican',
  '2027-11-02 general',
  '2029-09-11 primary democratic',
  '2029-09-11 primary republican',
  '2029-11-06 general',
];
// The quadrennial charter offices of Hartford and Waterbury: 2027 only.
const NOVEMBER_2027 = NOVEMBER.slice(0, 3);
// The May elections: 2027-05-03 and 2029-05-07, each with its primary 56 days before.
const MAY = [
  '2027-03-08 primary democratic',
  '2027-03-08 primary republican',
  '2027-05-03 general',
  '2029-03-12 primary democratic',
  '2029-03-12 primary republican',
  '2029-05-07 general',
];
// The registrars at the state election: 2026-11-03 (with the 2026-08-11 primary) and 2028-11-07
// (with the 2028-08-08 primary).
const REGISTRARS = [
  '2026-08-11 primary democratic',
  '2026-08-11 primary republican',
  '2026-11-03 general',
  '2028-08-08 primary democratic',
  '2028-08-08 primary republican',
  '2028-11-07 general',
];

describe('Connecticut municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'CT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CT',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml') as {
      government_types: { key: string; kind: string }[];
    };
    // No county type: Connecticut has no county government (Conn. Gen. Stat. § 6-2a).
    expect(own.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...ctMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...ctMunicipalPart.trackSets].sort(),
    );
  });

  it('a town gets its defaults', () => {
    // §§ 9-188 (a first selectman and two other selectmen under 10,000), 9-189(a) (clerk; Andover
    // had no collector or treasurer on 2021-2025 ballots so those two are excluded), 9-199(a)
    // (three assessment appeals members for four years), 9-190 and 9-190a (two registrars for two
    // years); § 9-187(a)'s two-year default term.
    expect(rows(ANDOVER)).toEqual([
      ['Board of assessment appeals member, Andover town', 'township-officer', 3, 4, false],
      ['Board of finance member, Andover town', 'township-officer', 6, 6, false],
      ['First selectman, Andover town', 'township-board', 1, 2, false],
      ['Planning and zoning commission member, Andover town', 'township-officer', 5, null, false],
      ['Registrar of voters, Andover town', 'township-officer', 2, 2, false],
      ['Selectman, Andover town', 'township-board', 2, 2, false],
      ['Town clerk, Andover town', 'township-officer', 1, null, false],
      ['Zoning board of appeals member, Andover town', 'township-officer', 5, null, false],
    ]);
  });

  it('a town of 10,000 or more has no default count of other selectmen', () => {
    // § 9-188: "not more than six other selectmen", a number each town sets; Glastonbury elects
    // neither first selectman, clerk, collector, nor treasurer on 2021-2025 ballots.
    expect(rows(GLASTONBURY).map((r) => r[0])).toEqual([
      'Board of assessment appeals member, Glastonbury town',
      'Board of finance member, Glastonbury town',
      'Police and fire commission member, Glastonbury town',
      'Registrar of voters, Glastonbury town',
      'Town council member, Glastonbury town',
      'Zoning board of appeals member, Glastonbury town',
    ]);
    const council = officeTitled(GLASTONBURY, 'Town council member, Glastonbury town');
    expect(council.office_type_id).toBe('city-council');
    expect(council.placeholder).toBe(false);
    expect(council.seat_count_known).toBe(false);
  });

  it('models all 78 previously uncovered town governing boards and all 245 elected town/city boards', () => {
    const townType = fragment.template.government_types.find((t) => t.key === 'town');
    const cityType = fragment.template.government_types.find((t) => t.key === 'city');
    const townOffices = townType?.offices ?? [];
    const cityOffices = cityType?.offices ?? [];

    const councilKeys = townOffices.find((o) => o.key === 'town-council')?.applies_to?.unit_keys;
    const largeSelKeys = townOffices.find((o) => o.key === 'town-selectmen-large')?.applies_to
      ?.unit_keys;
    expect(councilKeys).toHaveLength(43);
    expect(largeSelKeys).toHaveLength(40);
    // 43 council towns + 40 large selectmen towns with 5 towns electing both = 78 unique towns.
    const union78 = new Set([...(councilKeys ?? []), ...(largeSelKeys ?? [])]);
    expect(union78.size).toBe(78);
    // Prospect elects a town council rather than selectmen.
    expect(
      townOffices.find((o) => o.key === 'town-selectmen')?.applies_to?.exclude_unit_keys,
    ).toEqual(['census:124058']);

    // Count all 245 newly created elected town/city boards (4 city P&Z + 88 town P&Z + 91 ZBA +
    // 35 library + 19 police/fire + 5 sewer/water + Monroe 2-seat constables + Pomfret constables
    // and finance).
    const countByPrefix = (list: readonly OfficeEntry[], prefix: string) =>
      list
        .filter((o) => o.key.startsWith(prefix))
        .reduce((sum, o) => sum + (o.applies_to?.unit_keys?.length ?? 0), 0);
    expect(countByPrefix(cityOffices, 'city-planning-and-zoning-')).toBe(4);
    expect(countByPrefix(townOffices, 'town-planning-and-zoning-')).toBe(88);
    expect(countByPrefix(townOffices, 'town-zoning-board-of-appeals-')).toBe(91);
    expect(countByPrefix(townOffices, 'town-library-board-')).toBe(35);
    expect(countByPrefix(townOffices, 'town-police-fire-commission-')).toBe(18);
    expect(countByPrefix(townOffices, 'town-police-commission-')).toBe(1);
    expect(countByPrefix(townOffices, 'town-fire-commission-')).toBe(1);
    expect(countByPrefix(townOffices, 'town-sewer-water-commission-')).toBe(5);
    expect(townOffices.find((o) => o.key === 'town-constables-2')?.applies_to?.unit_keys).toEqual([
      'census:189779',
    ]);
    expect(townOffices.find((o) => o.key === 'town-constables')?.applies_to?.unit_keys).toContain(
      'census:207643',
    );
    expect(
      townOffices.find((o) => o.key === 'town-board-of-finance')?.applies_to?.unit_keys,
    ).toContain('census:207643');
  });

  it('a cited charter town takes its own entries, and none of the default', () => {
    // Hartford Charter ch. III, §§ 2, 4 and 5: the mayor, nine council members at large, the
    // treasurer and seven constables for four years; the registrars of § 9-190. No placeholder.
    expect(rows(HARTFORD)).toEqual([
      ['City treasurer, Hartford city', 'city-officer', 1, 4, false],
      ['Constable, Hartford city', 'city-officer', 7, 4, false],
      ['Court of Common Council member, Hartford city', 'city-council', 9, 4, false],
      ['Mayor, Hartford city', 'mayor', 1, 4, false],
      ['Registrar of voters, Hartford city', 'city-officer', 2, 2, false],
    ]);
  });

  it("Waterbury's aldermen sit three to a district", () => {
    // Waterbury Charter § 3A-1(b): fifteen aldermen, three from each of five districts; § 2B-2:
    // the mayor and town clerk for four years, the city clerk and sheriff for two, the registrars
    // for four years from 2016.
    const aldermen = officesOf(run, WATERBURY).filter((o) => o.office_type_id === 'city-council');
    expect(aldermen.map((o) => [o.title, o.seats]).sort()).toEqual([
      ['Board of Aldermen member, Waterbury city District 1', 3],
      ['Board of Aldermen member, Waterbury city District 2', 3],
      ['Board of Aldermen member, Waterbury city District 3', 3],
      ['Board of Aldermen member, Waterbury city District 4', 3],
      ['Board of Aldermen member, Waterbury city District 5', 3],
    ]);
    expect(
      rows(WATERBURY)
        .filter((r) => r[1] !== 'city-council')
        .map((r) => [r[0], r[2], r[3]]),
    ).toEqual([
      ['City clerk, Waterbury city', 1, 2],
      ['City sheriff, Waterbury city', 1, 2],
      ['Mayor, Waterbury city', 1, 4],
      ['Registrar of voters, Waterbury city', 2, 4],
      ['Town clerk, Waterbury city', 1, 4],
    ]);
  });

  it('a city whose charter is not read gets the legislative body placeholder', () => {
    // New Britain: the registrars of § 9-190 and the placeholder office of the
    // city-legislative-body entry (PIPE-expand step 2): one seat, no act-on value.
    expect(rows(NEW_BRITAIN)).toEqual([
      ['Legislative body, New Britain city', 'city-council', 1, null, true],
      ['Registrar of voters, New Britain city', 'city-officer', 2, 2, false],
    ]);
    const body = officeTitled(NEW_BRITAIN, 'Legislative body, New Britain city');
    expect(body.filing_fee_cents).toBeNull();
    expect(body.signatures_required).toBeNull();
  });

  it('a borough inside a town gets its own body only', () => {
    // Litchfield borough lies inside Litchfield town, whose registrars serve it.
    expect(rows(LITCHFIELD_BOROUGH)).toEqual([
      ['Legislative body, Litchfield borough', 'city-council', 1, null, true],
    ]);
  });

  it('a May town is on the May schedule', () => {
    // Union's town clerk warned the May 5, 2025 election of its first selectman, selectmen, town
    // clerk, treasurer, tax collector and assessment appeals board; its registrars stay on the
    // state election (§ 9-164f).
    expect(rows(UNION).map((r) => r[0])).toEqual([
      'Board of assessment appeals member, Union town',
      'Board of finance member, Union town',
      'Collector of taxes, Union town',
      'Constable, Union town',
      'First selectman, Union town',
      'Registrar of voters, Union town',
      'Selectman, Union town',
      'Town clerk, Union town',
      'Town treasurer, Union town',
    ]);
    expect(dates(officeTitled(UNION, 'First selectman, Union town').slug)).toEqual(MAY);
    expect(dates(officeTitled(UNION, 'Registrar of voters, Union town').slug)).toEqual(REGISTRARS);
  });

  it('keeps each town duty on the cited office in November and May towns', () => {
    for (const key of [ANDOVER, UNION]) {
      const rows = officesOf(run, key)
        .filter((office) => office.office_type_id === 'township-officer')
        .map((office) => {
          const powers = run.expand.officePowers.filter((p) => p.office_key === office.slug);
          for (const p of powers) {
            expect(p.quote).toBeTruthy();
            if (p.power_id === 'public-fund-investment') {
              expect(p.quote).toContain('upon approval by the budget-making authority');
            }
          }
          return [
            office.title.split(',')[0],
            powers.map((p) => [p.power_id, p.relevance, p.source_url?.split('/').at(-1)]).sort(),
          ];
        });
      expect(Object.fromEntries(rows)).toEqual({
        'Board of assessment appeals member': [['assessment-appeals', 3, 'chap_203.htm']],
        'Board of finance member': [['property-tax-levy', 2, 'chap_106.htm']],
        ...(key === UNION
          ? {
              'Collector of taxes': [['property-tax-levy', 1, 'chap_204.htm']],
              Constable: [],
              'Town treasurer': [['public-fund-investment', 2, 'chap_112.htm']],
            }
          : {}),
        ...(key === ANDOVER
          ? {
              'Planning and zoning commission member': [['zoning-land-use', 3, 'chap_124.htm']],
              'Zoning board of appeals member': [['zoning-land-use', 2, 'chap_124.htm']],
            }
          : {}),
        'Registrar of voters': [
          ['election-administration', 3, 'chap_146.htm'],
          ['poll-worker-appointments', 3, 'chap_146.htm'],
        ],
        'Town clerk': [['election-administration', 1, 'chap_146.htm']],
      });
    }
  });

  it('elections follow the schedules', () => {
    expect(dates(officeTitled(ANDOVER, 'First selectman, Andover town').slug)).toEqual(NOVEMBER);
    expect(dates(officeTitled(ANDOVER, 'Registrar of voters, Andover town').slug)).toEqual(
      REGISTRARS,
    );
    // Four-year terms with each town's own rotation: no year is written.
    expect(
      dates(officeTitled(ANDOVER, 'Board of assessment appeals member, Andover town').slug),
    ).toEqual([]);
    expect(dates(officeTitled(HARTFORD, 'Mayor, Hartford city').slug)).toEqual(NOVEMBER_2027);
    expect(dates(officeTitled(WATERBURY, 'City clerk, Waterbury city').slug)).toEqual(NOVEMBER);
    // Waterbury's registrars every four years from 2016: 2028 only in the window.
    expect(dates(officeTitled(WATERBURY, 'Registrar of voters, Waterbury city').slug)).toEqual(
      REGISTRARS.slice(3),
    );
  });

  it('a primary carries the primary petition, a general the nominating petition and write-in', () => {
    // 2027: the primary petition by 4 p.m. on the thirty-fourth day before the September 14
    // primary, Wednesday, August 11 (§ 9-405(a)(1)); the nominating petition by 4 p.m. on the
    // ninetieth day before November 2, Wednesday, August 4 (§ 9-453i(a)); the write-in from
    // August 4 to 4 p.m. on Monday, October 4, the fourteenth day before early voting starts on
    // October 18 (§§ 9-373a, 9-163aa).
    const slug = officeTitled(ANDOVER, 'First selectman, Andover town').slug;
    const primary = electionsOf(run, slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2027-09-14',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-08-11', '2027-08-11', '16:00']]);
    const general = electionsOf(run, slug).find(
      (e) => e.kind === 'general' && e.election_date === '2027-11-02',
    );
    const [nominating] = tracksOf(run, general?.source_key ?? '');
    expect(nominating?.petition_opens).toBe('2027-01-04');
    expect(nominating?.field_meta.petition_opens?.source_url).toBe(
      'https://www.cga.ct.gov/current/pub/chap_153.htm',
    );
    expect(nominating?.where_to_file).toContain('97th day');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', null, '2027-08-04', '2027-08-04', '16:00'],
      ['write_in', '2027-08-04', null, '2027-10-04', '16:00'],
    ]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check: every city and town unit of stage 1 matches an
    // entry of its government type (the placeholder entry included).
    const text = await readFile(join(FIXTURE, 'units.ndjson'), 'utf8');
    const units = text
      .split('\n')
      .filter((line) => line !== '')
      .map(
        (line) =>
          JSON.parse(line) as {
            key: string;
            kind: string;
            name: string;
            POPULATION: number | null;
          },
      );
    const counts = { city: 0, township: 0 };
    const uncovered: string[] = [];
    for (const unit of units) {
      const kind = unit.kind as 'city' | 'township';
      counts[kind] += 1;
      const type = fragment.template.government_types.find((t) => t.kind === kind);
      const offices = type?.offices ?? [];
      if (
        !offices.some((entry, j) =>
          appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
        )
      ) {
        uncovered.push(unit.key);
      }
    }
    expect(counts).toEqual({ city: 30, township: 149 });
    expect(uncovered).toEqual([]);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from statute.
    for (const name of [
      '2021-may.fixtures.ts',
      '2021-municipal.fixtures.ts',
      '2022-registrars.fixtures.ts',
      '2023-may.fixtures.ts',
      '2023-municipal.fixtures.ts',
      '2024-registrars.fixtures.ts',
      '2025-may.fixtures.ts',
      '2025-municipal.fixtures.ts',
      '2026-registrars.fixtures.ts',
      '2027-may.fixtures.ts',
    ]) {
      const fixtureText = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(fixtureText, name).not.toContain('2028-01-03');
      expect(fixtureText, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the powers of the mayors, councils, selectmen and town officers are quoted from the
// General Statutes (`cga.ct.gov`) and from the Hartford and Waterbury charters on the cities' own
// hosts, and the term starts from § 9-187a and the two charters. Every expected value below is
// written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ct');
const HARTFORD_CHARTER =
  'https://www.hartfordct.gov/files/assets/public/v/1/town-clerk/town-clerk-documents/hartford-charter.07.elector-approval-of-charter.8-november-2022.annotated-with-footnotes-003.pdf';
const WATERBURY_CHARTER =
  'https://waterburyct.org/filestorage/103431/106697/106738/2025_Charter.pdf';
const CHAP = (chapter: string) => `https://www.cga.ct.gov/current/pub/chap_${chapter}.htm`;

type Cited = [power: string, relevance: number, source: string, citation: string];
type PowerRow = [string, number];

/** Rows in the expansion's order: by power id. */
function byPower<T extends readonly [string, ...unknown[]]>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

const H_LEGISLATIVE =
  "the Council holds the City's legislative power, Hartford Charter ch. IV, § 1";
const W_LEGISLATIVE =
  "the Board of Aldermen holds the City's legislative power, Waterbury Charter § 3A-1(a)";

// The board of selectmen provides the polling rooms and tabulators (§ 9-240) and, where the
// legislative body is the town meeting, makes a bargaining agreement binding by its majority
// (§ 7-474(b)); the first selectman, the chief executive officer (§ 7-12a), bargains for the town
// (§ 7-474(a)).
const SELECTMEN: Cited[] = [
  ['election-administration', 2, CHAP('147'), 'Conn. Gen. Stat. § 9-240'],
  ['public-employee-bargaining', 2, CHAP('113'), 'Conn. Gen. Stat. § 7-474(b)'],
];
const FIRST_SELECTMAN: Cited[] = [
  ['election-administration', 2, CHAP('147'), 'Conn. Gen. Stat. § 9-240'],
  [
    'public-employee-bargaining',
    2,
    CHAP('113'),
    'Conn. Gen. Stat. § 7-474(a); the first selectman is the chief executive officer, § 7-12a',
  ],
];
// The treasurer invests with the budget-making authority's approval (§ 7-400); the board of
// assessment appeals may reduce assessments (§ 12-113); a town's clerk provides the provisional
// ballot packets (§ 9-232j) and Waterbury's prepares and prints the absentee ballots (§ 9-135b(a));
// a town's registrars prepare the special election lists (§ 9-172b(a)), a city's complete the
// registry list (§ 9-35(a)), and both appoint the moderators (§ 9-229(a)).
const TREASURER: Cited[] = [
  [
    'public-fund-investment',
    2,
    CHAP('112'),
    'Conn. Gen. Stat. § 7-400, budget approval and authorized investments, towns under § 7-359',
  ],
];
const ASSESSMENT_APPEALS: Cited[] = [
  [
    'assessment-appeals',
    3,
    CHAP('203'),
    'Conn. Gen. Stat. § 12-113, assessment reductions subject to statutory procedures',
  ],
];
const CLERK: Cited[] = [
  ['election-administration', 2, CHAP('145'), 'Conn. Gen. Stat. § 9-135b(a)'],
];
const TOWN_CLERK_POWERS: Cited[] = [
  [
    'election-administration',
    1,
    CHAP('146'),
    'Conn. Gen. Stat. § 9-232j, provisional ballots at federal elections',
  ],
];
const REGISTRAR_POWERS: Cited[] = [
  ['election-administration', 2, CHAP('143'), 'Conn. Gen. Stat. § 9-35(a)'],
  ['poll-worker-appointments', 3, CHAP('146'), 'Conn. Gen. Stat. § 9-229(a)'],
];
const TOWN_REGISTRAR_POWERS: Cited[] = [
  [
    'election-administration',
    3,
    CHAP('146'),
    'Conn. Gen. Stat. § 9-172b(a), special election or referendum voter lists',
  ],
  [
    'poll-worker-appointments',
    3,
    CHAP('146'),
    'Conn. Gen. Stat. § 9-229(a), appointment of moderators',
  ],
];

const PLANNING_ZONING_POWERS: Cited[] = [
  ['zoning-land-use', 3, CHAP('124'), 'Conn. Gen. Stat. § 8-1(a)'],
];
const ZBA_POWERS: Cited[] = [['zoning-land-use', 2, CHAP('124'), 'Conn. Gen. Stat. § 8-5(a)']];
const CT_TOWN_BOARD_KEYS = {
  cityPz: [8, 9, 10, 15].map((n) => `city-planning-and-zoning-${String(n)}`),
  townPz: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `town-planning-and-zoning-${String(n)}`),
  zba: [4, 5, 6, 7, 10, 12].map((n) => `town-zoning-board-of-appeals-${String(n)}`),
  library: [5, 6, 7, 9, 10, 11, 13].map((n) => `town-library-board-${String(n)}`),
  policeFire: [
    ...[3, 5, 6, 7, 9, 10].map((n) => `town-police-fire-commission-${String(n)}`),
    'town-police-commission-6',
    'town-fire-commission-6',
  ],
  sewerWater: [5, 6, 7].map((n) => `town-sewer-water-commission-${String(n)}`),
};

const CITED: Record<string, Cited[]> = {
  'hartford-mayor': [
    ['police-jail-budget', 2, HARTFORD_CHARTER, 'Hartford Charter ch. X, § 4(D)(1)'],
    ['property-tax-levy', 2, HARTFORD_CHARTER, 'Hartford Charter ch. X, § 3(f)'],
    [
      'public-employee-bargaining',
      2,
      CHAP('113'),
      'Conn. Gen. Stat. § 7-474(a); the Mayor is the chief executive officer, Hartford Charter ch. V, § 1',
    ],
  ],
  'hartford-council': [
    ['zoning-land-use', 2, HARTFORD_CHARTER, 'Hartford Charter ch. IV, § 2(l)'],
    ['rent-tenant-rules', 1, CHAP('098'), `Conn. Gen. Stat. § 7-148b(b); ${H_LEGISLATIVE}`],
    ['tax-abatements', 2, CHAP('203'), `Conn. Gen. Stat. § 12-65b(a)(1); ${H_LEGISLATIVE}`],
    ['police-jail-budget', 2, HARTFORD_CHARTER, 'Hartford Charter ch. IV, § 2(c)'],
    ['property-tax-levy', 2, HARTFORD_CHARTER, 'Hartford Charter ch. X, § 4(C)(2)'],
    ['public-employee-bargaining', 2, HARTFORD_CHARTER, 'Hartford Charter ch. IV, § 2(h)'],
  ],
  'hartford-treasurer': [
    ['public-fund-investment', 2, HARTFORD_CHARTER, 'Hartford Charter ch. VI, § 2(b)(2)'],
    ['pension-investment', 2, HARTFORD_CHARTER, 'Hartford Charter ch. VI, § 2(d)'],
  ],
  'hartford-constables': [],
  'waterbury-mayor': [
    ['police-jail-budget', 2, WATERBURY_CHARTER, 'Waterbury Charter §§ 3B-6(d), 9B-4(c)'],
    ['property-tax-levy', 2, WATERBURY_CHARTER, 'Waterbury Charter § 9B-3(c)'],
    [
      'public-employee-bargaining',
      2,
      CHAP('113'),
      'Conn. Gen. Stat. § 7-474(a); the Mayor is the chief executive officer, Waterbury Charter § 1B-2',
    ],
  ],
  'waterbury-town-clerk': CLERK,
  'waterbury-city-clerk': TOWN_CLERK_POWERS,
  'waterbury-city-sheriff': [],
  'waterbury-aldermen': [
    ['zoning-land-use', 2, WATERBURY_CHARTER, 'Waterbury Charter § 6C-4(f)'],
    ['rent-tenant-rules', 1, CHAP('098'), `Conn. Gen. Stat. § 7-148b(b); ${W_LEGISLATIVE}`],
    ['tax-abatements', 2, CHAP('203'), `Conn. Gen. Stat. § 12-65b(a)(1); ${W_LEGISLATIVE}`],
    ['police-jail-budget', 2, WATERBURY_CHARTER, 'Waterbury Charter § 3A-2(c)(1)'],
    ['property-tax-levy', 2, WATERBURY_CHARTER, 'Waterbury Charter § 9B-4(a)'],
    ['public-employee-bargaining', 2, WATERBURY_CHARTER, 'Waterbury Charter § 3A-2(f)(1)'],
  ],
  'waterbury-registrars': REGISTRAR_POWERS,
  'city-registrars': REGISTRAR_POWERS,
  'city-legislative-body': [
    ['rent-tenant-rules', 1, CHAP('098'), 'Conn. Gen. Stat. § 7-148b(b)'],
    ['tax-abatements', 2, CHAP('203'), 'Conn. Gen. Stat. § 12-65b(a)(1)'],
  ],
  'town-first-selectman': FIRST_SELECTMAN,
  'town-mayor': [['public-employee-bargaining', 2, CHAP('113'), 'Conn. Gen. Stat. § 7-474(a)']],
  'town-selectmen': SELECTMEN,
  'town-selectmen-large': SELECTMEN,
  'town-council': [
    ['rent-tenant-rules', 1, CHAP('098'), 'Conn. Gen. Stat. § 7-148b(b)'],
    ['tax-abatements', 2, CHAP('203'), 'Conn. Gen. Stat. § 12-65b(a)(1)'],
  ],
  'town-clerk': TOWN_CLERK_POWERS,
  'town-treasurer': TREASURER,
  'town-tax-collector': [['property-tax-levy', 1, CHAP('204'), 'Conn. Gen. Stat. § 12-130(a)']],
  'town-board-of-assessment-appeals': ASSESSMENT_APPEALS,
  'union-first-selectman': FIRST_SELECTMAN,
  'union-selectmen': SELECTMEN,
  'union-clerk': TOWN_CLERK_POWERS,
  'union-treasurer': TREASURER,
  'union-tax-collector': [['property-tax-levy', 1, CHAP('204'), 'Conn. Gen. Stat. § 12-130(a)']],
  'union-board-of-assessment-appeals': ASSESSMENT_APPEALS,
  'town-registrars': TOWN_REGISTRAR_POWERS,
  'town-board-of-finance': [['property-tax-levy', 2, CHAP('106'), 'Conn. Gen. Stat. § 7-344']],
  'union-board-of-finance': [['property-tax-levy', 2, CHAP('106'), 'Conn. Gen. Stat. § 7-344']],
  'town-constables': [],
  'union-constables': [],
  'town-constables-2': [],
  ...Object.fromEntries(CT_TOWN_BOARD_KEYS.cityPz.map((k) => [k, PLANNING_ZONING_POWERS])),
  ...Object.fromEntries(CT_TOWN_BOARD_KEYS.townPz.map((k) => [k, PLANNING_ZONING_POWERS])),
  ...Object.fromEntries(CT_TOWN_BOARD_KEYS.zba.map((k) => [k, ZBA_POWERS])),
  ...Object.fromEntries(CT_TOWN_BOARD_KEYS.library.map((k) => [k, []])),
  ...Object.fromEntries(CT_TOWN_BOARD_KEYS.policeFire.map((k) => [k, []])),
  ...Object.fromEntries(CT_TOWN_BOARD_KEYS.sewerWater.map((k) => [k, []])),
};

describe('Connecticut statute pass, municipal', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: ctRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's municipal entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one municipal entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers.filter((p) => p.office_key === only.slug);
  }

  const pairs = (cited: Cited[]): PowerRow[] =>
    byPower(cited.map(([power, relevance]): PowerRow => [power, relevance]));

  // Each saved unit's office and the entry it comes from.
  const OFFICES: [unit: string, title: string, key: string][] = [
    [HARTFORD, 'Mayor, Hartford city', 'hartford-mayor'],
    [HARTFORD, 'Court of Common Council member, Hartford city', 'hartford-council'],
    [HARTFORD, 'City treasurer, Hartford city', 'hartford-treasurer'],
    [HARTFORD, 'Registrar of voters, Hartford city', 'city-registrars'],
    [WATERBURY, 'Mayor, Waterbury city', 'waterbury-mayor'],
    [WATERBURY, 'Board of Aldermen member, Waterbury city District 2', 'waterbury-aldermen'],
    [WATERBURY, 'Town clerk, Waterbury city', 'waterbury-town-clerk'],
    [WATERBURY, 'Registrar of voters, Waterbury city', 'waterbury-registrars'],
    [NEW_BRITAIN, 'Registrar of voters, New Britain city', 'city-registrars'],
    [ANDOVER, 'First selectman, Andover town', 'town-first-selectman'],
    [ANDOVER, 'Selectman, Andover town', 'town-selectmen'],
    [ANDOVER, 'Town clerk, Andover town', 'town-clerk'],
    [
      ANDOVER,
      'Board of assessment appeals member, Andover town',
      'town-board-of-assessment-appeals',
    ],
    [ANDOVER, 'Registrar of voters, Andover town', 'town-registrars'],
    [GLASTONBURY, 'Registrar of voters, Glastonbury town', 'town-registrars'],
    [UNION, 'First selectman, Union town', 'union-first-selectman'],
    [UNION, 'Selectman, Union town', 'union-selectmen'],
    [UNION, 'Town clerk, Union town', 'union-clerk'],
    [UNION, 'Town treasurer, Union town', 'union-treasurer'],
    [UNION, 'Board of assessment appeals member, Union town', 'union-board-of-assessment-appeals'],
    [UNION, 'Registrar of voters, Union town', 'town-registrars'],
  ];

  it('the merged folder carries this fragment', () => {
    const own = fragment.template.government_types.flatMap((type) => type.offices);
    expect(own.map((entry) => entry.key).sort()).toEqual(Object.keys(CITED).sort());
    for (const entry of own) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    for (const [key, cited] of Object.entries(CITED)) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): Cited => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(cited);
      for (const p of written.powers) {
        expect(p.quote.trim(), `${key} ${p.power}`).not.toBe('');
      }
    }
    for (const [unit, title, key] of OFFICES) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
        title,
      ).toEqual(
        byPower(mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])),
      );
      expect(rows.length, title).toBe(CITED[key]?.length);
    }
    // Quotes word for word: a registrar's appointment of the moderators, the assessment appeals
    // board's reductions, a town clerk's provisional ballots and the Hartford Council's levy.
    expect(
      powersOf(ANDOVER, 'Registrar of voters, Andover town')
        .filter((r) => r.power_id === 'poll-worker-appointments')
        .map((r) => [r.quote, r.source_url]),
    ).toEqual([
      [
        'The registrars of voters in the several towns and, in towns where there are different registrars for different voting districts, the registrars of voters in such districts shall appoint the moderators of regular and special state and municipal elections in their respective towns or districts.',
        CHAP('146'),
      ],
    ]);
    expect(
      powersOf(UNION, 'Board of assessment appeals member, Union town').map((r) => r.quote),
    ).toEqual([
      'The board of assessment appeals may reduce the assessment of any person as reflected on the grand list by reducing the valuation, number, quantity or amount of any item of estate therein, or by deleting any item which ought not to be retained in it, provided any such reduction or deletion shall be recorded in the minutes of the meeting of said board.',
    ]);
    expect(powersOf(ANDOVER, 'Town clerk, Andover town').map((r) => r.quote)).toEqual([
      'the town clerk shall provide a provisional ballot packet to such moderator or moderators.',
    ]);
    expect(
      powersOf(HARTFORD, 'Court of Common Council member, Hartford city')
        .filter((r) => r.power_id === 'property-tax-levy')
        .map((r) => [r.quote, r.source_url]),
    ).toEqual([
      [
        'The Council may, however, decrease the amount of the tax levy for the ensuing fiscal year as proposed by the Mayor in proportion to such decrease in the total of expenditures proposed by the Mayor as it may have determined.',
        HARTFORD_CHARTER,
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A council's list replaces the type's twelve defaults: the municipal powers of § 7-148 and the
    // two charters grant no building code, utility rate, local wage standard or local campaign
    // finance rule a quote could show, and no health program or street funding beyond the budget
    // itself; none is carried. The rent rule falls to 1 (the council creates the fair rent
    // commission, § 7-148b(b)) and abatements to 2 (the Mayor's veto).
    expect([...(defaults.get('city-council') ?? new Map<string, number>())]).toEqual([
      ['zoning-land-use', 3],
      ['rent-tenant-rules', 3],
      ['building-energy-codes', 2],
      ['utility-rates', 2],
      ['tax-abatements', 3],
      ['local-wage-labor-standards', 3],
      ['police-jail-budget', 2],
      ['public-health-programs', 2],
      ['local-transport-funding', 2],
      ['local-campaign-finance', 3],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
    ]);
    const dropped = [
      'building-energy-codes',
      'utility-rates',
      'local-wage-labor-standards',
      'public-health-programs',
      'local-transport-funding',
      'local-campaign-finance',
    ];
    for (const [unit, title, key] of [
      [HARTFORD, 'Court of Common Council member, Hartford city', 'hartford-council'],
      [WATERBURY, 'Board of Aldermen member, Waterbury city District 4', 'waterbury-aldermen'],
    ] as const) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance]),
        title,
      ).toEqual(pairs(CITED[key] ?? []));
      for (const id of dropped) {
        expect(
          rows.some((r) => r.power_id === id),
          `${title} ${id}`,
        ).toBe(false);
      }
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      }
    }
    // A mayor's zoning and rent defaults are not carried (the zoning and fair rent commissions
    // decide); the budget, the levy and bargaining are written.
    expect([...(defaults.get('mayor') ?? new Map<string, number>())]).toEqual([
      ['zoning-land-use', 3],
      ['rent-tenant-rules', 3],
      ['public-employee-bargaining', 2],
    ]);
    for (const [unit, title] of [
      [HARTFORD, 'Mayor, Hartford city'],
      [WATERBURY, 'Mayor, Waterbury city'],
    ] as const) {
      expect(
        powersOf(unit, title).map((r): PowerRow => [r.power_id, r.relevance]),
        title,
      ).toEqual([
        ['police-jail-budget', 2],
        ['property-tax-levy', 2],
        ['public-employee-bargaining', 2],
      ]);
    }
    // A city officer's default investment power is replaced where the entry writes powers (the
    // Hartford treasurer's charter grants, the registrars' and the clerks' election duties) and
    // kept, unquoted, where it writes none (the constables and the city sheriff).
    expect([...(defaults.get('city-officer') ?? new Map<string, number>())]).toEqual([
      ['public-fund-investment', 2],
    ]);
    for (const [unit, title] of [
      [HARTFORD, 'Constable, Hartford city'],
      [WATERBURY, 'City sheriff, Waterbury city'],
    ] as const) {
      expect(
        powersOf(unit, title).map((r) => [r.power_id, r.relevance, r.quote]),
        title,
      ).toEqual([['public-fund-investment', 2, null]]);
    }
    expect(
      powersOf(WATERBURY, 'City clerk, Waterbury city').map((r) => [
        r.power_id,
        r.relevance,
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'election-administration',
        1,
        'the town clerk shall provide a provisional ballot packet to such moderator or moderators.',
        CHAP('146'),
      ],
    ]);
    expect(
      powersOf(HARTFORD, 'Registrar of voters, Hartford city').some(
        (r) => r.power_id === 'public-fund-investment',
      ),
    ).toBe(false);
    // The township types have no defaults: the collector of taxes carries its § 12-130(a) tax
    // collection row; the placeholder legislative body of a city expands with no power rows.
    expect(defaults.get('township-officer')).toBeUndefined();
    expect(
      powersOf(UNION, 'Collector of taxes, Union town').map((r) => [
        r.power_id,
        r.relevance,
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'property-tax-levy',
        1,
        'When any community, authorized to raise money by taxation, lays a tax, it shall appoint a collector thereof; and the selectmen of towns, and the committees of other communities, except as otherwise specially provided by law, shall make out and sign rate bills containing the proportion which each individual is to pay according to the assessment list; and any judge of the Superior Court or any justice of the peace, on their application or that of their successors in office, shall issue a warrant for the collection of any sums due on such rate bills.',
        CHAP('204'),
      ],
    ]);
    expect(powersOf(NEW_BRITAIN, 'Legislative body, New Britain city')).toEqual([]);
  });

  it('terms start as the law says', () => {
    const HARTFORD_TERM = {
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: HARTFORD_CHARTER,
      quote:
        'Commencing on January 1, 2004 and quadrennially thereafter, all Elected Officials shall hold their respective offices for a term of four (4) years',
      citation: 'Hartford Charter ch. III, § 4(a)',
    };
    const waterbury = (quote: string, citation: string) => ({
      value: { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: WATERBURY_CHARTER,
      quote,
      citation,
    });
    const WATERBURY_FOUR = waterbury(
      'Commencing on December 1, 2015, and quadrennially thereafter, the following elected officials shall hold their respective offices for a term of four (4) years: Mayor; and Town Clerk.',
      'Waterbury Charter § 2B-2(b)(1)',
    );
    const WATERBURY_TWO = waterbury(
      'Commencing on December 1, 2005, and biennially thereafter, the following elected officials shall hold their respective offices for a term of two (2) years: City Clerk; City Sheriff; and Fifteen (15) members of the Board of Aldermen.',
      'Waterbury Charter § 2B-2(b)(2)',
    );
    // § 9-187a(3): a November town's clerk serves from the first Monday of January; § 9-187a(1):
    // a May town's officers from the first day of July, unless its charter, a special act or its
    // legislative body sets another day.
    const TOWN_CLERK = {
      value: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      source_url: CHAP('146'),
      quote:
        'in each municipality which holds its municipal election on the Tuesday after the first Monday in November in the odd-numbered years, the term of the town clerk shall be two years from the first Monday of January next succeeding his election, unless otherwise provided by charter or special act.',
      citation: 'Conn. Gen. Stat. § 9-187a(3)',
    };
    const MAY_TOWN = {
      value: { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: CHAP('146'),
      quote:
        'in each municipality which holds its municipal election on the first Monday of May in the odd-numbered years, in the absence of such special act or charter provision, or action of the legislative body, such terms shall begin on the first day of July following the municipal election at which such official is elected',
      citation: 'Conn. Gen. Stat. § 9-187a(1)',
    };
    const REGISTRAR_TERM = {
      value: {
        kind: 'on_or_after',
        month: 1,
        from_day: 3,
        weekday: 'wed',
        year_offset: 1,
      },
      source_url: CHAP('146'),
      quote:
        'from the Wednesday following the first Monday of the January next succeeding their election',
      citation: 'Conn. Gen. Stat. 9-190a',
    };
    const MUNI_WINDOW_TERM = {
      value: {
        kind: 'window',
        not_before: { kind: 'days_after_election', days: 0 },
        not_after: { kind: 'days_after_election', days: 70 },
      },
      source_url: CHAP('146'),
      quote:
        'in the absence of such special act, or charter provision, or action of the legislative body, such term shall begin on the second Tuesday next following the day of the municipal election',
      citation: 'Conn. Gen. Stat. 9-187a',
    };
    const expected: Record<string, unknown> = {
      'hartford-mayor': HARTFORD_TERM,
      'hartford-council': HARTFORD_TERM,
      'hartford-treasurer': HARTFORD_TERM,
      'hartford-constables': HARTFORD_TERM,
      'waterbury-mayor': WATERBURY_FOUR,
      'waterbury-town-clerk': WATERBURY_FOUR,
      'waterbury-city-clerk': WATERBURY_TWO,
      'waterbury-city-sheriff': WATERBURY_TWO,
      'waterbury-aldermen': WATERBURY_TWO,
      'waterbury-registrars': REGISTRAR_TERM,
      'city-legislative-body': MUNI_WINDOW_TERM,
      'town-clerk': TOWN_CLERK,
      'town-registrars': REGISTRAR_TERM,
      'city-registrars': REGISTRAR_TERM,
      'town-first-selectman': MUNI_WINDOW_TERM,
      'town-mayor': MUNI_WINDOW_TERM,
      'town-selectmen': MUNI_WINDOW_TERM,
      'town-selectmen-large': MUNI_WINDOW_TERM,
      'town-council': MUNI_WINDOW_TERM,
      'town-treasurer': MUNI_WINDOW_TERM,
      'town-tax-collector': MUNI_WINDOW_TERM,
      'town-board-of-assessment-appeals': MUNI_WINDOW_TERM,
      'union-first-selectman': MAY_TOWN,
      'union-selectmen': MAY_TOWN,
      'union-clerk': MAY_TOWN,
      'union-treasurer': MAY_TOWN,
      'union-tax-collector': MAY_TOWN,
      'union-board-of-assessment-appeals': MAY_TOWN,
      'town-board-of-finance': MUNI_WINDOW_TERM,
      'union-board-of-finance': MAY_TOWN,
      'town-constables': MUNI_WINDOW_TERM,
      'union-constables': MAY_TOWN,
      'town-constables-2': MUNI_WINDOW_TERM,
      ...Object.fromEntries(
        [
          ...CT_TOWN_BOARD_KEYS.cityPz,
          ...CT_TOWN_BOARD_KEYS.townPz,
          ...CT_TOWN_BOARD_KEYS.zba,
          ...CT_TOWN_BOARD_KEYS.library,
          ...CT_TOWN_BOARD_KEYS.policeFire,
          ...CT_TOWN_BOARD_KEYS.sewerWater,
        ].map((k) => [k, MUNI_WINDOW_TERM]),
      ),
    };
    // November town officers carry the 0-to-70-day window of § 9-187a; registrars carry the exact
    // Wednesday after the first Monday in January (§ 9-190a).
    for (const key of Object.keys(CITED)) {
      expect(mergedEntry(key).term_start ?? null, key).toEqual(expected[key] ?? null);
    }
    const dayOf = (key: string, year: number) => {
      const rule = mergedEntry(key).term_start?.value;
      return rule === undefined ? null : termStartDate(rule, year);
    };
    expect(dayOf('hartford-mayor', 2027)).toBe('2028-01-01');
    expect(dayOf('waterbury-mayor', 2027)).toBe('2027-12-01');
    expect(dayOf('waterbury-aldermen', 2029)).toBe('2029-12-01');
    expect(dayOf('town-clerk', 2027)).toBe('2028-01-03');
    expect(dayOf('town-clerk', 2029)).toBe('2030-01-07');
    expect(dayOf('union-first-selectman', 2027)).toBe('2027-07-01');
  });

  it('elected superintendents, regents and township officers', () => {
    // The township officers of a town on the defaults (§§ 9-185, 9-189(a), 9-190, 9-199(a)) and of
    // the May town; no superintendent or regent is this family's.
    const officers = (unit: string) =>
      officesOf(merged, unit)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o): [string, number] => [o.title, o.seats])
        .sort((a, b) => a[0].localeCompare(b[0]));
    expect(officers(ANDOVER)).toEqual([
      ['Board of assessment appeals member, Andover town', 3],
      ['Board of finance member, Andover town', 6],
      ['Planning and zoning commission member, Andover town', 5],
      ['Registrar of voters, Andover town', 2],
      ['Town clerk, Andover town', 1],
      ['Zoning board of appeals member, Andover town', 5],
    ]);
    expect(officers(UNION)).toEqual([
      ['Board of assessment appeals member, Union town', 3],
      ['Board of finance member, Union town', 6],
      ['Collector of taxes, Union town', 1],
      ['Constable, Union town', 7],
      ['Registrar of voters, Union town', 2],
      ['Town clerk, Union town', 1],
      ['Town treasurer, Union town', 1],
    ]);
  });

  it('excludes 269 non-elected town offices and titles 19 charter mayor towns as Mayor', () => {
    const excludedCount = (key: string) =>
      mergedEntry(key).applies_to?.exclude_unit_keys?.length ?? 0;
    const mayorUnits = new Set(mergedEntry('town-mayor').applies_to?.unit_keys ?? []);
    const firstExcluded = new Set(
      mergedEntry('town-first-selectman').applies_to?.exclude_unit_keys ?? [],
    );

    // 19 charter towns elect a mayor rather than a first selectman.
    expect(mayorUnits.size).toBe(19);
    expect(mergedEntry('town-mayor').office_type).toBe('mayor');
    expect(mergedEntry('town-mayor').title).toBe('Mayor, {jurisdiction}');
    for (const unitKey of mayorUnits) {
      expect(firstExcluded.has(unitKey), unitKey).toBe(true);
    }

    // 269 non-elected offices across the 6 statutory town entries (24 first selectman + 1 selectmen
    // + 56 clerk + 76 treasurer + 86 tax collector + 26 assessment appeals; first selectman also
    // excludes the 19 mayor towns = 43 total).
    expect(excludedCount('town-first-selectman')).toBe(43);
    expect(excludedCount('town-selectmen')).toBe(1);
    expect(excludedCount('town-clerk')).toBe(56);
    expect(excludedCount('town-treasurer')).toBe(76);
    expect(excludedCount('town-tax-collector')).toBe(86);
    expect(excludedCount('town-board-of-assessment-appeals')).toBe(26);
    expect(
      excludedCount('town-first-selectman') -
        mayorUnits.size +
        excludedCount('town-selectmen') +
        excludedCount('town-clerk') +
        excludedCount('town-treasurer') +
        excludedCount('town-tax-collector') +
        excludedCount('town-board-of-assessment-appeals'),
    ).toBe(269);

    // Spot-check hand-verified towns: Groton, Newtown, North Haven, Preston, Hartland, Prospect,
    // and East Hartford / Berlin (elected mayor).
    const excl = (key: string) => new Set(mergedEntry(key).applies_to?.exclude_unit_keys ?? []);
    expect(excl('town-first-selectman').has('census:161451')).toBe(true); // Groton
    expect(excl('town-tax-collector').has('census:161451')).toBe(true); // Groton
    expect(excl('town-tax-collector').has('census:183944')).toBe(true); // Newtown
    expect(excl('town-tax-collector').has('census:161497')).toBe(true); // North Haven (combined clerk/collector)
    expect(excl('town-treasurer').has('census:161506')).toBe(true); // Preston
    expect(excl('town-clerk').has('census:161469')).toBe(true); // Hartland
    expect(excl('town-selectmen').has('census:124058')).toBe(true); // Prospect
    expect(
      appliesTo(mergedEntry('town-mayor'), 'town-mayor', 'Berlin town', null, 'census:193134'),
    ).toBe(true);
    expect(
      appliesTo(
        mergedEntry('town-first-selectman'),
        'town-first-selectman',
        'Berlin town',
        null,
        'census:193134',
      ),
    ).toBe(false);
  });
});
