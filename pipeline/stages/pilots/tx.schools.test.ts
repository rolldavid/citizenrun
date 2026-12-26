// Texas's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Travis County (an independent school district and a junior college district)
// with the family's own rules part. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. Only
// this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txRules } from '@citizenrun/rules/states/tx';
import { txSchoolsPart } from '@citizenrun/rules/states/tx/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'schools');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const AUSTIN_ISD = 'census:213227'; // 03, Austin Independent School District (Travis)
const AUSTIN_CC = 'census:191710'; // 04, Austin Community College (Travis)
const STATE = 'state:TX';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let rules: StateRules;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, and the base's ids this fragment names, which the part does not export:
 * answered with no contests and no tracks.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'tx-schools-'));
  const templatePath = join(scratch, 'tx.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'TX',
    holidays: (year) => txRules.holidays(year),
    parts: [txSchoolsPart, stubbedSectionsPart(fragment.template, txSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(title: string) {
  return electionsOf(run, officeTitled(title).slug).map((e) => [e.election_date, e.kind, e.party]);
}

describe('TX school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'TX' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment validates with the part, which exports each id it names', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(fragment.text, {
      state: 'TX',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    const own = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      entry.schedule.startsWith('tx_school_'),
    );
    expect(new Set(own.map(({ entry }) => entry.schedule))).toEqual(
      new Set(txSchoolsPart.schedules),
    );
    expect(
      new Set(
        own
          .map(({ entry }) => entry.track_set)
          .filter((trackSet) => trackSet.startsWith('tx_school_')),
      ),
    ).toEqual(new Set(txSchoolsPart.trackSets));
  });

  it('each saved unit expands to its offices', () => {
    // An independent school district's board keeps the size it had on 1 September 1995 (Educ. Code
    // § 11.051(b)) and its terms and date are its own (§§ 11.059, 11.0581): the type has no entry,
    // so the unit gets its placeholder (PIPE-expand step 3), with no election.
    expect(
      officesOf(run, AUSTIN_ISD).map((o) => [
        o.office_type_id,
        o.title,
        o.seats,
        o.placeholder,
        o.seat_count_known,
        o.partisan,
      ]),
    ).toEqual([
      [
        'school-board',
        'Austin Independent School District Board of Trustees',
        1,
        false,
        false,
        false,
      ],
    ]);
    expect(
      officesOf(run, AUSTIN_CC).map((o) => [
        o.office_type_id,
        o.title,
        o.seats,
        o.placeholder,
        o.seat_count_known,
      ]),
    ).toEqual([['community-college-board', 'Austin Community College Trustee', 1, false, false]]);
    // Austin ISD carries a verified AskTED November even-year schedule (2028-11-07).
    expect(elections('Austin Independent School District Board of Trustees')).toEqual([
      ['2028-11-07', 'general', null],
    ]);
    expect(elections('Austin Community College Trustee')).toEqual([]);
  });

  it('the State Board of Education has one office per district', () => {
    const titles = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'state-education-board')
      .map((o) => o.title)
      .sort();
    const want = Array.from(
      { length: 15 },
      (_, i) => `State Board of Education, District ${String(i + 1)}`,
    ).sort();
    expect(titles).toEqual(want);
    const seven = officeTitled('State Board of Education, District 7');
    expect([
      seven.seats,
      seven.body_size,
      seven.term_years,
      seven.partisan,
      seven.placeholder,
    ]).toEqual([1, 15, 4, true, false]);
    expect(seven.district_key).toBe('parent_fallback:state:TX:district-7');
  });

  it('elections follow the schedules', () => {
    // District 2 is on the 2026 list: each party's primary on March 3 and runoff on May 26, 2026
    // (Election Code § 41.007), and the general on November 3, 2026 (§ 41.002); next in 2030.
    expect(elections('State Board of Education, District 2')).toEqual([
      ['2026-03-03', 'primary', 'democratic'],
      ['2026-03-03', 'primary', 'republican'],
      ['2026-05-26', 'primary_runoff', 'democratic'],
      ['2026-05-26', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-03-05', 'primary', 'democratic'],
      ['2030-03-05', 'primary', 'republican'],
      ['2030-05-28', 'primary_runoff', 'democratic'],
      ['2030-05-28', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // District 1 is on the 2024 list, so next in 2028: March 7, May 23 and November 7.
    expect(elections('State Board of Education, District 1')).toEqual([
      ['2028-03-07', 'primary', 'democratic'],
      ['2028-03-07', 'primary', 'republican'],
      ['2028-05-23', 'primary_runoff', 'democratic'],
      ['2028-05-23', 'primary_runoff', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('the filing tracks are the part rules', () => {
    const district1 = electionsOf(run, officeTitled('State Board of Education, District 1').slug);
    const primary = district1.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = district1.find((e) => e.kind === 'general');
    // The second Monday in December 2027 is the 13th; the 30th day before it is November 13.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2027-11-13', '2027-12-13']]);
    // The petition opens the day after the primary and is due 30 days after the May 23 runoff.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.petition_opens,
        t.petition_due,
      ]),
    ).toEqual([['independent', '2027-11-13', '2027-12-13', '2028-03-08', '2028-06-22']]);
  });
});

describe('Texas statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // a new saved unit (Shallowater Independent School District, Lubbock County) and the state.
  const MERGED = join(repoRoot(), 'data', 'templates', 'tx');
  const STATUTE_UNITS = join(
    repoRoot(),
    'pipeline',
    'stages',
    'pilots',
    '__fixtures__',
    'tx',
    'statute',
    'schools',
  );
  const ED_7 = 'https://tcss.legis.texas.gov/resources/ED/htm/ED.7.htm';
  const ED_11 = 'https://tcss.legis.texas.gov/resources/ED/htm/ED.11.htm';
  const ED_43 = 'https://tcss.legis.texas.gov/resources/ED/htm/ED.43.htm';
  const ED_45 = 'https://tcss.legis.texas.gov/resources/ED/htm/ED.45.htm';
  const GV_403 = 'https://tcss.legis.texas.gov/resources/GV/htm/GV.403.htm';
  const SHALLOWATER = 'census:118803'; // Shallowater Independent School District (Lubbock)
  const SBOE = Array.from(
    { length: 15 },
    (_, i) => `state-board-of-education-district-${String(i + 1)}`,
  );
  const BOARDS = ['shallowater-isd-trustees', 'whitney-isd-trustees'];
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: txRules,
      units: await loadPilotUnits(STATUTE_UNITS),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'tx'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = entries.get(key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return entry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // The State Board of Education sets curriculum and graduation requirements (Educ. Code
    // § 7.102(c)(4)) and invests the permanent school fund (§ 43.003), each a power it holds
    // with the Legislature, the commissioner or the fund's corporation (§§ 7.102(b), 43.052).
    for (const key of SBOE) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual([
        ['state-education-policy', 2, ED_7, 'Tex. Educ. Code § 7.102(c)(4)'],
        ['public-fund-investment', 2, ED_43, 'Tex. Educ. Code § 43.003'],
      ]);
    }
    expect(entry('state-board-of-education-district-7').powers[0]?.quote).toBe(
      'The board shall establish curriculum and graduation requirements.',
    );
    const seven = mergedOffice('State Board of Education, District 7');
    expect(powersOf(seven.slug)).toEqual(listed('state-board-of-education-district-7'));
    expect(powersOf(seven.slug)).toHaveLength(2);

    // An independent school district's trustees govern its schools exclusively (§ 11.151(b)); the
    // tax rate, a value-limitation agreement and the terms of employment are shared with the
    // voters (§ 45.003), the governor (Gov't Code § 403.612(a)) and the superintendent
    // (§ 11.1513(c)(2)).
    for (const key of BOARDS) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual([
        ['school-governance', 3, ED_11, 'Tex. Educ. Code § 11.151(b)'],
        ['school-tax-abatements', 2, GV_403, "Tex. Gov't Code § 403.612(a)"],
        ['property-tax-levy', 2, ED_45, 'Tex. Educ. Code § 45.002'],
        ['public-employee-bargaining', 2, ED_11, 'Tex. Educ. Code § 11.1513(c)'],
      ]);
    }
    expect(entry('shallowater-isd-trustees').powers[0]?.quote).toBe(
      'the trustees as a body corporate have the exclusive power and duty to govern and oversee the management of the public schools of the district.',
    );
    const board = officesOf(merged, SHALLOWATER);
    expect(board.map((o) => [o.office_type_id, o.title, o.placeholder])).toEqual([
      ['school-board', 'Shallowater Independent School District Board of Trustees', false],
    ]);
    expect(powersOf(board[0]?.slug ?? '')).toEqual(listed('shallowater-isd-trustees'));
    expect(powersOf(board[0]?.slug ?? '')).toHaveLength(4);
  });

  it('terms start as the law says', () => {
    // Members' terms expire on January 1 of an odd-numbered year (Educ. Code § 7.104(a)), so a
    // member elected on 3 November 2026 takes office on 1 January 2027.
    const sboe = {
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: ED_7,
      quote:
        'Except as provided by Subsection (b), members of the board serve staggered terms of four years with the terms of eight members expiring on January 1 of one odd-numbered year and the terms of seven members expiring on January 1 of the next odd-numbered year.',
      citation: 'Tex. Educ. Code § 7.104(a)',
    };
    for (const key of SBOE) {
      expect(entry(key).term_start, key).toEqual(sboe);
    }
    expect(termStartDate(sboe.value, 2026)).toBe('2027-01-01');
    // A trustee files the oath with the board's president and the board organizes at its first
    // meeting after each election and qualification (§ 11.061(a), (c)): no day the law fixes. The
    // junior college trustees' § 130.082 fixes none either.
    for (const key of [...BOARDS, 'junior-college-trustee']) {
      expect(entry(key).term_start ?? null, key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // "The trustees serve without compensation." (§ 11.061(d)); no maximum.
    for (const key of BOARDS) {
      expect(entry(key).pay, key).toEqual({
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        source_url: ED_11,
        quote: 'The trustees serve without compensation.',
        citation: 'Tex. Educ. Code § 11.061(d)',
      });
    }
    for (const office of [
      officesOf(merged, SHALLOWATER)[0],
      mergedOffice('State Board of Education, District 7'),
    ]) {
      expect(
        [
          office?.pay_kind,
          office?.pay_amount_cents,
          office?.pay_period,
          office?.pay_max_cents,
          office?.pay_max_period,
        ],
        office?.title,
      ).toEqual(['none', 0, 'year', null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // A district's superintendent is employed by its board (Educ. Code § 11.201(b)), the
    // commissioner is appointed by the governor (§ 7.051), and each university system's regents
    // are appointed by the governor (§§ 65.11, 85.11, 95.02, 105.051, 109.002, 111.12): no entry
    // and no office of either type.
    for (const type of ['school-superintendent', 'university-regent']) {
      expect(
        [...entries.values()].filter((o) => o.office_type === type).map((o) => o.key),
        type,
      ).toEqual([]);
      expect(
        merged.expand.offices.filter((o) => o.office_type_id === type).map((o) => o.title),
        type,
      ).toEqual([]);
    }
  });
});
