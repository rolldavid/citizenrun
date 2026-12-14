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
import { miHolidays } from '@citizenrun/rules/states/mi/holidays';
import { miMunicipalPart } from '@citizenrun/rules/states/mi/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
    // 5,000 or more: 2 or 4 trustees as its voters chose (168.358(4)); no count is written.
    expect(rows(MACOMB)).toEqual(board('Macomb township', null));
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
      ['write_in', '2028-07-28', '16:00', null],
    ]);
    expect(shape('general', null)).toEqual([
      ['independent', '2028-07-20', '16:00', null],
      ['write_in', '2028-10-27', '16:00', null],
    ]);
  });

  it('a general law village gets its statutory offices', () => {
    // MCL 62.1(1): a president, 6 trustees, a clerk and a treasurer.
    expect(rows(ROMEO)).toEqual([
      ['Romeo village Clerk', 'city-officer', 1, false],
      ['Romeo village President', 'mayor', 1, false],
      ['Romeo village Treasurer', 'city-officer', 1, false],
      ['Romeo village Trustee', 'city-council', 6, false],
    ]);
    // MCL 168.642(5): every even year general, no primary; 62.4 two-year terms; 62.5 three trustees
    // at each election.
    for (const office of ['President', 'Clerk', 'Treasurer', 'Trustee']) {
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
    // No entry applies to Sterling Heights (P5 item 13 (d1); PIPE-expand step 3).
    expect(rows(STERLING_HEIGHTS)).toEqual([['Sterling Heights city', 'city-council', 1, true]]);
    const [placeholder] = officesOf(run, STERLING_HEIGHTS);
    expect(electionsOf(run, placeholder?.slug ?? '')).toEqual([]);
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
    expect(datesOf(GRAND_RAPIDS, 'Grand Rapids city Comptroller')).toEqual(
      NONPARTISAN('2026-08-04', '2026-11-03'),
    );
    expect(
      datesOf(
        GRAND_RAPIDS,
        'Grand Rapids city City Commissioner, Ward 2 (gubernatorial-year seat)',
      ),
    ).toEqual(NONPARTISAN('2026-08-04', '2026-11-03'));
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
