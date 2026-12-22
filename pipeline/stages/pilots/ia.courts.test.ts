// Iowa's courts fragment (data/templates/ia/courts.yaml) checked alone and expanded in process over
// the captured rows of the state, Polk County (19153) and Johnson County (19103) with the family's
// own rules part (D-950). Every expected value below is written by hand from the fragment, the
// capture's rows and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import { iaCourtsPart } from '@citizenrun/rules/states/ia/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'courts');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

const STATE_KEY = 'state:IA';
const POLK = 'census:104326';
const JOHNSON = 'census:185367';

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
      iaCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      iaCourtsPart.trackSets,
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
    state: 'IA',
    // The statewide family owns Iowa's holidays; no date here is near an Iowa-only one.
    holidays: (year) => ({ state: 'IA', year, holidays: federalHolidays(year) }),
    parts: [iaCourtsPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'ia-courts-'));
  const templatePath = join(dir, 'ia.yaml');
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

describe('Iowa courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'IA' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'IA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it('every schedule and track set of the fragment is the part’s', () => {
    const courts = courtEntries();
    // The Supreme Court (602.4101) and the Court of Appeals (602.5102). The district court's
    // judicial officers wait for counts per judicial election district, which no cited source gives yet.
    expect(courts.map((e) => e.key)).toEqual(['supreme-court-justice', 'court-of-appeals-judge']);
    expect(new Set(courts.map((e) => `${e.schedule}/${e.track_set}`))).toEqual(
      new Set(['ia_court_retention/ia_court_retention']),
    );
    for (const entry of courts) {
      expect(iaCourtsPart.schedules).toContain(entry.schedule);
      expect(iaCourtsPart.trackSets).toContain(entry.track_set);
      // The judicial ballot is apart from the parties' (46.22).
      expect(entry.partisan?.value, entry.key).toBe(false);
      expect(entry.stagger, entry.key).toEqual([]);
      // More yes than no votes retain the judge (46.24(1)).
      expect(entry.retention?.threshold_pct.value, entry.key).toBe(50);
      expect(entry.retention?.comparison, entry.key).toBe('more_than');
      // A retained term runs from January 1 after the judicial election (46.16(1)(a)).
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
      expect(entry.district, entry.key).toBeNull();
    }
    expect(courts.map((e) => [e.key, e.wikidata_position, e.roster_url])).toEqual([
      [
        'supreme-court-justice',
        'Q104764560',
        'https://www.iowacourts.gov/iowa-courts/supreme-court/justices/',
      ],
      [
        'court-of-appeals-judge',
        null,
        'https://www.iowacourts.gov/iowa-courts/court-of-appeals/judges/',
      ],
    ]);
    expect(fragment.template.county_sets.filter((s) => s.id.startsWith('court-'))).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // Both appellate courts sit on the state's own district; Polk and Johnson counties get no court
    // office from this fragment.
    const view = courtOffices(STATE_KEY)
      .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key, o.partisan])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(view).toEqual([
      [
        'Judge of the Iowa Court of Appeals',
        'state-appellate-judge',
        9,
        6,
        'tiger:state:19',
        false,
      ],
      ['Justice of the Iowa Supreme Court', 'state-appellate-judge', 7, 8, 'tiger:state:19', false],
    ]);
    expect(courtOffices(POLK)).toEqual([]);
    expect(courtOffices(JOHNSON)).toEqual([]);
    expect(run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id))).toHaveLength(2);
  });

  it('judgeships have no election year the sources give', () => {
    // An eight- or six-year retention cycle on an every-even-year schedule, with no stagger: the
    // seat's year follows its judge's appointment, so no contest is written (D-923).
    for (const office of courtOffices(STATE_KEY)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('the rules give the retention general and the sitting judge’s declaration', () => {
    // A Supreme Court office: its retention contest is the general
    // election, and its only paper is the justice's declaration of candidacy (46.20).
    const office = {
      state: 'IA',
      templateKey: 'supreme-court-justice',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'ia_court_retention',
      trackSet: 'ia_court_retention',
      staggerGroup: null,
      termYears: 8,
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
        .map((t) => [t.track, t.opensOn, t.closesOn.value, t.fee, t.closesTime]),
    ).toEqual([['incumbent', null, '2026-07-22', null, null]]);
  });
});

describe('Iowa statute pass, court', () => {
  // The merged template (data/templates/ia/) with the registered module, over the family's capture.
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const folder = join(repoRoot(), 'data', 'templates', 'ia');
    template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(folder)));
    merged = await runPilotExpansion({
      templatePath: folder,
      rules: iaRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  const CODE_46 = 'https://www.legis.iowa.gov/docs/code/46.pdf';
  const APPELLATE = ['Justice of the Iowa Supreme Court', 'Judge of the Iowa Court of Appeals'];

  function courtEntries() {
    return template.statewide.filter((e) => COURT_TYPES.has(e.office_type));
  }

  function office(title: string) {
    const found = officesOf(merged, STATE_KEY).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  it('defaults are replaced only where the statute speaks', () => {
    // Both appellate courts carry appellate review under Iowa Code §§ 602.4102 and 602.5103.
    for (const title of APPELLATE) {
      const slug = office(title).slug;
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === slug)
          .map((p) => [p.power_id, p.relevance]),
        title,
      ).toEqual([['bail-and-sentencing', 2]]);
    }
    expect(courtEntries().map((e) => [e.key, e.powers.map((p) => p.power)])).toEqual([
      ['supreme-court-justice', ['bail-and-sentencing']],
      ['court-of-appeals-judge', ['bail-and-sentencing']],
    ]);
  });

  it('terms start as the law says', () => {
    // 46.16(1)(a): an appointed justice or judge serves until January 1 following the judicial
    // election after the first year, so a retained term begins on January 1 after the election.
    for (const e of courtEntries()) {
      expect(e.term_start?.value, e.key).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
      expect([e.term_start?.citation, e.term_start?.source_url], e.key).toEqual([
        'Iowa Code § 46.16(1)(a)',
        CODE_46,
      ]);
    }
    // The merged template expands both courts with the retained terms of 46.16(1)(b).
    expect(APPELLATE.map((title) => [office(title).seats, office(title).term_years])).toEqual([
      [7, 8],
      [9, 6],
    ]);
  });

  it('no trial court sits on a county union until its judgeships are counted', () => {
    // 602.6201(3) and 602.6301(1) leave the number of judges of each judicial election district to
    // the supreme court's formula, and no official source in reach states it: no district court
    // entry, no court county set, and no court office on Polk (5C) or Johnson (6) County.
    expect(template.county_sets.filter((s) => s.id.startsWith('court-'))).toEqual([]);
    expect(courtEntries().filter((e) => e.office_type === 'trial-judge')).toEqual([]);
    expect(
      [...officesOf(merged, POLK), ...officesOf(merged, JOHNSON)].filter((o) =>
        COURT_TYPES.has(o.office_type_id),
      ),
    ).toEqual([]);
  });

  it('the registered rules give the courts a retention question and no seat a year', () => {
    const ref = {
      state: 'IA',
      templateKey: 'court-of-appeals-judge',
      officeTypeId: 'state-appellate-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'ia_court_retention',
      trackSet: 'ia_court_retention',
      staggerGroup: null,
      termYears: 6,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(
      iaRules
        .contests({ office: ref, year: 2026 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([['2026-11-03', 'retention', null, false]]);
    expect(iaRules.contests({ office: ref, year: 2027 })).toEqual([]);
    expect(
      iaRules
        .filingTracks({
          office: ref,
          contest: { date: '2026-11-03', kind: 'retention', party: null },
        })
        .map((t) => [t.track, t.closesOn.value]),
    ).toEqual([['incumbent', '2026-07-22']]);
    // Still no seat's year from the sources (D-923): no election in the expansion.
    for (const title of APPELLATE) {
      expect(electionsOf(merged, office(title).slug), title).toEqual([]);
    }
  });
});
