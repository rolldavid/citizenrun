// Michigan's municipal family (D-950): the fragment `data/templates/mi/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of Macomb
// (26099), Wayne (26163) and Kent (26081) Counties: Detroit, Grand Rapids and Warren (cities whose
// charter or own pages the fragment cites), Sterling Heights (a city it does not cite), Clinton
// charter township, Macomb township (a general law township of 5,000 or more), Ray township (a
// general law township under 5,000) and Romeo village. Every expected value below is written by
// hand from the fragment, the capture's rows and the cited sections, never computed by the code
// under test. Only this family's offices (the city and township government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import { miHolidays } from '@citizenrun/rules/states/mi/holidays';
import { miMunicipalPart } from '@citizenrun/rules/states/mi/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'municipal');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

const DETROIT = 'census:166817';
const GRAND_RAPIDS = 'census:185901';
const WARREN = 'census:128309';
const STERLING_HEIGHTS = 'census:166734';
const CLINTON = 'census:106522';
const MACOMB = 'census:167127';
const RAY = 'census:128475';
const ROMEO = 'census:190475';
const ALL = [DETROIT, GRAND_RAPIDS, WARREN, STERLING_HEIGHTS, CLINTON, MACOMB, RAY, ROMEO];

/** The ids the fixture template's own sections name, answered with no contest and no track. */
function stubSections(fragment: FragmentTemplate): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !miMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !miMunicipalPart.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'mi-municipal-'));
  const templatePath = join(dir, 'mi.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'MI',
      holidays: miHolidays,
      parts: [stubSections(fragment), miMunicipalPart],
    }),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, `${key} ${title}`).toBeDefined();
  return found;
}

function datesOf(key: string, title: string): string[] {
  return electionsOf(run, officeTitled(key, title)?.slug ?? '').map(
    (e) => `${e.election_date} ${e.kind} ${String(e.party)}`,
  );
}

function numbered(prefix: string, label: string, count: number, type: string): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${prefix}, ${label} ${String(i + 1)}`,
    type,
    1,
    false,
  ]);
}

/**
 * The window is today less 400 days to today plus 1,095 days: 9 November 2025 to 13 December 2029.
 * 2026: the first Monday in August is the 3rd and in November the 2nd, so the primary is 4 August
 * and the general 3 November. 2027: 2 August and 1 November, so 3 August and 2 November. 2028: 7
 * August and 6 November, so 8 August and 7 November. 2029: 6 August and 5 November, so 7 August
 * and 6 November. The 4 November 2025 general is before the window.
 */
const TOWNSHIP_2028 = [
  '2028-08-08 primary democratic',
  '2028-08-08 primary republican',
  '2028-11-07 general null',
];
const NONPARTISAN = (primary: string, general: string) => [
  `${primary} primary null`,
  `${general} general null`,
];

describe('Michigan municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MI',
      ...reference,
      rules: composeStateRules({
        state: 'MI',
        holidays: miHolidays,
        parts: [stubSections(fragment), miMunicipalPart],
      }),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('government_types');
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...miMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...miMunicipalPart.trackSets].sort(),
    );
  });

  it('one township type and one type for cities and villages', () => {
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['township', 'township'],
      ['city-village', 'city'],
    ]);
  });

  it('a township gets its board and officers', () => {
    // MCL 168.358(1): a supervisor, a clerk, a treasurer and two trustees under 5,000 (168.358(4));
    // MCL 42.5(1): four trustees in a charter township.
    const board = (name: string, trustees: number | null): Row[] =>
      [
        [`${name} Clerk`, 'township-officer', 1, false] as Row,
        [`${name} Supervisor`, 'township-board', 1, false] as Row,
        [`${name} Treasurer`, 'township-officer', 1, false] as Row,
        ...(trustees === null
          ? []
          : [[`${name} Trustee`, 'township-board', trustees, false] as Row]),
      ].sort(byTitle);
    expect(rows(RAY)).toEqual(board('Ray township', 2));
    expect(rows(CLINTON)).toEqual(board('Clinton charter township', 4));
    // 5,000 or more: 2 or 4 trustees as its voters chose (168.358(4)); office exists with
    // seat_count_known: false (seats: 1 sentinel until graduated by verified board-size rules).
    expect(rows(MACOMB)).toEqual(board('Macomb township', 1));
    const macombTrustee = officeTitled(MACOMB, 'Macomb township Trustee');
    expect(macombTrustee?.seat_count_known).toBe(false);
    expect(macombTrustee?.placeholder).toBe(false);
  });

  it('a charter township the listing names but whose name lacks the word takes four trustees', () => {
    // The Census listing's political code is CHARTER TOWNSHIP for Chesterfield township and twelve
    // others whose TIGER name is "<name> township"; Caledonia and Homer are left out, since two
    // townships share each name.
    const township = fragment.template.government_types.find((t) => t.key === 'township');
    const pattern = (key: string) =>
      new RegExp(township?.offices.find((o) => o.key === key)?.applies_to?.name_pattern ?? '$^');
    const charter = pattern('mi-muni-charter-township-trustees');
    const generalLaw = pattern('mi-muni-township-trustees');
    for (const name of [
      'Clinton charter township',
      'Chesterfield township',
      'East China township',
    ]) {
      expect([charter.test(name), generalLaw.test(name)], name).toEqual([true, false]);
    }
    for (const name of [
      'Ray township',
      'Macomb township',
      'Caledonia township',
      'Homer township',
    ]) {
      expect([charter.test(name), generalLaw.test(name)], name).toEqual([false, true]);
    }
  });

  it('township officers are elected in 2028, on each party primary', () => {
    for (const [key, name] of [
      [RAY, 'Ray township'],
      [CLINTON, 'Clinton charter township'],
      [MACOMB, 'Macomb township'],
    ] as const) {
      for (const office of ['Supervisor', 'Clerk', 'Treasurer']) {
        expect(datesOf(key, `${name} ${office}`), `${name} ${office}`).toEqual(TOWNSHIP_2028);
      }
    }
    const trustee = officeTitled(RAY, 'Ray township Trustee');
    expect([trustee?.term_years, trustee?.partisan, trustee?.body_size]).toEqual([4, true, 5]);
  });

  it('a township candidate files by the fifteenth Tuesday before the primary', () => {
    // 8 August 2028 less 105 days is Tuesday 25 April; the qualifying petition is due 110 days
    // before 7 November, Thursday 20 July.
    const supervisor = officeTitled(RAY, 'Ray township Supervisor');
    const elections = electionsOf(run, supervisor?.slug ?? '');
    const shape = (kind: string, party: string | null) =>
      tracksOf(
        run,
        elections.find((e) => e.kind === kind && e.party === party)?.source_key ?? '',
      ).map((t) => [t.track, t.closes_on, t.closes_time, t.fee_cents]);
    expect(shape('primary', 'democratic')).toEqual([
      ['party_primary', '2028-04-25', '16:00', 10_000],
      ['write_in', '2028-07-28', '16:00', 0],
    ]);
    expect(shape('general', null)).toEqual([
      ['independent', '2028-07-20', '16:00', 0],
      ['write_in', '2028-10-27', '16:00', 0],
    ]);
  });

  it('a general law village gets its statutory offices', () => {
    // MCL 62.1(1): a president, 6 trustees, and clerk; Romeo appoints its treasurer by ordinance.
    expect(rows(ROMEO)).toEqual([
      ['Romeo village Clerk', 'city-officer', 1, false],
      ['Romeo village President', 'mayor', 1, false],
      ['Romeo village Trustee', 'city-council', 6, false],
    ]);
    // MCL 168.642(5): every even year general, no primary; 62.4 two-year terms; 62.5 three trustees
    // at each election.
    for (const office of ['President', 'Clerk', 'Trustee']) {
      expect(datesOf(ROMEO, `Romeo village ${office}`), office).toEqual([
        '2026-11-03 general null',
        '2028-11-07 general null',
      ]);
    }
    const trustee = officeTitled(ROMEO, 'Romeo village Trustee');
    expect([trustee?.term_years, trustee?.partisan, trustee?.seats_up_next]).toEqual([4, false, 3]);
  });

  it('a village candidate files a nonpartisan petition in July', () => {
    // 3 November 2026 less 105 days is Tuesday 21 July; the write-in is due Friday 23 October.
    const president = officeTitled(ROMEO, 'Romeo village President');
    const [election] = electionsOf(run, president?.slug ?? '');
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['nonpartisan', '2026-07-21', '16:00'],
      ['write_in', '2026-10-23', '16:00'],
    ]);
  });

  it('a home rule city follows its own charter', () => {
    // Detroit City Charter, secs. 3-107, 3-108 and 7-802.
    expect(rows(DETROIT)).toEqual(
      [
        ['Detroit city Clerk', 'city-officer', 1, false] as Row,
        ['Detroit city Council, At-Large', 'city-council', 2, false] as Row,
        ...numbered('Detroit city Council', 'District', 7, 'city-council'),
        ['Detroit city Mayor', 'mayor', 1, false] as Row,
        ...numbered('Detroit city Board of Police Commissioners', 'District', 7, 'city-officer'),
      ].sort(byTitle),
    );
    // Warren's City Council page and its 2023 notice of election.
    expect(rows(WARREN)).toEqual(
      [
        ['Warren city Clerk', 'city-officer', 1, false] as Row,
        ['Warren city Council, At-Large', 'city-council', 2, false] as Row,
        ...numbered('Warren city Council', 'District', 5, 'city-council'),
        ['Warren city Mayor', 'mayor', 1, false] as Row,
        ['Warren city Treasurer', 'city-officer', 1, false] as Row,
      ].sort(byTitle),
    );
    // Grand Rapids's City Clerk and City Commission pages.
    expect(rows(GRAND_RAPIDS)).toEqual(
      [
        ['Grand Rapids city Comptroller', 'city-officer', 1, false] as Row,
        ['Grand Rapids city Mayor', 'mayor', 1, false] as Row,
        ['Grand Rapids city Public Library Commissioner', 'city-officer', 7, false] as Row,
        ...[1, 2, 3].flatMap((n): Row[] => [
          [
            `Grand Rapids city City Commissioner, Ward ${String(n)} (gubernatorial-year seat)`,
            'city-council',
            1,
            false,
          ],
          [
            `Grand Rapids city City Commissioner, Ward ${String(n)} (presidential-year seat)`,
            'city-council',
            1,
            false,
          ],
        ]),
      ].sort(byTitle),
    );
  });

  it('a city the fragment does not cite gets its placeholder', () => {
    // A city the fragment does not cite gets its placeholder
    expect(rows(STERLING_HEIGHTS)).toEqual([['Sterling Heights city', 'city-council', 1, true]]);
    const [placeholder] = officesOf(run, STERLING_HEIGHTS);
    expect(electionsOf(run, placeholder?.slug ?? '')).toEqual([]);
  });

  it('models all 33 ballot-verified Michigan odd-year city mayors with companion council placeholders', () => {
    const cityType = fragment.template.government_types.find((t) => t.key === 'city-village');
    const byKey = (key: string) => cityType?.offices.find((o) => o.key === key);
    const biennial = byKey('mi-city-odd-biennial-mayor');
    const odd2023 = byKey('mi-city-odd-2023-mayor');
    const odd2025 = byKey('mi-city-odd-2025-mayor');
    const councilPlaceholder = byKey('mi-city-odd-ballot-council-placeholder');

    expect(biennial?.applies_to?.unit_keys).toHaveLength(15);
    expect(odd2023?.applies_to?.unit_keys).toHaveLength(8);
    expect(odd2025?.applies_to?.unit_keys).toHaveLength(10);

    const allMayors = [
      ...(biennial?.applies_to?.unit_keys ?? []),
      ...(odd2023?.applies_to?.unit_keys ?? []),
      ...(odd2025?.applies_to?.unit_keys ?? []),
    ];
    expect(new Set(allMayors).size).toBe(33);
    expect(allMayors).not.toContain(WARREN);
    expect(allMayors).not.toContain(STERLING_HEIGHTS);
    expect(councilPlaceholder?.placeholder).toBe(true);
    expect([...(councilPlaceholder?.applies_to?.unit_keys ?? [])].sort()).toEqual(
      [...allMayors].sort(),
    );
  });

  it('elections follow the schedules', () => {
    expect(datesOf(DETROIT, 'Detroit city Mayor')).toEqual(NONPARTISAN('2029-08-07', '2029-11-06'));
    expect(datesOf(DETROIT, 'Detroit city Council, District 4')).toEqual(
      NONPARTISAN('2029-08-07', '2029-11-06'),
    );
    expect(datesOf(WARREN, 'Warren city Mayor')).toEqual(NONPARTISAN('2027-08-03', '2027-11-02'));
    expect(datesOf(GRAND_RAPIDS, 'Grand Rapids city Mayor')).toEqual(
      NONPARTISAN('2028-08-08', '2028-11-07'),
    );
    expect(datesOf(GRAND_RAPIDS, 'Grand Rapids city Comptroller')).toEqual([
      ...NONPARTISAN('2026-08-04', '2026-11-03'),
      ...NONPARTISAN('2030-08-06', '2030-11-05'),
    ]);
    expect(
      datesOf(
        GRAND_RAPIDS,
        'Grand Rapids city City Commissioner, Ward 2 (gubernatorial-year seat)',
      ),
    ).toEqual([
      ...NONPARTISAN('2026-08-04', '2026-11-03'),
      ...NONPARTISAN('2030-08-06', '2030-11-05'),
    ]);
    expect(datesOf(GRAND_RAPIDS, 'Grand Rapids city Public Library Commissioner')).toEqual([
      ...NONPARTISAN('2026-08-04', '2026-11-03'),
      ...NONPARTISAN('2028-08-08', '2028-11-07'),
    ]);
  });

  it('a city candidate files on the fifteenth Tuesday before the primary', () => {
    // Detroit 2029: 7 August less 105 days is Tuesday 24 April; Grand Rapids 2026: 4 August less
    // 105 days is Tuesday 21 April.
    const firstTrack = (key: string, title: string) => {
      const office = officeTitled(key, title);
      const primary = electionsOf(run, office?.slug ?? '').find((e) => e.kind === 'primary');
      return tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on]);
    };
    expect(firstTrack(DETROIT, 'Detroit city Mayor')).toEqual([
      ['nonpartisan', '2029-04-24'],
      ['write_in', '2029-07-27'],
    ]);
    expect(firstTrack(GRAND_RAPIDS, 'Grand Rapids city Comptroller')).toEqual([
      ['nonpartisan', '2026-04-21'],
      ['write_in', '2026-07-24'],
    ]);
  });

  it('the cited city values reach the offices', () => {
    const district = officeTitled(DETROIT, 'Detroit city Council, District 3');
    expect([district?.term_years, district?.body_size, district?.partisan]).toEqual([4, 9, false]);
    const warren = officeTitled(WARREN, 'Warren city Council, District 2');
    expect([warren?.term_years, warren?.body_size]).toEqual([4, 7]);
    const library = officeTitled(GRAND_RAPIDS, 'Grand Rapids city Public Library Commissioner');
    expect([library?.term_years, library?.seats_up_next]).toEqual([6, null]);
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units. Each township, village and city entry carries the powers its section grants, with
// the granting sentence: the Michigan Compiled Laws on the Legislature's site for every township,
// village and city body (the zoning enabling act, the uniform budgeting act, 1974 PA 198, the
// election law, the township and village acts) and the Detroit City Charter for Detroit's own
// offices. Every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'mi');
const MCL = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-';
const DETROIT_CHARTER =
  'https://devtraining.detroitmi.gov/sites/training.detroitmi/files/2018-05/2_29_2012_CharterDocument_2_1_WITHOUT_COMMENTARY_1.pdf';

type PowerRow = [power: string, relevance: number];

/** Rows sorted by their first item. */
function byFirst<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// MCL 125.3401(5): the legislative body (125.3102(n): the township board, a city's council or
// commission, a village's council) adopts the zoning ordinance; MCL 141.436(6): it orders the tax
// "within statutory and charter limitations"; MCL 207.559(2): it approves an abatement the State
// Tax Commission must also grant; MCL 168.662(1): it provides the polling places of a city or
// township; MCL 129.91(1): it authorizes the investment officer to invest.
const ZONING: PowerRow = ['zoning-land-use', 3];
const LEVY: PowerRow = ['property-tax-levy', 2];
const ABATEMENTS: PowerRow = ['tax-abatements', 2];
const POLLING_PLACES: PowerRow = ['election-administration', 2];
const INVESTMENT: PowerRow = ['public-fund-investment', 2];
// The township board's collective powers, shared by its members (MCL 41.70, 42.5): the depository
// of the treasurer's money (MCL 41.77(2)) and the police and fire appropriations (MCL 41.801(2)).
const TOWNSHIP_BOARD: PowerRow[] = [INVESTMENT, ['police-jail-budget', 2]];
// The village council: its general tax up to 1-1/4% (MCL 69.1(2)) and its highway and street tax
// (MCL 69.2); the president is a voting member of the council (MCL 64.1).
const VILLAGE_COUNCIL: PowerRow[] = [
  ZONING,
  LEVY,
  ABATEMENTS,
  ['local-transport-funding', 3],
  INVESTMENT,
];
const CITY_COUNCIL: PowerRow[] = [ZONING, LEVY, ABATEMENTS, POLLING_PLACES, INVESTMENT];
// Detroit's council also amends the budget (charter sec. 8-205) and ratifies every collective
// bargaining contract (sec. 6-408).
const DETROIT_COUNCIL: PowerRow[] = [
  ZONING,
  LEVY,
  ABATEMENTS,
  ['police-jail-budget', 2],
  ['public-employee-bargaining', 2],
  POLLING_PLACES,
  INVESTMENT,
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'mi-muni-township-supervisor': TOWNSHIP_BOARD,
  // MCL 168.761(1): the clerk checks registration on absent voter applications.
  'mi-muni-township-clerk': [...TOWNSHIP_BOARD, ['election-administration', 3]],
  'mi-muni-township-treasurer': TOWNSHIP_BOARD,
  'mi-muni-township-trustees': TOWNSHIP_BOARD,
  'mi-muni-large-township-trustees': TOWNSHIP_BOARD,
  'mi-muni-charter-township-trustees': TOWNSHIP_BOARD,
  // Detroit City Charter: the veto (sec. 4-117), the proposed budget the council may amend (sec.
  // 8-205), collective bargaining under the Mayor's direction (sec. 6-408).
  'detroit-mayor': [
    ['zoning-land-use', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
  ],
  'detroit-council-at-large': DETROIT_COUNCIL,
  'detroit-council-district': DETROIT_COUNCIL,
  // Secs. 3-102 and 3-103: the Clerk chairs the Election Commission, which supervises elections
  // and hires the inspectors.
  'detroit-clerk': [
    ['election-administration', 2],
    ['poll-worker-appointments', 2],
  ],
  // Sec. 7-803: the Board reviews and approves the department's budget before the Mayor's.
  'detroit-police-commissioners': [['police-jail-budget', 2]],
  // The Mayor sits on the City Commission (the city's "How the City Commission Works" page).
  'grand-rapids-mayor': CITY_COUNCIL,
  'grand-rapids-commission-presidential': CITY_COUNCIL,
  'grand-rapids-commission-gubernatorial': CITY_COUNCIL,
  'warren-council-at-large': CITY_COUNCIL,
  'warren-council-district': CITY_COUNCIL,
  'warren-clerk': [['election-administration', 2]],
  // MCL 129.91(9)(c): the treasurer is the investment officer.
  'warren-treasurer': [INVESTMENT],
  'mi-muni-village-president': VILLAGE_COUNCIL,
  'mi-muni-village-trustees': VILLAGE_COUNCIL,
  'mi-muni-village-treasurer': [INVESTMENT],
};

describe('Michigan statute pass, municipal', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: miRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's township, city or village entry with this key. */
  function entry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'township' || t.kind === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug ?? '';
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const type of merged.template.template.government_types) {
      for (const o of type.offices) {
        if (!own.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(
            p.source_url.startsWith(MCL) || p.source_url === DETROIT_CHARTER,
            `${o.key} ${p.power}`,
          ).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [unit: string, title: string, key: string][] = [
      [RAY, 'Ray township Supervisor', 'mi-muni-township-supervisor'],
      [RAY, 'Ray township Clerk', 'mi-muni-township-clerk'],
      [RAY, 'Ray township Treasurer', 'mi-muni-township-treasurer'],
      [RAY, 'Ray township Trustee', 'mi-muni-township-trustees'],
      [CLINTON, 'Clinton charter township Supervisor', 'mi-muni-township-supervisor'],
      [CLINTON, 'Clinton charter township Trustee', 'mi-muni-charter-township-trustees'],
      [ROMEO, 'Romeo village President', 'mi-muni-village-president'],
      [ROMEO, 'Romeo village Trustee', 'mi-muni-village-trustees'],
      [DETROIT, 'Detroit city Mayor', 'detroit-mayor'],
      [DETROIT, 'Detroit city Council, At-Large', 'detroit-council-at-large'],
      [DETROIT, 'Detroit city Council, District 4', 'detroit-council-district'],
      [DETROIT, 'Detroit city Clerk', 'detroit-clerk'],
      [
        DETROIT,
        'Detroit city Board of Police Commissioners, District 1',
        'detroit-police-commissioners',
      ],
      [GRAND_RAPIDS, 'Grand Rapids city Mayor', 'grand-rapids-mayor'],
      [
        GRAND_RAPIDS,
        'Grand Rapids city City Commissioner, Ward 1 (presidential-year seat)',
        'grand-rapids-commission-presidential',
      ],
      [WARREN, 'Warren city Council, District 2', 'warren-council-district'],
      [WARREN, 'Warren city Clerk', 'warren-clerk'],
      [WARREN, 'Warren city Treasurer', 'warren-treasurer'],
    ];
    for (const [unit, title, key] of cases) {
      const rows = powersOf(unit, title);
      expect(
        byFirst(rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url] as const)),
        title,
      ).toEqual(
        byFirst(
          entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
        ),
      );
      expect(byFirst(rows.map((r): PowerRow => [r.power_id, r.relevance])), title).toEqual(
        byFirst([...(STATUTE_POWERS[key] ?? [])]),
      );
    }

    // The quotes the expansion carries are the law's own words.
    expect(
      powersOf(RAY, 'Ray township Trustee').find((r) => r.power_id === 'public-fund-investment'),
    ).toMatchObject({
      relevance: 2,
      quote:
        'the treasurer shall deposit the money in the financial institution the township board may direct, subject to this act.',
      source_url: `${MCL}41-77`,
    });
    expect(
      powersOf(CLINTON, 'Clinton charter township Trustee').find(
        (r) => r.power_id === 'police-jail-budget',
      ),
    ).toMatchObject({
      quote:
        'may provide annually by resolution for the appropriation of general or contingent funds for maintenance and operation of police and fire departments.',
      source_url: `${MCL}41-801`,
    });
    // The township board's list replaces the national defaults: no levy row.
    expect(
      powersOf(RAY, 'Ray township Trustee').some((r) => r.power_id === 'property-tax-levy'),
    ).toBe(false);
    expect(
      powersOf(DETROIT, 'Detroit city Board of Police Commissioners, District 1').map((r) => [
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'The Board shall: 1. In consultation with the Chief of Police, and with the approval of the Mayor establish policies, rules and regulations; 2. Review and approve the departmental budget before its submission to the Mayor;',
        DETROIT_CHARTER,
      ],
    ]);
    expect(entry('detroit-mayor').powers.map((p) => p.citation)).toEqual([
      'Detroit City Charter, sec. 4-117',
      'Detroit City Charter, sec. 8-205',
      'Detroit City Charter, sec. 6-408',
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Warren's mayor (no charter read on the city's host), Grand Rapids's comptroller and the
    // village clerk (no section read grants them a power of the list) keep their types' national
    // defaults, with no quote.
    const unquoted = (type: string) =>
      byFirst(
        [...(defaults.get(type) ?? new Map<string, number>())].map(
          ([power, relevance]) => [power, relevance, null, null] as const,
        ),
      );
    const rowsOf = (unit: string, title: string) =>
      byFirst(
        powersOf(unit, title).map((r) => [r.power_id, r.relevance, r.quote, r.source_url] as const),
      );
    expect(entry('warren-mayor').powers).toEqual([]);
    expect(rowsOf(WARREN, 'Warren city Mayor')).toEqual(unquoted('mayor'));
    expect(unquoted('mayor')).toHaveLength(3);
    expect(entry('grand-rapids-comptroller').powers).toEqual([]);
    expect(rowsOf(GRAND_RAPIDS, 'Grand Rapids city Comptroller')).toEqual(unquoted('city-officer'));
    expect(entry('mi-muni-village-clerk').powers).toEqual([]);
    expect(rowsOf(ROMEO, 'Romeo village Clerk')).toEqual([
      ['public-fund-investment', 2, null, null],
    ]);
    // Detroit's mayor: rent rules are not carried (MCL 123.411(2) forbids a local governmental
    // unit to control rent), and zoning is carried at the veto's relevance, not the default's 3.
    const mayor = powersOf(DETROIT, 'Detroit city Mayor');
    expect(defaults.get('mayor')?.get('rent-tenant-rules')).toBe(3);
    expect(defaults.get('mayor')?.get('zoning-land-use')).toBe(3);
    expect(mayor.map((r) => r.power_id)).not.toContain('rent-tenant-rules');
    expect(mayor.find((r) => r.power_id === 'zoning-land-use')?.relevance).toBe(2);
    // A council's list drops its type's defaults that no section read grants it: rent rules (MCL
    // 123.411(2)), local wage standards (MCL 123.1385), building codes (MCL 125.1508b(1): a city,
    // village or township may only assume the state code's enforcement) and the rest.
    const council = powersOf(WARREN, 'Warren city Council, District 2');
    for (const dropped of [
      'rent-tenant-rules',
      'local-wage-labor-standards',
      'building-energy-codes',
      'utility-rates',
      'local-campaign-finance',
      'public-health-programs',
    ]) {
      expect(defaults.get('city-council')?.has(dropped), dropped).toBe(true);
      expect(
        council.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    expect(council.every((r) => r.quote !== null)).toBe(true);
    // A city the fragment does not cite gets a placeholder council, which takes no powers.
    const [placeholder] = officesOf(merged, STERLING_HEIGHTS);
    expect(placeholder?.placeholder).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === placeholder?.slug)).toEqual(
      [],
    );
  });

  it('terms start as the law says', () => {
    // MCL 168.362(1): township officers' terms commence at noon on December 1 following the
    // election; MCL 62.4 and 62.5: a village officer's term begins on December 1 after the
    // election; Detroit City Charter, sec. 2-102: noon on January 1 after the city general.
    const DECEMBER_FIRST = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    const cases: [key: string, rule: unknown, page: string, citation: string][] = [
      ['mi-muni-township-supervisor', DECEMBER_FIRST, `${MCL}168-362`, 'MCL 168.362(1)'],
      ['mi-muni-township-clerk', DECEMBER_FIRST, `${MCL}168-362`, 'MCL 168.362(1)'],
      ['mi-muni-township-treasurer', DECEMBER_FIRST, `${MCL}168-362`, 'MCL 168.362(1)'],
      ['mi-muni-large-township-trustees', DECEMBER_FIRST, `${MCL}168-362`, 'MCL 168.362(1)'],
      ['mi-muni-charter-township-trustees', DECEMBER_FIRST, `${MCL}168-362`, 'MCL 168.362(1)'],
      ['mi-muni-village-president', DECEMBER_FIRST, `${MCL}62-4`, 'MCL 62.4'],
      ['mi-muni-village-trustees', DECEMBER_FIRST, `${MCL}62-5`, 'MCL 62.5'],
      [
        'detroit-council-district',
        { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        DETROIT_CHARTER,
        'Detroit City Charter, sec. 2-102',
      ],
    ];
    for (const [key, rule, page, citation] of cases) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        page,
        citation,
      ]);
    }
    // The 2028 township election seats its officers on 1 December 2028; Detroit's 2029 city
    // general seats its council on 1 January 2030.
    const township = entry('mi-muni-township-clerk').term_start?.value;
    expect(township === undefined ? null : termStartDate(township, 2028)).toBe('2028-12-01');
    const detroit = entry('detroit-council-district').term_start?.value;
    expect(detroit === undefined ? null : termStartDate(detroit, 2029)).toBe('2030-01-01');
    // Grand Rapids's and Warren's terms begin as each charter says, and no charter was read on
    // the city's own host: none is written.
    for (const key of [
      'grand-rapids-mayor',
      'grand-rapids-commission-presidential',
      'warren-mayor',
      'warren-council-district',
      'warren-clerk',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    // MCL 168.341 and 168.358(1): the clerk and the treasurer are elected township officers;
    // the supervisor and the trustees are the board (MCL 41.70, 42.5(1)).
    for (const key of ['mi-muni-township-clerk', 'mi-muni-township-treasurer']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set, e.applies_to], key).toEqual([
        'township-officer',
        'mi_muni_township',
        'mi_muni_township_partisan',
        null,
      ]);
    }
    for (const [unit, name] of [
      [RAY, 'Ray township'],
      [CLINTON, 'Clinton charter township'],
      [MACOMB, 'Macomb township'],
    ] as const) {
      expect(
        byFirst(
          officesOf(merged, unit)
            .filter((o) => o.office_type_id === 'township-officer')
            .map((o) => [o.title, o.seats, o.placeholder] as const),
        ),
        name,
      ).toEqual([
        [`${name} Clerk`, 1, false],
        [`${name} Treasurer`, 1, false],
      ]);
    }
    expect(entry('mi-muni-township-supervisor').office_type).toBe('township-board');
    // MCL 41.95(1): the township board sets its officers' salaries by resolution, which the
    // electors may alter, with no cap: no amount and no maximum is stored.
    for (const key of [
      'mi-muni-township-supervisor',
      'mi-muni-township-clerk',
      'mi-muni-township-treasurer',
    ]) {
      expect([entry(key).pay, entry(key).pay_range], key).toEqual([{ local: true }, null]);
    }
    for (const title of ['Ray township Clerk', 'Ray township Treasurer']) {
      const o = officesOf(merged, RAY).find((office) => office.title === title);
      expect([o?.pay_kind, o?.pay_amount_cents, o?.pay_max_cents], title).toEqual([
        null,
        null,
        null,
      ]);
    }
  });
});
