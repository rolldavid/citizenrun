// Alabama's municipal family (D-950): the fragment `data/templates/al/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of Elmore
// (01051), Lee (01081) and Russell (01113) Counties: Phenix City (a mayor, a member at large and
// three districts), Tallassee (seven wards), Millbrook (12,000 or more: the council's placeholder),
// Eclectic (a town of five aldermen at large) and Auburn (elections at another time, no entry).
// Every expected value below is written by hand from the fragment, the capture's listing rows and
// the rules, never computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { alMunicipalPart } from '@citizenrun/rules/states/al/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const PHENIX_CITY = 'census:122582';
const TALLASSEE = 'census:160604';
const MILLBROOK = 'census:160606';
const AUBURN = 'census:160662';
const ECLECTIC = 'census:203914';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['al_state_general', 'al_state_primary'],
  trackSets: ['al_partisan', 'al_nonpartisan', 'al_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'al-municipal-'));
  const templatePath = join(dir, 'al.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'AL',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'AL', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, alMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

/**
 * The 2029 regular election (11-46-21(a) as Act 2021-157 left it), worked by hand: the fourth
 * Tuesday in August 2029 is 28 August, and the fourth Tuesday after it is 25 September.
 */
const CYCLE_2029: [string, string, string | null][] = [
  ['2029-08-28', 'general', null],
  ['2029-09-25', 'general_runoff', null],
];

describe('Alabama municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'AL' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...alMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...alMunicipalPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Phenix City's notice of election names a mayor at large, a member at large and Districts One
    // to Three; its own entries apply, so the council's placeholder does not.
    expect(rows(PHENIX_CITY)).toEqual([
      ['Phenix City city Council Member at Large', 'city-council', 1, false],
      ['Phenix City city Council Member, District 1', 'city-council', 1, false],
      ['Phenix City city Council Member, District 2', 'city-council', 1, false],
      ['Phenix City city Council Member, District 3', 'city-council', 1, false],
      ['Phenix City city Mayor', 'mayor', 1, false],
    ]);
    // Tallassee (4,715) elects its council from seven wards by its own notice, in place of the
    // five aldermen at large that 11-43-2(b) and (d) give a town under 12,000 by default.
    expect(rows(TALLASSEE)).toEqual([
      ['Tallassee city Council Member, Ward 1', 'city-council', 1, false],
      ['Tallassee city Council Member, Ward 2', 'city-council', 1, false],
      ['Tallassee city Council Member, Ward 3', 'city-council', 1, false],
      ['Tallassee city Council Member, Ward 4', 'city-council', 1, false],
      ['Tallassee city Council Member, Ward 5', 'city-council', 1, false],
      ['Tallassee city Council Member, Ward 6', 'city-council', 1, false],
      ['Tallassee city Council Member, Ward 7', 'city-council', 1, false],
      ['Tallassee city Mayor', 'mayor', 1, false],
    ]);
    // Millbrook (17,392) is 12,000 or more: its council's size is the city's own (11-43-63), so it
    // takes the council's placeholder entry.
    expect(rows(MILLBROOK)).toEqual([
      ['Millbrook city Council', 'city-council', 1, false],
      ['Millbrook city Mayor', 'mayor', 1, false],
    ]);
    // Eclectic (1,213): the mayor and five aldermen at large (11-43-2(b), (d)).
    expect(rows(ECLECTIC)).toEqual([
      ['Eclectic town Council', 'city-council', 5, false],
      ['Eclectic town Mayor', 'mayor', 1, false],
    ]);
  });

  it("the family's share of the full-state check: every municipal unit gets an office", () => {
    // One elected type for every city and town (no unit type code or name narrows it), and no
    // township type (the listing holds no township unit). A unit no entry applies to therefore
    // takes PIPE-expand step 3's placeholder, so no active unit is left without an office.
    const types = fragment.template.government_types.filter(
      (t) => t.kind === 'city' || t.kind === 'township',
    );
    expect(
      types.map((t) => [t.key, t.kind, t.elected.value, t.unit_type_codes, t.school_levels]),
    ).toEqual([['municipality', 'city', true, null, null]]);
    for (const key of [PHENIX_CITY, TALLASSEE, MILLBROOK, AUBURN, ECLECTIC]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });

  it('a city with elections at another time takes the unit placeholder', () => {
    // Auburn's municipal elections fall in 2022 and 2026, not on 11-46-21's cycle; no entry applies,
    // so PIPE-expand step 3 gives the placeholder office with the city's name and no election.
    const offices = officesOf(run, AUBURN);
    expect(offices.map((o) => [o.title, o.seats, o.placeholder])).toEqual([
      ['Auburn city', 1, true],
    ]);
    expect(datesOf(offices[0]?.slug ?? '')).toEqual([]);
  });

  it('elections follow the regular municipal cycle', () => {
    for (const key of [PHENIX_CITY, TALLASSEE, MILLBROOK, ECLECTIC]) {
      const offices = officesOf(run, key);
      expect(offices.length, key).toBeGreaterThan(0);
      for (const office of offices) {
        // The council's placeholder keeps the schedule its entry names (PIPE-expand step 2).
        expect(datesOf(office.slug), office.title).toEqual(CYCLE_2029);
      }
    }
  });

  it('the 2029 statement of candidacy runs from the notice to 5:00 p.m. on the deadline', () => {
    // Worked by hand: the second Tuesday in June 2029 is 12 June (no holiday), the fourth 26 June.
    const mayor = officesOf(run, ECLECTIC).find((o) => o.office_type_id === 'mayor');
    const elections = electionsOf(run, mayor?.slug ?? '');
    const at = (date: string, kind: string) =>
      elections.find((e) => e.election_date === date && e.kind === kind)?.source_key ?? '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(at('2029-08-28', 'general'))).toEqual([
      ['nonpartisan', '2029-06-12', '2029-06-26', '17:00'],
    ]);
    expect(shape(at('2029-09-25', 'general_runoff'))).toEqual([]);
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row is written by hand from the fragment's quotes.
const MERGED = join(repoRoot(), 'data', 'templates', 'al');
const CONST =
  'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
const code = (section: string) =>
  `https://alison.legislature.state.al.us/code-of-alabama?section=${section}`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string | null];

/** Rows sorted by their first item, the power id (the expansion's order). */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * The council's rows: zoning (11-52-76), the millage increase it proposes (Const. § 217(f)),
 * incentive deals (Const. § 94.01(a)), employees' pay (11-43-7), the police chief's office
 * (11-43-5), building codes adopted by reference (11-45-8(c)(1)) and the utility works and rates
 * of 11-50-1.
 */
const COUNCIL: readonly PowerRow[] = byPower([
  ['zoning-land-use', 3, code('11-52-76')],
  ['property-tax-levy', 2, CONST],
  ['tax-abatements', 3, CONST],
  ['public-employee-bargaining', 3, code('11-43-7')],
  ['police-jail-budget', 2, code('11-43-5')],
  ['building-energy-codes', 2, code('11-45-8')],
  ['water-supply-rates', 2, code('11-50-1')],
  ['public-power-governance', 2, code('11-50-1')],
  ['utility-rates', 2, code('11-50-1')],
]);
/** The mayor's rows: the veto over every ordinance (11-45-4(a)) and the supervision of officers (11-43-81). */
const MAYOR: readonly PowerRow[] = byPower([
  ['zoning-land-use', 2, code('11-45-4')],
  ['police-jail-budget', 2, code('11-43-81')],
]);
const ZONING_QUOTE =
  'The legislative body of such municipality shall provide for the manner in which such regulations and restrictions and the boundaries of such districts shall be determined, established, and enforced and from time to time amended, supplemented, or changed and may adopt such ordinances as may be necessary to carry into effect and make effective the provisions of this article.';

describe('Alabama statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: alRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) throw new Error(key);
    return one;
  }

  /** An office's power rows as the expansion writes them, with their quotes. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    expect(office, `${unit} ${title}`).toBeDefined();
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === office?.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const),
    );
  }

  const withoutQuote = (rows: readonly (readonly [string, number, string | null, unknown])[]) =>
    rows.map(([power, relevance, url]): PowerRow => [power, relevance, url]);

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('Code of Ala. 1975, 11-52-76');
    expect(text).toContain('Ala. Const. § 94.01(a)');
  });

  it('statute powers carry their quotes', () => {
    // Every mayor and council entry of the fragment now carries the pass's list.
    const own = fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key));
    expect(own).toEqual([
      'municipal-mayor',
      'municipal-council',
      'phenix-city-council-at-large',
      'phenix-city-council-district',
      'tallassee-council-ward',
      'municipal-council-placeholder',
    ]);
    for (const key of own) {
      const e = entry(key);
      const expected = e.office_type === 'mayor' ? MAYOR : COUNCIL;
      expect(
        byPower(e.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url])),
        key,
      ).toEqual(expected);
      for (const p of e.powers) {
        expect(p.quote.trim(), `${key} ${p.power}`).not.toBe('');
        expect(p.citation.trim(), `${key} ${p.power}`).not.toBe('');
      }
    }

    // The expansion writes the entry's rows, quote and source, in place of the type's defaults:
    // a town's council (Eclectic), a city's at-large and districted seats (Phenix City) and a ward
    // (Tallassee).
    const eclectic = powerRows(ECLECTIC, 'Eclectic town Council');
    expect(withoutQuote(eclectic)).toEqual(COUNCIL);
    expect(eclectic.find(([power]) => power === 'zoning-land-use')).toEqual([
      'zoning-land-use',
      3,
      code('11-52-76'),
      ZONING_QUOTE,
    ]);
    expect(eclectic.map((r) => r[3])).toEqual(
      byPower(entry('municipal-council').powers.map((p) => [p.power, p.quote] as const)).map(
        ([, quote]) => quote,
      ),
    );
    for (const [unit, title] of [
      [PHENIX_CITY, 'Phenix City city Council Member at Large'],
      [PHENIX_CITY, 'Phenix City city Council Member, District 2'],
      [TALLASSEE, 'Tallassee city Council Member, Ward 7'],
    ] as const) {
      expect(powerRows(unit, title), title).toEqual(eclectic);
    }
    // The placeholder council of a city of 12,000 or more (Millbrook) carries the list in the
    // template, but a placeholder office has no power rows (PIPE-expand step 2).
    expect(entry('municipal-council-placeholder').seat_count_known).toBe(false);
    expect(powerRows(MILLBROOK, 'Millbrook city Council')).toEqual(eclectic);

    // Every mayor: the veto and the supervision of the city's officers, and none of the type's
    // defaults (rent rules; employees' pay is the council's under 11-43-7).
    for (const [unit, title] of [
      [ECLECTIC, 'Eclectic town Mayor'],
      [PHENIX_CITY, 'Phenix City city Mayor'],
      [TALLASSEE, 'Tallassee city Mayor'],
      [MILLBROOK, 'Millbrook city Mayor'],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(withoutQuote(rows), title).toEqual(MAYOR);
      expect(
        rows.map((r) => r[3]?.slice(0, 40)),
        title,
      ).toEqual([
        'The mayor shall be the chief executive o',
        '(a) Except as provided in subsection (b)',
      ]);
    }
  });

  it('terms start as the law says', () => {
    // 11-46-21(c): officers elected at the regular election take office on the first Monday in
    // November after it; the 2029 election (28 August) seats them on Monday 5 November 2029.
    const rule = { month: 11, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 0 };
    for (const key of ['municipal-mayor', 'municipal-council', 'tallassee-council-ward']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([
        rule,
        'Code of Ala. 1975, 11-46-21(c)',
      ]);
    }
    const mayor = entry('municipal-mayor').term_start;
    expect(mayor === null ? null : termStartDate(mayor.value, 2029)).toBe('2029-11-05');
  });
});
