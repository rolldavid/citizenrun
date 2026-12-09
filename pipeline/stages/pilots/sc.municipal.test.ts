// South Carolina's municipal family (D-950): the fragment `data/templates/sc/municipal.yaml`
// checked alone and validated, through `fragmentTemplateForTest`, with the family's rules part,
// and expanded over the captured units of Charleston, North Charleston and McClellanville
// (Charleston County) and Columbia (Richland County). Every expected value below is written by
// hand from the fragment and its cited sections (S.C. Code §§ 5-15-20, 5-15-50, 5-31-210,
// 5-31-220) and the cities' own publications, never computed by the code under test. Only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  SC_MUNI_LOCAL_DATE,
  SC_MUNI_LOCAL_FILING,
  scMunicipalPart,
} from '@citizenrun/rules/states/sc/municipal';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'municipal');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const CHARLESTON = 'census:174889'; // the state's most populous municipality
const NORTH_CHARLESTON = 'census:174894';
const MCCLELLANVILLE = 'census:174890'; // a town whose council was not read
const COLUMBIA = 'census:174959';

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'SC',
  holidays: (year) => ({ state: 'SC', year, holidays: federalHolidays(year) }),
  parts: [scMunicipalPart],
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
  tmp = await mkdtemp(join(tmpdir(), 'sc-municipal-'));
  const templatePath = join(tmp, 'sc.yaml');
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

function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

function byTitle(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('South Carolina municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'SC' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'SC',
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
      [...scMunicipalPart.schedules, ...scMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('sc_muni_'), id).toBe(true);
    }
  });

  it('writes the municipality type only, with a mayor, the read councils and the council placeholder', () => {
    // South Carolina's general-purpose local governments are counties and municipalities: no
    // township type. Every municipality elects its mayor at large (§ 5-15-20).
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.offices.map((o) => o.key),
      ]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        true,
        [
          'mayor',
          'charleston-council',
          'charleston-commissioner-of-public-works',
          'north-charleston-council',
          'columbia-council-district',
          'columbia-council-at-large',
          'city-council-placeholder',
        ],
      ],
    ]);
    const offices = municipalTypes()[0]?.offices ?? [];
    const entry = (key: string) => offices.find((o) => o.key === key);
    const mayor = entry('mayor');
    expect([
      mayor?.applies_to,
      mayor?.seats.count?.value,
      mayor?.term_years,
      mayor?.partisan,
      mayor?.schedule,
      mayor?.track_set,
    ]).toEqual([null, 1, null, null, SC_MUNI_LOCAL_DATE, SC_MUNI_LOCAL_FILING]);
    // §§ 5-9-20, 5-11-20 and 5-13-20 leave the council's size to the form and the municipality:
    // the placeholder entry of 08 section 5.6 rule 2, for every unit with no read council.
    const placeholder = entry('city-council-placeholder');
    expect([
      placeholder?.office_type,
      placeholder?.applies_to,
      placeholder?.placeholder,
      placeholder?.seats,
      placeholder?.body_size,
      placeholder?.stagger,
      placeholder?.term_years,
      placeholder?.partisan,
      placeholder?.pay,
      placeholder?.schedule,
      placeholder?.track_set,
    ]).toEqual([
      'city-council',
      null,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      null,
      null,
      null,
      SC_MUNI_LOCAL_DATE,
      SC_MUNI_LOCAL_FILING,
    ]);
    // § 5-31-220: three elected commissioners of public works in a city of 50,000 or more, each
    // for six years (§ 5-31-210), serving without compensation.
    const cpw = entry('charleston-commissioner-of-public-works');
    expect([
      cpw?.office_type,
      cpw?.applies_to?.name_pattern,
      cpw?.seats.count?.value,
      cpw?.term_years?.value,
      cpw?.partisan?.value,
      cpw?.pay,
    ]).toEqual([
      'city-officer',
      '^Charleston city$',
      3,
      6,
      false,
      expect.objectContaining({ kind: 'none', amount_cents: 0 }),
    ]);
  });

  it('the calendar pages are the cities’ own election pages', () => {
    expect(
      fragment.template.calendar_pages.filter((page) => page.scope === 'city').map((p) => p.url),
    ).toEqual([
      'https://charleston-sc.gov/3193/2025-Municipal-Election-Information',
      'https://northcharleston.org/government/city_council/election.php',
    ]);
  });

  it('a municipality with a read charter: Charleston', () => {
    // Its mayor, one office per council district on districts drawn from the city (no
    // council-district layer), the commissioners of public works, and no council placeholder.
    expect(unitOffices(CHARLESTON)).toEqual(
      byTitle([
        ...Array.from({ length: 12 }, (_, i): Row => [
          `Charleston city City Council, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${CHARLESTON}:district-${String(i + 1)}`,
        ]),
        [
          'Charleston city Commissioner of Public Works',
          'city-officer',
          3,
          false,
          'tiger:place:4513330',
        ],
        ['Charleston city Mayor', 'mayor', 1, false, 'tiger:place:4513330'],
      ]),
    );
  });

  it('North Charleston gets its ten districts', () => {
    expect(unitOffices(NORTH_CHARLESTON)).toEqual(
      byTitle([
        ...Array.from({ length: 10 }, (_, i): Row => [
          `North Charleston city City Council, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${NORTH_CHARLESTON}:district-${String(i + 1)}`,
        ]),
        ['North Charleston city Mayor', 'mayor', 1, false, 'tiger:place:4550875'],
      ]),
    );
    const district = officesOf(run, NORTH_CHARLESTON).find((o) => o.title.endsWith('District 7'));
    expect([district?.term_years, district?.partisan]).toEqual([4, false]);
  });

  it('Columbia gets its four districts and two at-large seats', () => {
    expect(unitOffices(COLUMBIA)).toEqual(
      byTitle([
        ...[1, 2, 3, 4].map((n): Row => [
          `Columbia city City Council, District ${String(n)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${COLUMBIA}:district-${String(n)}`,
        ]),
        ['Columbia city City Council, At-Large', 'city-council', 2, false, 'tiger:place:4516000'],
        ['Columbia city Mayor', 'mayor', 1, false, 'tiger:place:4516000'],
      ]),
    );
  });

  it('a municipality without a read council gets the placeholder council', () => {
    // Exactly one city-council office from the placeholder entry (PIPE-expand step 2), with every
    // act-on field null, beside the mayor every municipality elects; no step 3 placeholder.
    expect(unitOffices(MCCLELLANVILLE)).toEqual([
      ['McClellanville town Mayor', 'mayor', 1, false, 'tiger:place:4543585'],
      ['McClellanville town Municipal Council', 'city-council', 1, true, 'tiger:place:4543585'],
    ]);
    const council = officesOf(run, MCCLELLANVILLE).find((o) => o.placeholder);
    expect([council?.term_years, council?.partisan, council?.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('elections follow the schedules', () => {
    // Each governing body sets the day of its general elections (§ 5-15-50): no office of the
    // family has a computed election (D-330).
    for (const key of [CHARLESTON, NORTH_CHARLESTON, MCCLELLANVILLE, COLUMBIA]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });
});
