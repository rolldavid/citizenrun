// Alaska's courts fragment (data/templates/ak/courts.yaml) checked alone and expanded in process over
// the saved state unit with the family's own rules part (D-950). Every expected value below is
// written by hand from the fragment, the saved unit and the cited sections, never computed by the
// code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akRules } from '@citizenrun/rules/states/ak';
import { akCourtsPart } from '@citizenrun/rules/states/ak/courts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'courts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ak');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'courts');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);
const STATE_KEY = 'state:AK';
const STATE_DISTRICT = 'tiger:state:02';
const AS_15_35 =
  'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=15.35.010&secEnd=15.35.140';
const ROSTER = 'https://courts.alaska.gov/judges/index.htm';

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
      akCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      akCourtsPart.trackSets,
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
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AK',
    // The statewide family owns Alaska's holidays; no date here is moved by a holiday.
    holidays: (year) => ({ state: 'AK', year, holidays: federalHolidays(year) }),
    parts: [akCourtsPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'ak-courts-'));
  const templatePath = join(dir, 'ak.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

describe('Alaska courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'AK' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'AK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it('every schedule and track set of the fragment is the part’s', () => {
    const courts = courtEntries();
    // The Supreme Court (AS 22.05.020(a)) and the Court of Appeals (AS 22.07.010). The superior and
    // district courts' judges are held: their judicial districts are not unions of boroughs and
    // census areas (AS 22.10.010).
    expect(courts.map((e) => e.key)).toEqual(['supreme-court-justice', 'court-of-appeals-judge']);
    for (const entry of courts) {
      expect([entry.schedule, entry.track_set], entry.key).toEqual([
        'ak_court_retention',
        'ak_court_retention',
      ]);
      expect(akCourtsPart.schedules).toContain(entry.schedule);
      expect(akCourtsPart.trackSets).toContain(entry.track_set);
      // A nonpartisan ballot by judicial district (AS 15.15.030(10)).
      expect(entry.partisan?.value, entry.key).toBe(false);
      expect(entry.partisan?.citation, entry.key).toBe('AS 15.15.030(10)');
      // Which year a seat is up follows its judge's appointment: no stagger.
      expect(entry.stagger, entry.key).toEqual([]);
      // Rejected only by a majority of those voting on the question: half the votes retain.
      expect(entry.retention?.threshold_pct.value, entry.key).toBe(50);
      expect(entry.retention?.comparison, entry.key).toBe('at_least');
      expect(entry.term_start, entry.key).toBeNull();
      expect(entry.district, entry.key).toBeNull();
      expect(entry.pay, entry.key).toBeNull();
      expect([entry.wikidata_position, entry.roster_url], entry.key).toEqual([null, ROSTER]);
    }
    expect(courts.map((e) => [e.key, e.term_years?.value, e.term_years?.source_url])).toEqual([
      ['supreme-court-justice', 10, AS_15_35],
      ['court-of-appeals-judge', 8, AS_15_35],
    ]);
    expect(courts.map((e) => [e.key, e.seats.count?.value, e.seats.count?.citation])).toEqual([
      ['supreme-court-justice', 5, 'AS 22.05.020(a)'],
      ['court-of-appeals-judge', 4, 'AS 22.07.010'],
    ]);
    // Both forfeit the bench on filing for another elective office (AS 22.05.130, 22.07.080).
    expect(courts.map((e) => [e.key, e.job_restrictions.map((r) => [r.kind, r.citation])])).toEqual(
      [
        [
          'supreme-court-justice',
          [
            ['outside_employment_ban', 'AS 22.05.130'],
            ['resign_to_run', 'AS 22.05.130'],
          ],
        ],
        [
          'court-of-appeals-judge',
          [
            ['outside_employment_ban', 'AS 22.07.080'],
            ['resign_to_run', 'AS 22.07.080'],
          ],
        ],
      ],
    );
  });

  it('each saved unit expands to its offices', () => {
    // Both appellate courts sit on the state's own district, five and four seats.
    const view = courtOffices(STATE_KEY)
      .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key, o.partisan])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(view).toEqual([
      [
        'Judge of the Alaska Court of Appeals',
        'state-appellate-judge',
        4,
        8,
        STATE_DISTRICT,
        false,
      ],
      [
        'Justice of the Alaska Supreme Court',
        'state-appellate-judge',
        5,
        10,
        STATE_DISTRICT,
        false,
      ],
    ]);
    expect(run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id))).toHaveLength(2);
    // No placeholder: the fragment writes no government type.
    expect(
      run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id) && o.placeholder),
    ).toEqual([]);
  });

  it('judgeships have no election year the sources give', () => {
    // A ten- or eight-year retention cycle on an every-even-year schedule, with no stagger: the
    // seat's year follows its judge's appointment, so no contest is written (D-923).
    for (const office of courtOffices(STATE_KEY)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('trial judges wait for their judicial district unions', () => {
    // AS 22.10.010 bounds the four judicial districts by the 1959 election districts of art. XIV,
    // not by boroughs and census areas, so no court county set is written and no trial judge is
    // placed (held for a contract gap in the family record).
    expect(fragment.template.county_sets.filter((s) => s.id.startsWith('court-'))).toEqual([]);
    expect(courtEntries().filter((e) => e.office_type === 'trial-judge')).toEqual([]);
    expect(run.expand.offices.filter((o) => o.office_type_id === 'trial-judge')).toEqual([]);
  });

  it('the rules give the retention general and the sitting judge’s declaration', () => {
    // A Supreme Court office: its retention contest is the general election, and its only paper is
    // the justice's declaration for retention, due August 1 with a $100 fee (AS 15.35.040, 15.35.041).
    const office = {
      state: 'AK',
      templateKey: 'supreme-court-justice',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'ak_court_retention',
      trackSet: 'ak_court_retention',
      staggerGroup: null,
      termYears: 10,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office, year: 2026 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-11-03', 'retention', null],
    ]);
    expect(rules.contests({ office, year: 2027 })).toEqual([]);
    expect(
      rules
        .filingTracks({ office, contest: { date: '2026-11-03', kind: 'retention', party: null } })
        .map((t) => [
          t.track,
          t.opensOn?.value ?? null,
          t.closesOn.value,
          t.fee?.value,
          t.closesTime,
        ]),
    ).toEqual([['incumbent', null, '2026-08-01', { kind: 'fixed', cents: 10_000 }, null]]);
  });
});

// The statute pass on the merged template (data/templates/ak/, every family's fragment), expanded
// with the registered module over the same saved state unit. Alaska has no county-level court, no
// trial court the template can place yet (its judicial districts are bounded by the 1959 election
// districts, AS 22.10.010, and the trial judges are held) and no court term start that any section
// read states, so those cases have no subject here.
describe('Alaska statute pass, court', () => {
  const SUPREME_COURT = 'Justice of the Alaska Supreme Court';
  const COURT_OF_APPEALS = 'Judge of the Alaska Court of Appeals';
  const AS_22_05 =
    'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=22.05.010&secEnd=22.05.200';
  const AS_22_07 =
    'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=22.07.010&secEnd=22.07.100';
  const CONSTITUTION = 'https://ltgov.alaska.gov/information/alaskas-constitution/';
  // AS 22.05.010(a), as the Supreme Court entry writes it.
  const FINAL_APPELLATE = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote: 'The supreme court has final appellate jurisdiction in all actions and proceedings.',
    source_url: AS_22_05,
  };
  // AS 22.07.020(b), as the Court of Appeals entry writes it.
  const SENTENCE_APPEALS = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'Except as limited in AS 12.55.120, the court of appeals has jurisdiction to hear appeals of unsuspended sentences of imprisonment exceeding two years for a felony offense or 120 days for a misdemeanor offense imposed by the superior court on the grounds that the sentence is excessive, or a sentence of any length on the grounds that it is too lenient. The court of appeals, in the exercise of this jurisdiction, may modify the sentence as provided by law and the Constitution of the State of Alaska.',
    source_url: AS_22_07,
  };
  // Alaska Const. art. IV, sec. 11.
  const RETIREMENT = {
    kind: 'other',
    value: 'retires at the age of seventy',
    quote:
      'Justices and judges shall be retired at the age of seventy except as provided in this article.',
    source_url: CONSTITUTION,
  };

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: akRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, STATE_KEY).filter((o) => o.title === title);
    const [office] = found;
    if (found.length !== 1 || office === undefined) {
      throw new Error(`expected one office titled ${title}, found ${String(found.length)}`);
    }
    return office;
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  it('statute powers carry their quotes', () => {
    // The Court of Appeals hears sentence appeals and may modify the sentence the trial court
    // imposed: a power it holds with the trial courts (2).
    expect(powersOf(mergedOffice(COURT_OF_APPEALS).slug)).toEqual([SENTENCE_APPEALS]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Supreme Court holds final appellate jurisdiction (AS 22.05.010(a)), and
    // state-appellate-judge has no national default: the office carries only the statute's row.
    expect(powersOf(mergedOffice(SUPREME_COURT).slug)).toEqual([FINAL_APPELLATE]);
  });

  it('judges retire at seventy', () => {
    // The judicial article's retirement age reaches every justice and judge (art. IV, sec. 11).
    for (const title of [SUPREME_COURT, COURT_OF_APPEALS]) {
      expect(
        (mergedOffice(title).eligibility ?? [])
          .filter((item) => item.source_url === CONSTITUTION)
          .map((item) => ({
            kind: item.kind,
            value: item.value,
            quote: item.quote,
            source_url: item.source_url,
          })),
        title,
      ).toEqual([RETIREMENT]);
    }
  });
});
