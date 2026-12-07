// Nebraska's courts fragment (data/templates/ne/courts.yaml) checked alone and expanded in process
// over the captured rows of Fillmore County (31059) and Sarpy County (31153) with the family's own
// rules part (D-950). Every expected value below is written by hand from the fragment, the capture's
// rows and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neCourtsPart } from '@citizenrun/rules/states/ne/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'courts');

const STATE_KEY = 'state:NE';
const FILLMORE = 'census:169496';
const SARPY = 'census:169515';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

/** Nebraska's 93 counties: GEOIDs 31001 to 31185 by odd numbers. */
const NE_COUNTIES = Array.from({ length: 93 }, (_, i) => `31${String(2 * i + 1).padStart(3, '0')}`);

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block, the party committee and the stubbed government types), which the courts part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      neCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      neCourtsPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NE',
    // The statewide family owns Nebraska's holidays; no date here is near a state-only one.
    holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
    parts: [neCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ne-courts-'));
  const templatePath = join(scratch, 'ne.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

const view = (key: string) =>
  courtOffices(key)
    .map(
      (o) =>
        [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key] as const,
    )
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

const SC_DISTRICTS = [1, 2, 3, 4, 5, 6];
const fallback = (n: number) =>
  `parent_fallback:state:NE:supreme-court-judicial-district-${String(n)}`;

describe('Nebraska courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'NE' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'NE',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it('every schedule and track set of the fragment is the part’s', () => {
    const courts = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));
    // The fragment's 31 statewide entries: the Chief Justice, the Supreme Court and the Court of
    // Appeals, 12 district courts, 12 county courts, 3 separate juvenile courts and the Workers'
    // Compensation Court.
    expect(courts).toHaveLength(31);
    expect(new Set(courts.map((e) => `${e.schedule}/${e.track_set}`))).toEqual(
      new Set(['ne_court_retention/ne_court_retention']),
    );
    for (const entry of courts) {
      expect(neCourtsPart.schedules).toContain(entry.schedule);
      expect(neCourtsPart.trackSets).toContain(entry.track_set);
      // Retention is on the nonpolitical ballot (24-815).
      expect(entry.partisan?.value, entry.key).toBe(false);
      expect(entry.stagger, entry.key).toEqual([]);
    }
  });

  it('the judicial districts divide every county once', () => {
    // 24-301.02: twelve district court judicial districts; 24-503: twelve county judge districts,
    // which differ in Fillmore (District No. 1 and No. 10) and Otoe (No. 1 and No. 2).
    for (const prefix of ['court-district-court-', 'court-county-court-']) {
      const sets = fragment.template.county_sets.filter((s) => s.id.startsWith(prefix));
      expect(sets.map((s) => s.id)).toEqual(
        Array.from({ length: 12 }, (_, i) => `${prefix}${String(i + 1)}`),
      );
      const members = sets.flatMap((s) => s.counties);
      expect([...members].sort(), prefix).toEqual(NE_COUNTIES);
    }
    const setOf = (prefix: string, geoid: string) =>
      fragment.template.county_sets.find(
        (s) => s.id.startsWith(prefix) && s.counties.includes(geoid),
      )?.id;
    expect(setOf('court-district-court-', '31059')).toBe('court-district-court-1');
    expect(setOf('court-county-court-', '31059')).toBe('court-county-court-10');
    expect(setOf('court-district-court-', '31131')).toBe('court-district-court-1');
    expect(setOf('court-county-court-', '31131')).toBe('court-county-court-2');
    // The judges: 24-301.02 gives 58 district judges, 24-503 gives 59 county judges.
    const seats = (prefix: string) =>
      fragment.template.statewide
        .filter((e) => e.key.startsWith(prefix))
        .reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    expect(seats('district-court-judge-')).toBe(58);
    expect(seats('county-court-judge-')).toBe(59);
    // 43-2,119 by population band: Douglas six, Lancaster four, Sarpy two.
    expect(
      fragment.template.statewide
        .filter((e) => e.key.startsWith('separate-juvenile-court-judge-'))
        .map((e) => [e.key, e.seats.count?.value, e.district?.county_union]),
    ).toEqual([
      ['separate-juvenile-court-judge-douglas', 6, 'court-separate-juvenile-douglas'],
      ['separate-juvenile-court-judge-lancaster', 4, 'court-separate-juvenile-lancaster'],
      ['separate-juvenile-court-judge-sarpy', 2, 'court-separate-juvenile-sarpy'],
    ]);
  });

  it('each saved unit expands to its offices', async () => {
    // Fillmore lies in district court District No. 1 and county judge District No. 10; Sarpy in
    // District No. 2 of both and has the Sarpy County Separate Juvenile Court. The capture holds no
    // other county, so the other unions are narrowed away with their entries.
    expect(view(STATE_KEY)).toEqual(
      [
        [
          'Chief Justice of the Nebraska Supreme Court',
          'state-appellate-judge',
          1,
          6,
          false,
          'tiger:state:31',
        ],
        ...SC_DISTRICTS.map(
          (n) =>
            [
              `Judge of the Nebraska Court of Appeals, Supreme Court Judicial District ${String(n)}`,
              'state-appellate-judge',
              1,
              6,
              false,
              fallback(n),
            ] as const,
        ),
        ...SC_DISTRICTS.map(
          (n) =>
            [
              `Judge of the Nebraska Supreme Court, Supreme Court Judicial District ${String(n)}`,
              'state-appellate-judge',
              1,
              6,
              false,
              fallback(n),
            ] as const,
        ),
        [
          'Judge of the County Court, County Judge District No. 10',
          'trial-judge',
          3,
          6,
          false,
          'county_union:NE:court-county-court-10',
        ],
        [
          'Judge of the County Court, County Judge District No. 2',
          'trial-judge',
          4,
          6,
          false,
          'county_union:NE:court-county-court-2',
        ],
        [
          'Judge of the District Court, Judicial District No. 1',
          'trial-judge',
          3,
          6,
          false,
          'county_union:NE:court-district-court-1',
        ],
        [
          'Judge of the District Court, Judicial District No. 2',
          'trial-judge',
          4,
          6,
          false,
          'county_union:NE:court-district-court-2',
        ],
        [
          "Judge of the Nebraska Workers' Compensation Court",
          'trial-judge',
          6,
          6,
          false,
          'tiger:state:31',
        ],
        [
          'Judge of the Separate Juvenile Court of Sarpy County',
          'trial-judge',
          2,
          6,
          false,
          'county_union:NE:court-separate-juvenile-sarpy',
        ],
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    // No court office sits on a county itself; both counties are in the capture.
    const units = await loadPilotUnits(FIXTURE);
    expect(units.jurisdictions.map((j) => j.source_key)).toEqual(
      expect.arrayContaining([FILLMORE, SARPY]),
    );
    expect(courtOffices(FILLMORE)).toEqual([]);
    expect(courtOffices(SARPY)).toEqual([]);
  });

  it('district judges sit on their county union', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:NE:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:NE:court-county-court-10',
      'county_union:NE:court-county-court-2',
      'county_union:NE:court-district-court-1',
      'county_union:NE:court-district-court-2',
      'county_union:NE:court-separate-juvenile-sarpy',
    ]);
  });

  it('judgeships have no election year the sources give', () => {
    // A six-year retention cycle on an every-even-year schedule, with no stagger: the seat's year
    // follows its judge's appointment, so no contest is written (D-923).
    for (const office of courtOffices(STATE_KEY)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('the rules give the retention general and the sitting judge’s request', () => {
    // As "State brief: Nebraska" asks of a Supreme Court office: its retention contest is the
    // general election, and its only paper is the judge's request (24-814), not a candidate's filing.
    const office = {
      state: 'NE',
      templateKey: 'supreme-court-judge',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'ne_court_retention',
      trackSet: 'ne_court_retention',
      staggerGroup: null,
      termYears: 6,
      payAnnualCents: 23185765,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office, year: 2026 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    expect(
      rules
        .filingTracks({ office, contest: { date: '2026-11-03', kind: 'general', party: null } })
        .map((t) => [t.track, t.closesOn.value]),
    ).toEqual([['incumbent', '2026-08-03']]);
  });
});
