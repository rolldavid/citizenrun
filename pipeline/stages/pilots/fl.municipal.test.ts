// Florida's municipal family (D-950): the fragment `data/templates/fl/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Jacksonville and Baldwin (Duval County), Tampa and Plant City (Hillsborough
// County), Miami and Miami Shores (Miami-Dade County) and Orlando (Orange County). Every expected
// value below is written by hand from the fragment and its cited sources (Art. VIII, § 2(b),
// Fla. Const.; ss. 99.012 and 100.3605, F.S.; the four cities' own publications), never computed by
// the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  FL_MUNI_CHARTER,
  FL_MUNI_LOCAL_FILING,
  flMunicipalPart,
} from '@citizenrun/rules/states/fl/municipal';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'municipal');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

const JACKSONVILLE = 'census:101942'; // the consolidated government, typed as a city
const BALDWIN = 'census:161618'; // a town whose council was not read
const TAMPA = 'census:161633';
const PLANT_CITY = 'census:194759'; // a city whose council was not read
const MIAMI = 'census:194757';
const MIAMI_SHORES = 'census:161606'; // a village whose council was not read
const ORLANDO = 'census:161665';

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'FL',
  holidays: (year) => ({ state: 'FL', year, holidays: federalHolidays(year) }),
  parts: [flMunicipalPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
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
  tmp = await mkdtemp(join(tmpdir(), 'fl-municipal-'));
  const templatePath = join(tmp, 'fl.yaml');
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

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

function districts(unit: string, name: string, title: string, labels: readonly number[]): Row[] {
  return labels.map((n): Row => [
    `${name} ${title}, District ${String(n)}`,
    'city-council',
    1,
    false,
    `parent_fallback:${unit}:district-${String(n)}`,
  ]);
}

describe('Florida municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'FL' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'FL',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      municipalTypes().flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...flMunicipalPart.schedules, ...flMunicipalPart.trackSets].sort(),
    );
    expect([...named].sort()).toEqual([FL_MUNI_CHARTER, FL_MUNI_LOCAL_FILING]);
  });

  it('writes the municipality type only, with the read cities and no placeholder entry', () => {
    // Florida's general-purpose local governments are counties and municipalities: no township
    // type. Every entry is narrowed to one city (Art. VIII, § 2(b) leaves the body to the charter).
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.elected.citation,
        type.offices.map((o) => [o.key, o.office_type, o.applies_to?.name_pattern ?? null]),
      ]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        true,
        'Art. VIII, § 2(b), Fla. Const.',
        [
          ['jacksonville-mayor', 'mayor', '^Jacksonville city$'],
          ['jacksonville-council-district', 'city-council', '^Jacksonville city$'],
          ['jacksonville-council-at-large', 'city-council', '^Jacksonville city$'],
          ['miami-mayor', 'mayor', '^Miami city$'],
          ['miami-commission', 'city-council', '^Miami city$'],
          ['tampa-mayor', 'mayor', '^Tampa city$'],
          ['tampa-council-at-large', 'city-council', '^Tampa city$'],
          ['tampa-council-district-4', 'city-council', '^Tampa city$'],
          ['tampa-council-district-5', 'city-council', '^Tampa city$'],
          ['tampa-council-district-6', 'city-council', '^Tampa city$'],
          ['tampa-council-district-7', 'city-council', '^Tampa city$'],
          ['orlando-mayor', 'mayor', '^Orlando city$'],
          ['orlando-commission', 'city-council', '^Orlando city$'],
        ],
      ],
    ]);
    const offices = municipalTypes()[0]?.offices ?? [];
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
    // Term limits only where the city's own publication states one as a number of terms.
    expect(
      offices.map((o) => [o.key, o.term_years?.value ?? null, o.term_limit_terms?.value ?? null]),
    ).toEqual([
      ['jacksonville-mayor', 4, 2],
      ['jacksonville-council-district', 4, null],
      ['jacksonville-council-at-large', 4, null],
      ['miami-mayor', null, null],
      ['miami-commission', 4, null],
      ['tampa-mayor', 4, 2],
      ['tampa-council-at-large', 4, 2],
      ['tampa-council-district-4', 4, 2],
      ['tampa-council-district-5', 4, 2],
      ['tampa-council-district-6', 4, 2],
      ['tampa-council-district-7', 4, 2],
      ['orlando-mayor', 4, null],
      ['orlando-commission', 4, null],
    ]);
    // Pay is each city's (set by its charter or ordinance); partisanship is not stated by a source read.
    for (const o of offices) {
      expect([o.key, o.pay, o.partisan, o.powers], o.key).toEqual([
        o.key,
        { local: true },
        null,
        [],
      ]);
    }
  });

  it('resign-to-run is a cited restriction', () => {
    // s. 99.012(1)(a) makes every person who exercises municipal power an officer; (3)(a) and
    // (4)(a) require the resignation.
    for (const o of municipalTypes()[0]?.offices ?? []) {
      expect(
        o.job_restrictions.map((r) => [r.kind, r.citation, r.source_url]),
        o.key,
      ).toEqual([
        [
          'resign_to_run',
          's. 99.012(3)(a), F.S.',
          'https://www.flsenate.gov/Laws/Statutes/2026/99.012',
        ],
        [
          'resign_to_run',
          's. 99.012(4)(a), F.S.',
          'https://www.flsenate.gov/Laws/Statutes/2026/99.012',
        ],
      ]);
    }
  });

  it('the calendar pages are the cities’ own election pages', () => {
    expect(
      fragment.template.calendar_pages.filter((page) => page.scope === 'city').map((p) => p.url),
    ).toEqual([
      'https://www.orlando.gov/Our-Government/Records-and-Documents/Election-Information',
      'https://www.miami.gov/My-Government/Elections/Elections-Frequently-Asked-Questions-FAQs',
    ]);
  });

  it('Jacksonville, the consolidated government, takes its mayor and nineteen council seats', () => {
    expect(unitOffices(JACKSONVILLE)).toEqual(
      byTitle([
        ...districts(
          JACKSONVILLE,
          'Jacksonville city',
          'City Council',
          [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
        ),
        [
          'Jacksonville city City Council, At-Large',
          'city-council',
          5,
          false,
          'tiger:place:1235000',
        ],
        ['Jacksonville city Mayor', 'mayor', 1, false, 'tiger:place:1235000'],
      ]),
    );
    const mayor = officesOf(run, JACKSONVILLE).find((o) => o.office_type_id === 'mayor');
    expect([mayor?.term_years, mayor?.term_limit_terms, mayor?.partisan]).toEqual([4, 2, null]);
  });

  it('Miami takes its mayor and five district commissioners', () => {
    expect(unitOffices(MIAMI)).toEqual(
      byTitle([
        ...districts(MIAMI, 'Miami city', 'City Commission', [1, 2, 3, 4, 5]),
        ['Miami city Mayor', 'mayor', 1, false, 'tiger:place:1245000'],
      ]),
    );
  });

  it('Tampa takes its mayor, three at-large seats and Districts 4 to 7', () => {
    expect(unitOffices(TAMPA)).toEqual(
      byTitle([
        ...districts(TAMPA, 'Tampa city', 'City Council', [4, 5, 6, 7]),
        ['Tampa city City Council, At-Large', 'city-council', 3, false, 'tiger:place:1271000'],
        ['Tampa city Mayor', 'mayor', 1, false, 'tiger:place:1271000'],
      ]),
    );
  });

  it('Orlando takes its mayor and six district commissioners', () => {
    expect(unitOffices(ORLANDO)).toEqual(
      byTitle([
        ...districts(ORLANDO, 'Orlando city', 'City Commissioner', [1, 2, 3, 4, 5, 6]),
        ['Orlando city Mayor', 'mayor', 1, false, 'tiger:place:1253000'],
      ]),
    );
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // No entry applies to a municipality whose charter was not read, and the body is its type's
    // only elected body: one placeholder office decided for the unit (PIPE-expand step 3), with
    // the unit's name as its title and every act-on field null.
    for (const [key, name, place] of [
      [BALDWIN, 'Baldwin town', '1203250'],
      [PLANT_CITY, 'Plant City city', '1257550'],
      [MIAMI_SHORES, 'Miami Shores village', '1245175'],
    ] as const) {
      expect(unitOffices(key), name).toEqual([
        [name, 'city-council', 1, true, `tiger:place:${place}`],
      ]);
      const office = officesOf(run, key)[0];
      expect(
        [office?.term_years, office?.partisan, office?.pay_annual_cents, office?.body_size],
        name,
      ).toEqual([null, null, null, null]);
    }
  });

  it('elections follow the schedules', () => {
    // Each charter or ordinance sets the municipal election days (s. 100.3605(2)): no office of
    // the family has a computed election (D-330), and a placeholder has none.
    for (const key of [JACKSONVILLE, BALDWIN, TAMPA, PLANT_CITY, MIAMI, MIAMI_SHORES, ORLANDO]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });
});
