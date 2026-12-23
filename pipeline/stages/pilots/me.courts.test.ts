// Maine's courts family (D-950): its fragment checked alone, and its judges of probate expanded over
// the captured county rows of Cumberland (23005), Somerset (23025) and York (23031) with the family's
// part. Every expected value is written by hand from data/templates/me/courts.yaml, the sections it
// cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { meCourtsPart } from '@citizenrun/rules/states/me/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-02-02';
const NOW = new Date('2026-02-02T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'courts');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'me');

const CUMBERLAND = 'census:166151';
const SOMERSET = 'census:105827';
const YORK = 'census:127884';

/** Maine's sixteen counties, each with the year its judge of probate is next elected after 2025. */
const COUNTIES: readonly (readonly [string, number])[] = [
  ['Androscoggin', 2026],
  ['Aroostook', 2028],
  ['Cumberland', 2026],
  ['Franklin', 2026],
  ['Hancock', 2026],
  ['Kennebec', 2028],
  ['Knox', 2026],
  ['Lincoln', 2028],
  ['Oxford', 2028],
  ['Penobscot', 2026],
  ['Piscataquis', 2028],
  ['Sagadahoc', 2028],
  ['Somerset', 2028],
  ['Waldo', 2028],
  ['Washington', 2026],
  ['York', 2028],
];

/** The federal holidays, as a family other than the statewide one is run (D-950). */
const holidays = (year: number) => ({ state: 'ME', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the stubbed county type), which the part does not export: a stand-in part
 * gives them no contest and no track, so the merged fragment validates and expands with the part.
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
      meCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      meCourtsPart.trackSets,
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
    state: 'ME',
    holidays,
    parts: [meCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'me-courts-'));
  const templatePath = join(scratch, 'me.yaml');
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

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

/** The fragment's court entries of the county type. */
function courtEntries(): readonly OfficeEntry[] {
  return only(fragment.template.government_types.filter((t) => t.key === 'county')).offices.filter(
    (e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type),
  );
}

const view = (key: string) =>
  officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.seats_up_next,
    o.term_years,
    o.partisan,
    o.district_key,
  ]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(jurisdiction: string): string {
  return only(officesOf(run, jurisdiction)).slug;
}

describe('Maine courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'ME' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'ME',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's sections were stubbed, and the county type for the extension entries.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'county_sets',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
        'statewide',
      ].sort(),
    );
    // Every id the fragment's court entries name is the part's, and each of the part's is named.
    const courts = courtEntries();
    expect(courts).toHaveLength(16);
    const named = new Set(courts.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named]).toEqual(['me_court_probate']);
    for (const id of [...meCourtsPart.schedules, ...meCourtsPart.trackSets]) {
      expect(named.has(id)).toBe(true);
    }
  });

  it('every county has one judge of probate on its cycle', () => {
    // Me. Const. art. VI, §6: a judge in each county, four-year terms; the Secretary of State's
    // county cycle list gives each county's year, and Somerset's charter makes it non-partisan.
    const entries = courtEntries();
    for (const [name, first] of COUNTIES) {
      const matching = entries.filter(
        (e) =>
          e.applies_to?.name_pattern != null &&
          new RegExp(e.applies_to.name_pattern).test(`${name} County`),
      );
      const entry = only(matching);
      expect(entry.key).toBe(`${name.toLowerCase()}-judge-of-probate`);
      expect(entry.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first }]);
      expect(entry.term_years?.value).toBe(4);
      expect(entry.partisan?.value).toBe(name !== 'Somerset');
    }
    expect(COUNTIES.filter(([, first]) => first === 2026)).toHaveLength(7);
  });

  it('each saved unit expands to its offices', () => {
    // The window runs from 29 December 2024 to 1 February 2029: Cumberland elects in 2026, Somerset
    // and York in 2028.
    expect(view(CUMBERLAND)).toEqual([
      ['Cumberland County Judge of Probate', 'trial-judge', 1, 1, 4, true, 'tiger:county:23005'],
    ]);
    expect(view(SOMERSET)).toEqual([
      ['Somerset County Judge of Probate', 'trial-judge', 1, 1, 4, false, 'tiger:county:23025'],
    ]);
    expect(view(YORK)).toEqual([
      ['York County Judge of Probate', 'trial-judge', 1, 1, 4, true, 'tiger:county:23031'],
    ]);
    expect(view('state:ME')).toEqual([]);
  });

  it('elections follow the schedule', () => {
    // Cumberland: the 2026 primaries of the four parties the 2026 guide lists, and the general.
    expect(electionView(officeSlug(CUMBERLAND))).toEqual([
      ['2026-06-09', 'primary', 'democratic'],
      ['2026-06-09', 'primary', 'green_independent'],
      ['2026-06-09', 'primary', 'libertarian'],
      ['2026-06-09', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // York: 2028, on the 2nd Tuesday of June and the Tuesday after the first Monday of November.
    expect(electionView(officeSlug(YORK))).toEqual([
      ['2028-06-13', 'primary', 'democratic'],
      ['2028-06-13', 'primary', 'green_independent'],
      ['2028-06-13', 'primary', 'libertarian'],
      ['2028-06-13', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // Somerset: the November ballot only.
    expect(electionView(officeSlug(SOMERSET))).toEqual([['2028-11-07', 'general', null]]);
  });

  it('a judge of probate files on the published 2026 dates', () => {
    const slug = officeSlug(CUMBERLAND);
    const primary = only(
      electionsOf(run, slug).filter((e) => e.kind === 'primary' && e.party === 'democratic'),
    );
    expect(
      tracksOf(run, primary.source_key).map((t) => [t.track, t.closes_on, t.where_to_file]),
    ).toEqual([
      ['party_primary', '2026-03-16', 'the Secretary of State'],
      ['write_in', '2026-03-31', 'the Secretary of State'],
    ]);
    const general = only(electionsOf(run, slug).filter((e) => e.kind === 'general'));
    expect(tracksOf(run, general.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-06-01'],
      ['write_in', '2026-08-25'],
    ]);
    // Somerset County's 2028 non-partisan petition: 1 June 2028 is a Thursday.
    const somerset = only(electionsOf(run, officeSlug(SOMERSET)));
    expect(tracksOf(run, somerset.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['nonpartisan', '2028-06-01'],
      ['write_in', '2028-08-29'],
    ]);
  });
});

// The statute pass (D-942 O-D, D-950): the merged template expanded with the registered module over
// the family's saved county rows. Maine elects no court by a union of counties and puts no judge to a
// retention vote (Me. Const. art. V, pt. 1, §8; art. VI, §§4 and 6), so those cases have no subject.
describe('Maine statute pass, court', () => {
  let merged: PilotRun;
  const TERM_START = {
    value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
    source_url: 'https://legislature.maine.gov/statutes/4/title4sec301.html',
    quote:
      'they enter upon the discharge of their duties on the first day of January following their election',
    citation: '4 M.R.S. §301',
  };

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: meRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's judges of probate, as stage 3 normalised them. */
  function mergedJudges(): readonly OfficeEntry[] {
    return only(
      merged.template.template.government_types.filter((t) => t.key === 'county'),
    ).offices.filter((e) => e.office_type === 'trial-judge');
  }

  function mergedJudgeOf(jurisdiction: string) {
    return only(officesOf(merged, jurisdiction).filter((o) => o.office_type_id === 'trial-judge'));
  }

  it('courts of one county are county offices', () => {
    // Me. Const. art. VI, §6: judges of probate are elected by the people of their counties.
    const cumberland = mergedJudgeOf(CUMBERLAND);
    expect([
      cumberland.title,
      cumberland.jurisdiction_key,
      cumberland.district_key,
      cumberland.seats,
      cumberland.term_years,
      cumberland.partisan,
    ]).toEqual([
      'Cumberland County Judge of Probate',
      CUMBERLAND,
      'tiger:county:23005',
      1,
      4,
      true,
    ]);
    expect(mergedJudgeOf(YORK).district_key).toBe('tiger:county:23031');
    expect(mergedJudgeOf(SOMERSET).partisan).toBe(false);
    // No judge sits on the state or on a county union.
    const judges = merged.expand.offices.filter((o) => o.office_type_id === 'trial-judge');
    expect(judges).toHaveLength(3);
    expect(judges.filter((o) => o.district_key.startsWith('county_union:'))).toEqual([]);
    expect(mergedJudges().every((e) => e.district === null)).toBe(true);
    expect(
      merged.template.template.statewide.filter((e) => e.office_type === 'trial-judge'),
    ).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 4 M.R.S. §301: a judge of probate takes office on the first day of January after the election.
    const judges = mergedJudges();
    expect(judges).toHaveLength(16);
    for (const entry of judges) {
      expect(entry.term_start, entry.key).toEqual(TERM_START);
    }
    const rule = only(judges.filter((e) => e.key === 'cumberland-judge-of-probate')).term_start
      ?.value;
    if (rule === undefined) {
      throw new Error('no term start');
    }
    // Cumberland's judge, elected on 3 November 2026, takes office on 1 January 2027; York's,
    // elected in 2028, on 1 January 2029.
    expect(termStartDate(rule, 2026)).toBe('2027-01-01');
    expect(termStartDate(rule, 2028)).toBe('2029-01-01');
  });

  it('defaults are replaced only where the statute speaks', () => {
    // 4 M.R.S. § 201 (contempt authority as courts of record) and § 252 (equity jurisdiction over
    // estates, wills and trusts): every probate judge entry carries both statutory powers, replacing
    // the trial-judge national defaults (bail-and-sentencing 3, housing-court 2).
    const PROBATE_POWERS = [
      {
        power: 'bail-and-sentencing',
        relevance: 1,
        source_url: 'https://legislature.maine.gov/statutes/4/title4sec201.html',
        quote:
          'Courts of probate are courts of record. Each shall have an official seal, of which the register shall have the custody. They may issue any process necessary for the discharge of their official duties and punish for contempt of their authority.',
        citation: '4 M.R.S. § 201',
      },
      {
        power: 'public-fund-investment',
        relevance: 1,
        source_url: 'https://legislature.maine.gov/statutes/4/title4sec252.html',
        quote:
          'The courts of probate shall have jurisdiction in equity, concurrent with the Superior Court, of all cases and matters relating to the administration of the estates of deceased persons, to wills and to trusts which are created by will or other written instrument.',
        citation: '4 M.R.S. § 252',
      },
    ];
    for (const judge of mergedJudges()) {
      expect(judge.powers, judge.key).toEqual(PROBATE_POWERS);
    }
    const slug = mergedJudgeOf(CUMBERLAND).slug;
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
    ).toEqual(PROBATE_POWERS.map((p) => [p.power, p.relevance, p.quote, p.source_url, 'low']));
  });
});
