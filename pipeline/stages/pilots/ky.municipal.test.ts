// Kentucky's municipal family (D-950): the fragment `data/templates/ky/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Jefferson County (21111) and Fayette County (21067): the Louisville/Jefferson County metro
// government, the Lexington-Fayette urban county government, Jeffersontown (a city of 29,388) and
// Kingsley (a city of 400). Every expected value below is written by hand from the fragment, the
// capture's rows and the rules, never computed by the code under test. Only this family's offices
// (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { kyMunicipalPart } from '@citizenrun/rules/states/ky/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LOUISVILLE = 'census:165866';
const LEXINGTON = 'census:165831';
const JEFFERSONTOWN = 'census:165865';
const KINGSLEY = 'census:105400';
const ALL = [LOUISVILLE, LEXINGTON, JEFFERSONTOWN, KINGSLEY];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ky_state_general', 'ky_state_primary'],
  trackSets: ['ky_partisan', 'ky_nonpartisan', 'ky_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ky-municipal-'));
  const templatePath = join(dir, 'ky.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'KY',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'KY', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, kyMunicipalPart],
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

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, `${key} ${title}`).toBeDefined();
  return found;
}

/**
 * The elections in the window (today less 400 days to today plus 1,095 days), worked by hand: the
 * primaries on May 19, 2026 and May 16, 2028 (the Tuesdays after the third Mondays of May, the 18th
 * and the 15th) and the regular elections on November 3, 2026 and November 7, 2028 (the Tuesdays
 * after the first Mondays of November).
 */
const PARTISAN: [string, string, string | null][] = [
  ['2026-05-19', 'primary', 'democratic'],
  ['2026-05-19', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
  ['2028-05-16', 'primary', 'democratic'],
  ['2028-05-16', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

const LOUISVILLE_NAME = 'Louisville/Jefferson County metro government';
const LEXINGTON_NAME = 'Lexington-Fayette urban county';

describe('Kentucky municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'KY' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...kyMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...kyMunicipalPart.trackSets].sort(),
    );
    // Kentucky has no townships.
    expect(fragment.template.government_types.filter((t) => t.kind === 'township')).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    for (const [key, name] of [
      [JEFFERSONTOWN, 'Jeffersontown city'],
      [KINGSLEY, 'Kingsley city'],
    ] as const) {
      // A legislative body of six to twelve members set by ordinance (KRS 83A.030(1)) takes the
      // body's placeholder.
      expect(rows(key), name).toEqual([
        [`${name} City Legislative Body`, 'city-council', 1, true],
        [`${name} Mayor`, 'mayor', 1, false],
      ]);
    }
  });

  it('Louisville Metro and Lexington-Fayette take their offices', () => {
    const louisville = rows(LOUISVILLE);
    // 26 council districts (KRS 67C.103(2)) and the mayor.
    expect(louisville).toHaveLength(27);
    expect(louisville.filter((r) => r[1] === 'mayor')).toEqual([
      [`${LOUISVILLE_NAME} Mayor`, 'mayor', 1, false],
    ]);
    const districts = louisville.filter((r) => r[1] === 'city-council');
    expect(districts).toHaveLength(26);
    expect(districts.map((r) => r[0]).sort()).toEqual(
      Array.from(
        { length: 26 },
        (_, i) => `${LOUISVILLE_NAME} Council Member, District ${String(i + 1)}`,
      ).sort(),
    );
    expect(districts.every((r) => r[2] === 1 && !r[3])).toBe(true);
    // A by-district or at-large office of the generic city does not reach the metro government.
    expect(louisville.some((r) => r[0].includes('City Legislative Body'))).toBe(false);

    const lexington = rows(LEXINGTON);
    // Twelve district members, three at large (the vice mayor and two members) and the mayor's
    // placeholder: 15 members, as the government's page says.
    expect(lexington).toHaveLength(14);
    expect(lexington.filter((r) => r[1] === 'mayor')).toEqual([
      [`${LEXINGTON_NAME} Mayor`, 'mayor', 1, true],
    ]);
    expect(lexington.filter((r) => r[0].endsWith('At-Large'))).toEqual([
      [`${LEXINGTON_NAME} Council Member At-Large`, 'city-council', 3, false],
    ]);
    const lexDistricts = lexington.filter((r) => r[0].includes(', District '));
    expect(lexDistricts.map((r) => r[0]).sort()).toEqual(
      Array.from(
        { length: 12 },
        (_, i) => `${LEXINGTON_NAME} Council Member, District ${String(i + 1)}`,
      ).sort(),
    );
  });

  it('two-year legislative bodies are elected at every regular election', () => {
    for (const [key, title] of [
      [JEFFERSONTOWN, 'Jeffersontown city City Legislative Body'],
      [KINGSLEY, 'Kingsley city City Legislative Body'],
    ] as const) {
      expect(datesOf(officeTitled(key, title)?.slug ?? ''), title).toEqual(PARTISAN);
    }
  });

  it('four-year offices and the two governments wait for a derived cycle', () => {
    // No saved unit has a result-derived cycle, and no source anchors a mayor's four-year years or
    // the two governments' cycles (D-923): none of those offices gets an election.
    for (const key of ALL) {
      for (const o of officesOf(run, key)) {
        if (o.office_type_id === 'mayor' || key === LOUISVILLE || key === LEXINGTON) {
          expect(datesOf(o.slug), o.title).toEqual([]);
        }
      }
    }
  });

  it('the 2028 papers are due at 4 p.m. on January 7 and June 6', () => {
    // Wednesday November 3, 2027 follows Monday November 1; Friday January 7, 2028 follows Monday
    // January 3; Tuesday June 6, 2028 follows Monday June 5. The county clerk's fee is $50.00
    // (KRS 64.012(1)(v)); the nominating papers need no petition signers.
    const body = officeTitled(KINGSLEY, 'Kingsley city City Legislative Body');
    const elections = electionsOf(run, body?.slug ?? '');
    const at = (date: string, kind: string, party: string | null) =>
      elections.find((e) => e.election_date === date && e.kind === kind && e.party === party)
        ?.source_key ?? '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.signatures,
      ]);
    expect(shape(at('2028-05-16', 'primary', 'democratic'))).toEqual([
      ['party_primary', '2027-11-03', '2028-01-07', '16:00', 5000, null],
    ]);
    expect(shape(at('2028-05-16', 'primary', 'republican'))).toEqual([
      ['party_primary', '2027-11-03', '2028-01-07', '16:00', 5000, null],
    ]);
    expect(shape(at('2028-11-07', 'general', null))).toEqual([
      ['independent', '2027-11-03', '2028-06-06', '16:00', 5000, null],
    ]);
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
