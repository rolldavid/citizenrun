// Maryland's municipal family (D-950): the fragment `data/templates/md/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units: Baltimore
// city (24510), Frederick city and Walkersville town (Frederick County, 24021), Gaithersburg city,
// Rockville city and Chevy Chase Section Three village (Montgomery County, 24031) and Bowie city
// (Prince George's County, 24033) in `main/`, and Hagerstown city (Washington County, 24043) in
// `hagerstown/`. Every expected value below is written by hand from the fragment, its cited
// sections and the saved listing rows, never computed by the code under test. Only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { mdMunicipalPart } from '@citizenrun/rules/states/md/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'municipal.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'md',
  'municipal',
);

// The listing's political description: CITY, TOWN and VILLAGE, all unit type 2 - MUNICIPAL.
const BALTIMORE = 'census:208246'; // population 568,271
const FREDERICK = 'census:166390'; // population 89,537
const GAITHERSBURG = 'census:166400'; // population 70,686
const ROCKVILLE = 'census:166402'; // population 68,417
const BOWIE = 'census:128046'; // population 58,421
const HAGERSTOWN = 'census:211246'; // population 43,909
const WALKERSVILLE = 'census:128038'; // population 6,535
const CHEVY_CHASE_3 = 'census:166406'; // population 802

let fragment: FragmentTemplate;
let main: PilotRun;
let hagerstown: PilotRun;
let dir: string;

/**
 * The stubbed legislature, federal block and party committee name the fixture template's ids,
 * which another family of the state exports: a stub part answers them with nothing, so the
 * template validates and only this family's offices are asserted.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  return {
    family: 'stub',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  const rules = composeStateRules({
    state: 'MD',
    // The family test runs on the federal list; the state's holidays are the statewide family's.
    holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
    parts: [mdMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'md-municipal-'));
  const templatePath = join(dir, 'md.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  const run = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(join(FIXTURES, folder)),
      today: TODAY,
      now: NOW,
    });
  main = await run('main');
  hagerstown = await run('hagerstown');
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean, district: string];

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(run, office(run, jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

const byTitle = (a: Row, b: Row) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

describe('Maryland municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MD' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...mdMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...mdMunicipalPart.trackSets].sort(),
    );
    // Maryland has no township government: the one type is the municipality, unit type 2.
    expect(
      fragment.template.government_types.map((t) => [t.key, t.kind, t.unit_type_codes]),
    ).toEqual([['municipality', 'city', [2]]]);
  });

  it('Baltimore City takes its city offices', () => {
    // Charter Art. III § 2(b): fourteen members, one from each of fourteen districts; no council
    // district layer is loaded, so each district stands in through the city's own place.
    const districts: Row[] = [];
    for (let n = 1; n <= 14; n += 1) {
      districts.push([
        `Baltimore city City Council Member, District ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${BALTIMORE}:district-${String(n)}`,
      ]);
    }
    const city = 'tiger:place:2404000';
    expect(rows(main, BALTIMORE)).toEqual(
      [
        ...districts,
        ['Baltimore city City Council President', 'city-council', 1, false, city] as Row,
        ['Baltimore city Comptroller', 'city-officer', 1, false, city] as Row,
        ['Baltimore city Mayor', 'mayor', 1, false, city] as Row,
      ].sort(byTitle),
    );
  });

  it('the charter cities take their own offices', () => {
    expect(rows(main, FREDERICK)).toEqual([
      ['Frederick city Board of Aldermen', 'city-council', 5, false, 'tiger:place:2430325'],
      ['Frederick city Mayor', 'mayor', 1, false, 'tiger:place:2430325'],
    ]);
    expect(rows(main, GAITHERSBURG)).toEqual([
      ['Gaithersburg city Council', 'city-council', 5, false, 'tiger:place:2431175'],
      ['Gaithersburg city Mayor', 'mayor', 1, false, 'tiger:place:2431175'],
    ]);
    expect(rows(main, ROCKVILLE)).toEqual([
      ['Rockville city Council', 'city-council', 6, false, 'tiger:place:2467675'],
      ['Rockville city Mayor', 'mayor', 1, false, 'tiger:place:2467675'],
    ]);
    // Bowie § 30: four members from Council Districts 1 to 4 and two at large.
    const bowie = 'tiger:place:2408775';
    expect(rows(main, BOWIE)).toEqual([
      [
        'Bowie city Council Member, District 1',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-1`,
      ],
      [
        'Bowie city Council Member, District 2',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-2`,
      ],
      [
        'Bowie city Council Member, District 3',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-3`,
      ],
      [
        'Bowie city Council Member, District 4',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-4`,
      ],
      ['Bowie city Council Members At Large', 'city-council', 2, false, bowie],
      ['Bowie city Mayor', 'mayor', 1, false, bowie],
    ]);
    expect(rows(hagerstown, HAGERSTOWN)).toEqual([
      ['Hagerstown city Council', 'city-council', 5, false, 'tiger:place:2436075'],
      ['Hagerstown city Mayor', 'mayor', 1, false, 'tiger:place:2436075'],
    ]);
  });

  it('an unread municipality gets its legislative body placeholder', () => {
    // No charter of Walkersville or Chevy Chase Section Three was read, so each gets exactly one
    // office from the `municipal-legislative-body` entry (08 section 5.6 rule 2, PIPE-expand step 2)
    // and no PIPE-expand step 3 placeholder beside it.
    for (const [key, name, district] of [
      [WALKERSVILLE, 'Walkersville town', 'tiger:place:2481275'],
      [CHEVY_CHASE_3, 'Chevy Chase Section Three village', 'tiger:place:2416730'],
    ] as const) {
      expect(rows(main, key), name).toEqual([
        [`${name} Legislative Body`, 'city-council', 1, true, district],
      ]);
      const [body] = officesOf(main, key);
      expect([
        body?.body_size,
        body?.seats_up_next,
        body?.term_years,
        body?.partisan,
        body?.pay_annual_cents,
        body?.filing_fee_cents,
        body?.signatures_required,
        body?.where_to_file,
      ]).toEqual([null, null, null, null, null, null, null, null]);
      expect(electionsOf(main, body?.slug ?? '')).toEqual([]);
    }
    // A municipality with its own council entries gets no placeholder for the body.
    for (const key of [BALTIMORE, FREDERICK, GAITHERSBURG, ROCKVILLE, BOWIE]) {
      expect(officesOf(main, key).filter((o) => o.placeholder)).toEqual([]);
    }
    expect(officesOf(hagerstown, HAGERSTOWN).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Baltimore City: the presidential primary on the fourth Tuesday in April (Election Law
    // 8-201(b)) for each principal party, and the general election in November (Charter).
    const baltimore2028: [string, string, string | null][] = [
      ['2028-04-25', 'primary', 'democratic'],
      ['2028-04-25', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ];
    for (const title of [
      'Baltimore city Mayor',
      'Baltimore city Comptroller',
      'Baltimore city City Council President',
      'Baltimore city City Council Member, District 7',
    ]) {
      expect(dates(main, BALTIMORE, title).slice(0, 3), title).toEqual(baltimore2028);
    }
    // The charter municipalities' days are their charters' (D-330): no election is made.
    for (const [run, key] of [
      [main, FREDERICK],
      [main, GAITHERSBURG],
      [main, ROCKVILLE],
      [main, BOWIE],
      [hagerstown, HAGERSTOWN],
    ] as const) {
      for (const o of officesOf(run, key)) {
        expect(electionsOf(run, o.slug), o.title).toEqual([]);
      }
    }
  });

  it("Baltimore City's candidates file under the Election Law Article", () => {
    const mayor = office(main, BALTIMORE, 'Baltimore city Mayor');
    const [primary, , general] = electionsOf(main, mayor.slug);
    // 5-303(a)(2): 9 p.m. on the 95th day before 25 April 2028; 5-401(b)(8): a $150 fee.
    expect(
      tracksOf(main, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2028-01-21', '21:00', 15_000]]);
    // 5-703(d)(1) and (f)(1): 5 p.m. on the first Monday in August; 5-303(c)(2): 5 p.m. on the
    // 7th day before early voting begins on the second Thursday before the election.
    expect(
      tracksOf(main, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]),
    ).toEqual([
      ['independent', '2028-08-07', '17:00', '2028-08-07'],
      ['write_in', '2028-10-19', '17:00', null],
    ]);
  });
});
