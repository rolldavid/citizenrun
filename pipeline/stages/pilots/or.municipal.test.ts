// Oregon's municipal family (D-950): the fragment `data/templates/or/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Portland and Gresham (Multnomah County), Lonerock (Gilliam County, the
// state's least populous city) and Lakeview (Lake County, a town). Every expected value below is
// written by hand from the fragment and its cited sections (ORS 254.035, 254.056, 221.180, 246.021,
// 249.830; HB 4024 (2024) section 17b; Portland City Charter 2-102, 3-101, 3-102, 3-105), never
// computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  OR_MUNI_GENERAL,
  OR_MUNI_NONPARTISAN,
  orMunicipalPart,
} from '@citizenrun/rules/states/or/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'municipal');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const PORTLAND = 'census:211254'; // the state's most populous city
const GRESHAM = 'census:173685';
const LONEROCK = 'census:133214'; // the least populous
const LAKEVIEW = 'census:133221'; // a town

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'OR',
  holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
  parts: [orMunicipalPart],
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
  tmp = await mkdtemp(join(tmpdir(), 'or-municipal-'));
  const templatePath = join(tmp, 'or.yaml');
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

function unitOffices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function officeOf(key: string, type: string) {
  const found = officesOf(run, key).filter((o) => o.office_type_id === type);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${type} office of ${key}`);
  }
  return only;
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

function electionRows(slug: string) {
  return electionsOf(run, slug).map((e) => [
    e.election_date,
    e.kind,
    ...tracksOf(run, e.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
  ]);
}

describe('Oregon municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'OR' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'OR',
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
      [...orMunicipalPart.schedules, ...orMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('or_muni_'), id).toBe(true);
    }
  });

  it("writes the city type only, with Portland's offices and the council placeholder", () => {
    // Oregon has no township government: every municipal unit is a city (UNIT_TYPE 2).
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.elected.citation,
        type.offices.map((o) => o.key),
      ]),
    ).toEqual([
      [
        'city',
        'city',
        [2],
        true,
        'ORS 254.035(2)',
        ['portland-mayor', 'portland-auditor', 'portland-city-council', 'city-council'],
      ],
    ]);
    const [type] = municipalTypes();
    const [mayor, auditor, council, placeholder] = type?.offices ?? [];
    // Charter 3-101: the Mayor elected in November 2024 for four years; the Auditor for an initial
    // two years, then four; those elected take office on the January 1 following the general.
    expect([
      mayor?.applies_to?.name_pattern,
      mayor?.seats.count?.value,
      mayor?.term_years?.value,
      mayor?.stagger,
      mayor?.term_start?.value,
      mayor?.partisan?.value,
    ]).toEqual([
      '^Portland city$',
      1,
      4,
      [{ group: 'A', seats: 1, every: 4, first: 2024 }],
      { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      false,
    ]);
    expect([auditor?.office_type, auditor?.term_years?.value, auditor?.stagger]).toEqual([
      'city-officer',
      4,
      [{ group: 'A', seats: 1, every: 4, first: 2026 }],
    ]);
    // Charter 2-102: twelve Councilors, four districts of three.
    expect([
      council?.seats.arrangement,
      council?.seats.district_count?.value,
      council?.seats.per_district,
      council?.seats.label_pattern,
      council?.body_size?.value,
      council?.term_years?.value,
      council?.stagger,
    ]).toEqual(['by_district', 4, 3, 'District {n}', 12, 4, []]);
    // Every other city's council: the charter sets its size, so the placeholder entry.
    expect([
      placeholder?.applies_to,
      placeholder?.placeholder,
      placeholder?.seats,
      placeholder?.body_size,
      placeholder?.stagger,
      placeholder?.term_years,
      placeholder?.schedule,
      placeholder?.track_set,
      placeholder?.pay,
    ]).toEqual([
      null,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      null,
      OR_MUNI_GENERAL,
      OR_MUNI_NONPARTISAN,
      null,
    ]);
  });

  it('the calendar page is the Secretary of State candidate manual', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({
        url: 'https://sos.oregon.gov/elections/Documents/county-city-district-candidates.pdf',
        scope: 'city',
      }),
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(GRESHAM)).toEqual([
      ['Gresham city Council', 'city-council', 1, true, 'tiger:place:4131250'],
    ]);
    expect(unitOffices(LONEROCK)).toEqual([
      ['Lonerock city Council', 'city-council', 1, true, 'tiger:place:4143400'],
    ]);
    expect(unitOffices(LAKEVIEW)).toEqual([
      ['Lakeview town Council', 'city-council', 1, true, 'tiger:place:4140700'],
    ]);
    // Portland: its Mayor and Auditor, one three-seat office per council district on districts
    // drawn from the city (no council-district layer), and no council placeholder beside them.
    expect(unitOffices(PORTLAND)).toEqual([
      ['Portland city Auditor', 'city-officer', 1, false, 'tiger:place:4159000'],
      ...[1, 2, 3, 4].map((n) => [
        `Portland city Council, District ${String(n)}`,
        'city-council',
        3,
        false,
        `parent_fallback:${PORTLAND}:district-${String(n)}`,
      ]),
      ['Portland city Mayor', 'mayor', 1, false, 'tiger:place:4159000'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-04 to 2029-12-08. The general election is the first Tuesday
    // after the first Monday in November of each even year (ORS 254.056(1)); city candidates file
    // from the 15th day after the primary (the third Tuesday in May) to 5 p.m. on the 70th day
    // before the general (ORS 221.180(2), 246.021(1)), and from 2026 an elected incumbent by the
    // 77th day (HB 4024 (2024) section 17b).
    const y2026 = [
      '2026-11-03',
      'general',
      ['incumbent', '2026-06-03', '2026-08-18', '17:00'],
      ['nonpartisan', '2026-06-03', '2026-08-25', '17:00'],
    ];
    const y2028 = [
      '2028-11-07',
      'general',
      ['incumbent', '2028-05-31', '2028-08-22', '17:00'],
      ['nonpartisan', '2028-05-31', '2028-08-29', '17:00'],
    ];
    for (const key of [GRESHAM, LONEROCK, LAKEVIEW]) {
      expect(electionRows(officeOf(key, 'city-council').slug)).toEqual([y2026, y2028]);
    }
    // Portland's Mayor in 2028 (first 2024, every four years); its Auditor in 2026 (first 2026).
    expect(electionRows(officeOf(PORTLAND, 'mayor').slug)).toEqual([y2028]);
    expect(electionRows(officeOf(PORTLAND, 'city-officer').slug)).toEqual([y2026]);
    // A council district's four-year seats fall in the cycle its district number sets (charter
    // 3-101), which a by-district entry cannot give: no dated election.
    for (const office of officesOf(run, PORTLAND).filter(
      (o) => o.office_type_id === 'city-council',
    )) {
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });
});
