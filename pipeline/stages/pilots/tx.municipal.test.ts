// Texas's municipal family (D-950): the fragment `data/templates/tx/municipal.yaml` checked alone and
// validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over the
// captured units of Houston (Harris County), San Antonio (Bexar County), Quintana (Brazoria County,
// a town whose own governing body was not read) and Mustang (Navarro County, inactive in the
// listing). Every expected value below is written by hand from the fragment and its sources (the
// City of Houston's council page and official 2023 results, the San Antonio City Charter and City
// Clerk, Election Code § 41.001 and Local Gov't Code §§ 22.003, 23.023, 24.023 and 26.042), never
// computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  TX_MUNI_CHARTER_NOVEMBER,
  TX_MUNI_LOCAL_DATE,
  txMunicipalPart,
} from '@citizenrun/rules/states/tx/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'municipal');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const HOUSTON = 'census:176169'; // the state's most populous municipality
const SAN_ANTONIO = 'census:175988';
const QUINTANA = 'census:113552'; // a town whose governing body was not read
const MUSTANG = 'census:176321'; // inactive in the listing

/** The ids milestone 2 wrote, which the base keeps (Election Code §§ 41.001, 143.007). */
const BASE_IDS = ['tx_uniform_may', 'tx_uniform_november', 'tx_local'];

/** The part alone with the federal holiday list. */
const PART_RULES: StateRules = composeStateRules({
  state: 'TX',
  holidays: (year) => ({ state: 'TX', year, holidays: federalHolidays(year) }),
  parts: [txMunicipalPart],
});

/**
 * The part with the ids it does not declare stubbed: the base's ids the fragment names, and those of
 * the sections fragmentTemplateForTest stubs from the fixture template. Stubbed ids give no contest
 * and no track, so the stubbed sections validate.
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

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'tx-municipal-'));
  const templatePath = join(tmp, 'tx.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(PART_RULES, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  placeholder: boolean,
  district: string,
];

function byTitle(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function unitOffices(key: string): Row[] {
  return byTitle(
    officesOf(run, key).map((o): Row => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
      o.district_key,
    ]),
  );
}

function cityType() {
  const [type] = fragment.template.government_types.filter((t) => t.kind === 'city');
  return type;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];

describe('Texas municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'TX' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'TX',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's and the base's", () => {
    const named = new Set(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .flatMap((type) => type.offices.flatMap((entry) => [entry.schedule, entry.track_set])),
    );
    expect([...named].sort()).toEqual(
      [...txMunicipalPart.schedules, ...txMunicipalPart.trackSets, ...BASE_IDS].sort(),
    );
    for (const id of [...txMunicipalPart.schedules, ...txMunicipalPart.trackSets]) {
      expect(id.startsWith('tx_muni_'), id).toBe(true);
    }
  });

  it('writes the city type only, keeping every milestone 2 entry, with the read cities and the placeholder', () => {
    // Texas has no township government: the 2026 Census listing holds no township unit.
    const type = cityType();
    expect([type?.key, type?.kind, type?.unit_type_codes, type?.elected.value]).toEqual([
      'city',
      'city',
      [2],
      true,
    ]);
    expect(fragment.template.government_types.filter((t) => t.kind === 'township')).toEqual([]);
    expect(type?.offices.map((o) => o.key)).toEqual([
      'dallas-mayor',
      'dallas-council',
      'austin-mayor',
      ...Array.from({ length: 10 }, (_, i) => `austin-council-district-${String(i + 1)}`),
      'el-paso-mayor',
      ...Array.from({ length: 8 }, (_, i) => `el-paso-council-district-${String(i + 1)}`),
      'houston-mayor',
      'houston-controller',
      'houston-council-district',
      ...[1, 2, 3, 4, 5].map((n) => `houston-council-at-large-position-${String(n)}`),
      'san-antonio-mayor',
      'san-antonio-council-district',
      'city-governing-body',
    ]);
    const entry = (key: string) => type?.offices.find((o) => o.key === key);
    // Local Gov't Code §§ 22.031, 23.021 and 24.021 set the general-law bodies by type, which the
    // listing does not name, and a home-rule body is its charter's (§ 26.021): the placeholder
    // entry of 08 section 5.6 rule 2, for every city with no read council.
    const placeholder = entry('city-governing-body');
    expect([
      placeholder?.office_type,
      placeholder?.applies_to,
      placeholder?.placeholder,
      placeholder?.title,
      placeholder?.seats,
      placeholder?.body_size,
      placeholder?.stagger,
      placeholder?.term_years,
      placeholder?.partisan?.value,
      placeholder?.pay,
      placeholder?.schedule,
      placeholder?.track_set,
    ]).toEqual([
      'city-council',
      null,
      true,
      '{jurisdiction} Governing Body',
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      null,
      false,
      null,
      TX_MUNI_LOCAL_DATE,
      'tx_local',
    ]);
    const district = entry('houston-council-district');
    expect([
      district?.seats.district_count?.value,
      district?.seats.label_pattern,
      district?.term_years?.value,
      district?.term_limit_terms?.value,
      district?.term_start?.value,
      district?.schedule,
    ]).toEqual([
      11,
      'District {letter}',
      4,
      2,
      { month: 1, day: 2, nth_weekday: null, year_offset: 1 },
      TX_MUNI_CHARTER_NOVEMBER,
    ]);
    const sa = entry('san-antonio-council-district');
    expect([sa?.seats.district_count?.value, sa?.term_years, sa?.schedule]).toEqual([
      10,
      null,
      TX_MUNI_CHARTER_NOVEMBER,
    ]);
  });

  it('the calendar pages are the cities’ own election pages', () => {
    expect(
      fragment.template.calendar_pages.filter((page) => page.scope === 'city').map((p) => p.url),
    ).toEqual([
      'https://houstontx.gov/citysec/elections/electionsindex.html',
      'https://www.sa.gov/Directory/Departments/OCC/Government/Elections-Campaign-Finance/Elections',
      'https://www.sa.gov/Directory/Departments/OCC/Government/Elections-Campaign-Finance/Candidate',
    ]);
  });

  it('Houston gets its mayor, controller, eleven lettered districts and five at-large positions', () => {
    // The city's own offices (08 section 5.6 rule 1), and no placeholder beside its council.
    expect(unitOffices(HOUSTON)).toEqual(
      byTitle([
        ...LETTERS.map((letter): Row => [
          `Houston City Council Member, District ${letter}`,
          'city-council',
          1,
          false,
          `parent_fallback:${HOUSTON}:district-${letter.toLowerCase()}`,
        ]),
        ...[1, 2, 3, 4, 5].map((n): Row => [
          `Houston City Council Member, At-Large Position ${String(n)}`,
          'city-council',
          1,
          false,
          'tiger:place:4835000',
        ]),
        ['Houston City Controller', 'city-officer', 1, false, 'tiger:place:4835000'],
        ['Mayor of Houston', 'mayor', 1, false, 'tiger:place:4835000'],
      ]),
    );
    const mayor = officesOf(run, HOUSTON).find((o) => o.title === 'Mayor of Houston');
    expect([mayor?.term_years, mayor?.partisan]).toEqual([4, false]);
  });

  it('San Antonio gets its mayor and ten districts', () => {
    expect(unitOffices(SAN_ANTONIO)).toEqual(
      byTitle([
        ...Array.from({ length: 10 }, (_, i): Row => [
          `San Antonio City Council Member, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${SAN_ANTONIO}:district-${String(i + 1)}`,
        ]),
        ['Mayor of San Antonio', 'mayor', 1, false, 'tiger:place:4865000'],
      ]),
    );
  });

  it('a city without a read governing body gets the placeholder', () => {
    // Exactly one office from the placeholder entry (PIPE-expand step 2), with every act-on field
    // null; no step 3 placeholder.
    expect(unitOffices(QUINTANA)).toEqual([
      ['Quintana town Governing Body', 'city-council', 1, true, 'tiger:place:4860164'],
    ]);
    const body = officesOf(run, QUINTANA)[0];
    expect([body?.term_years, body?.pay_annual_cents]).toEqual([null, null]);
  });

  it('an inactive city gets no office', () => {
    expect(unitOffices(MUSTANG)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Houston's offices: 2 November 2027, four years after 7 November 2023 (outside the window of
    // 9 December 2026). San Antonio's: 6 November 2029, the City Clerk's next general election.
    // The placeholder's city sets its own day: no election (D-330).
    for (const office of officesOf(run, HOUSTON)) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([['2027-11-02', 'general', null]]);
    }
    for (const office of officesOf(run, SAN_ANTONIO)) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([['2029-11-06', 'general', null]]);
    }
    for (const office of officesOf(run, QUINTANA)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });
});
