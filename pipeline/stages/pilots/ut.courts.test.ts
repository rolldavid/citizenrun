// Utah's courts fragment (data/templates/ut/courts.yaml) checked alone and expanded in process over
// the captured rows of Morgan County (49029) and Kane County (49025) with the family's own rules part
// (D-950). Every expected value below is written by hand from the fragment, the capture's rows and
// the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utCourtsPart } from '@citizenrun/rules/states/ut/courts';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'courts');

const STATE_KEY = 'state:UT';
const MORGAN = 'census:114280';
const KANE = 'census:176436';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

/** Utah's 29 counties: GEOIDs 49001 to 49057 by odd numbers. */
const UT_COUNTIES = Array.from({ length: 29 }, (_, i) => `49${String(2 * i + 1).padStart(3, '0')}`);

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
      utCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      utCourtsPart.trackSets,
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
    state: 'UT',
    // The statewide family owns Utah's holidays; no date here is near a Utah-only one.
    holidays: (year) => ({ state: 'UT', year, holidays: federalHolidays(year) }),
    parts: [utCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ut-courts-'));
  const templatePath = join(scratch, 'ut.yaml');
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

const byTitle = (a: readonly unknown[], b: readonly unknown[]) =>
  String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

const view = (key: string) =>
  courtOffices(key)
    .map(
      (o) =>
        [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key] as const,
    )
    .sort(byTitle);

describe('Utah courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'UT' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'UT',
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
    // The Supreme Court, the Court of Appeals, the Business and Chancery Court, and the district and
    // juvenile courts of the eight judicial districts.
    expect(courts).toHaveLength(19);
    expect(new Set(courts.map((e) => `${e.schedule}/${e.track_set}`))).toEqual(
      new Set(['ut_court_retention/ut_court_retention']),
    );
    for (const entry of courts) {
      expect(utCourtsPart.schedules).toContain(entry.schedule);
      expect(utCourtsPart.trackSets).toContain(entry.track_set);
      // Retention is on the nonpartisan ballot (Utah Const. art. VIII, sec. 9).
      expect(entry.partisan?.value, entry.key).toBe(false);
      expect(entry.stagger, entry.key).toEqual([]);
    }
  });

  it('the judicial districts divide every county once', () => {
    // 78A-1-102(1): eight geographical divisions for the district and juvenile courts.
    const sets = fragment.template.county_sets.filter((s) => s.id.startsWith('court-'));
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 8 }, (_, i) => `court-judicial-district-${String(i + 1)}`),
    );
    expect(sets.flatMap((s) => s.counties).sort()).toEqual(UT_COUNTIES);
    const setOf = (geoid: string) => sets.find((s) => s.counties.includes(geoid))?.id;
    expect(setOf('49029')).toBe('court-judicial-district-2');
    expect(setOf('49025')).toBe('court-judicial-district-6');
    expect(setOf('49035')).toBe('court-judicial-district-3');
    // 78A-1-103 gives 81 district judges and 78A-1-104 gives 33 juvenile judges.
    const seats = (prefix: string) =>
      fragment.template.statewide
        .filter((e) => e.key.startsWith(prefix))
        .reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    expect(seats('district-court-judge-')).toBe(81);
    expect(seats('juvenile-court-judge-')).toBe(33);
    for (const prefix of ['district-court-judge-', 'juvenile-court-judge-']) {
      expect(
        fragment.template.statewide
          .filter((e) => e.key.startsWith(prefix))
          .map((e) => e.district?.county_union),
      ).toEqual(sets.map((s) => s.id));
    }
  });

  it('each saved unit expands to its offices', async () => {
    // Morgan lies in the Second Judicial District and Kane in the Sixth. The capture holds no other
    // county, so the other unions are narrowed away with their entries.
    expect(view(STATE_KEY)).toEqual(
      (
        [
          [
            'Judge of the District Court, Second Judicial District',
            'trial-judge',
            14,
            6,
            false,
            'county_union:UT:court-judicial-district-2',
          ],
          [
            'Judge of the District Court, Sixth Judicial District',
            'trial-judge',
            2,
            6,
            false,
            'county_union:UT:court-judicial-district-6',
          ],
          [
            'Judge of the Juvenile Court, Second Judicial District',
            'trial-judge',
            6,
            6,
            false,
            'county_union:UT:court-judicial-district-2',
          ],
          [
            'Judge of the Juvenile Court, Sixth Judicial District',
            'trial-judge',
            2,
            6,
            false,
            'county_union:UT:court-judicial-district-6',
          ],
          [
            'Judge of the Utah Business and Chancery Court',
            'trial-judge',
            1,
            6,
            false,
            'tiger:state:49',
          ],
          [
            'Judge of the Utah Court of Appeals',
            'state-appellate-judge',
            9,
            6,
            false,
            'tiger:state:49',
          ],
          [
            'Justice of the Utah Supreme Court',
            'state-appellate-judge',
            7,
            10,
            false,
            'tiger:state:49',
          ],
        ] as const
      )
        .slice()
        .sort(byTitle),
    );
    const units = await loadPilotUnits(FIXTURE);
    expect(units.jurisdictions.map((j) => j.source_key)).toEqual(
      expect.arrayContaining([MORGAN, KANE]),
    );
    // No court office sits on a county itself.
    expect(courtOffices(MORGAN)).toEqual([]);
    expect(courtOffices(KANE)).toEqual([]);
  });

  it('district and juvenile judges sit on their county union', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:UT:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:UT:court-judicial-district-2',
      'county_union:UT:court-judicial-district-6',
    ]);
  });

  it('judgeships have no election year the sources give', () => {
    // Each seat's retention year follows its judge's appointment (20A-12-201(1)): with no stagger
    // the template names no year, so no contest is written (D-923).
    for (const office of courtOffices(STATE_KEY)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('the rules give the retention general and the sitting judge’s declaration', () => {
    const office = {
      state: 'UT',
      templateKey: 'supreme-court-justice',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'ut_court_retention',
      trackSet: 'ut_court_retention',
      staggerGroup: null,
      termYears: 10,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office, year: 2026 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    expect(
      rules
        .filingTracks({ office, contest: { date: '2026-11-03', kind: 'general', party: null } })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.fee?.value]),
    ).toEqual([['incumbent', '2026-07-01', '2026-07-15', { kind: 'fixed', cents: 5000 }]]);
  });
});
