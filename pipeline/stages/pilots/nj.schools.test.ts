// New Jersey's school and education boards fragment (D-950, D-951): checked alone, merged into the
// fragment test template and expanded over seven saved school district units with the family's
// rules part on the federal holiday list. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. Only this
// family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import { njSchoolsPart } from '@citizenrun/rules/states/nj/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'schools.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
/** The saved units: a level 01, 02, 03 and 06 district, a district the listing counts as dependent
 * on its city, a county college (04) and a county vocational school district (05). */
const HOWELL = 'census:109287';
const FREEHOLD_REGIONAL = 'census:181340';
const HAMILTON = 'census:117693';
const BASS_RIVER = 'census:117643';
const TRENTON = 'census:109097';
const MERCER_COLLEGE = 'census:121358';
const MERCER_VOCATIONAL = 'census:203429';

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set(['board-of-education-april', 'board-of-education']);

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/** The part on the federal holiday list, with the fixture template's other ids stubbed. */
function rulesFor(template: FragmentTemplate['template']): StateRules {
  const offices = templateOfficeEntries(template).map(({ entry }) => entry);
  const all: { schedule: string; track_set: string }[] = [
    ...offices,
    ...template.legislature,
    ...Object.values(template.federal),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(all.map((o) => o.schedule))].filter(
      (id) => !njSchoolsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(all.map((o) => o.track_set))].filter(
      (id) => !njSchoolsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NJ',
    holidays: (year) => ({ state: 'NJ', year, holidays: federalHolidays(year) }),
    parts: [njSchoolsPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nj-schools-'));
  const templatePath = join(dir, 'nj.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: rulesFor(fragment.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function boardOf(key: string) {
  return officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.district_key,
    o.placeholder,
    o.seats_up_next,
  ]);
}

const dates = (key: string): readonly string[] =>
  electionsOf(run, officesOf(run, key)[0]?.slug ?? '').map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function ownEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((entry) => OWN_KEYS.has(entry.key));
}

describe('NJ school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NJ' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const own = ownEntries();
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(own.map((entry) => entry.schedule))]).toEqual(njSchoolsPart.schedules);
    expect([...new Set(own.map((entry) => entry.track_set))]).toEqual(njSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels, type.offices.length]),
    ).toEqual([
      [
        'type-i-appointed-school-district',
        false,
        [
          '01 - ELEMENTARY ONLY',
          '02 - SECONDARY ONLY',
          '03 - ELEMENTARY AND SECONDARY',
          '06 - NON-OPERATING',
        ],
        0,
      ],
      [
        'school-district',
        true,
        [
          '01 - ELEMENTARY ONLY',
          '02 - SECONDARY ONLY',
          '03 - ELEMENTARY AND SECONDARY',
          '06 - NON-OPERATING',
        ],
        2,
      ],
    ]);
  });

  it('excludes appointed Type I districts (East Orange, Harrison Town, Union City) while keeping Harrison Township elected', () => {
    const matchKind = (name: string) => {
      const m = matchUnit(
        {
          key: 'census:999999',
          kind: 'school_district',
          name,
          population: null,
          censusActive: true,
          timezone: null,
          unitTypeCode: null,
          schoolLevel: '03 - ELEMENTARY AND SECONDARY',
          functionName: null,
          countyGeoid: null,
          placeGeoid: null,
          ownDistrictKey: 'tiger:unsd:3499999',
          exactViaKeys: ['tiger:unsd:3499999'],
        },
        fragment.template,
      );
      if (m.kind !== 'government_type') return null;
      const gt = fragment.template.government_types[m.index];
      return gt ? [gt.key, gt.elected.value] : null;
    };
    expect(matchKind('East Orange City School District')).toEqual([
      'type-i-appointed-school-district',
      false,
    ]);
    expect(matchKind('Harrison Town School District')).toEqual([
      'type-i-appointed-school-district',
      false,
    ]);
    expect(matchKind('Union City School District')).toEqual([
      'type-i-appointed-school-district',
      false,
    ]);
    expect(matchKind('Harrison Township School District')).toEqual(['school-district', true]);
    expect(matchKind('South Harrison Township School District')).toEqual(['school-district', true]);
  });

  it('a school board of the elected type: lawful sizes 3/5/7/9, three-year terms, nonpartisan', () => {
    // N.J.S.A. 18A:12-11: boards of education consist of three, five, seven, or nine members
    // elected at annual school elections for terms of three years; 19:60-1(b): no party
    // designation on a school ballot. The April-election districts use board-of-education-april
    // and all other Type II districts use board-of-education (November, N.J.S.A. 19:60-1.1).
    const [april, board] = ownEntries();
    for (const entry of [april, board]) {
      expect(entry?.office_type).toBe('school-board');
      expect(entry?.applies_to?.name_pattern).not.toBeNull();
      expect(entry?.seats.arrangement).toBe('at_large');
      expect(entry?.seats.count).toBeNull();
      expect(entry?.body_size).toBeNull();
      expect(entry?.seat_count_known).toBe(false);
      expect(entry?.legal_sizes?.value).toEqual([3, 5, 7, 9]);
      expect(entry?.term_years?.value).toBe(3);
      expect(entry?.stagger).toEqual([]);
      expect(entry?.elected_in_part?.value).toBe(true);
      expect(entry?.partisan?.value).toBe(false);
      // N.J.S.A. 18A:12-4: members receive no compensation.
      const pay = entry?.pay ?? null;
      expect(pay !== null && 'kind' in pay ? [pay.kind, pay.amount_cents] : pay).toEqual([
        'none',
        0,
      ]);
    }
    expect(april?.schedule).toBe('nj_school_annual');
    expect(board?.schedule).toBe('nj_school_november');
  });

  it('each saved unit expands to its offices', () => {
    // Every district of levels 01, 02, 03 and 06 gets one elected board on its own district whose
    // local size (3, 5, 7, or 9 under N.J.S.A. 18A:12-11) is left unverified until proven from a
    // local source or certified ballot. The board is elected in part at each annual election with
    // no stated split, so the seats up next are not known (D-993 item 1).
    expect(boardOf(HAMILTON)).toEqual([
      [
        'Hamilton Township School District Board of Education',
        'school-board',
        1,
        'tiger:unsd:3406540',
        false,
        null,
      ],
    ]);
    expect(boardOf(HOWELL)).toEqual([
      [
        'Howell Township School District Board of Education',
        'school-board',
        1,
        'tiger:elsd:3407560',
        false,
        null,
      ],
    ]);
    expect(boardOf(FREEHOLD_REGIONAL)).toEqual([
      [
        'Freehold Regional School District Board of Education',
        'school-board',
        1,
        'tiger:scsd:3405610',
        false,
        null,
      ],
    ]);
    expect(boardOf(BASS_RIVER)).toEqual([
      [
        'Bass River Township School District Board of Education',
        'school-board',
        1,
        'tiger:elsd:3401200',
        false,
        null,
      ],
    ]);
  });

  it('a district the listing counts as dependent stays on the default entry', () => {
    // Trenton is on the listing's dependent tab; no source read says its board is appointed, so it
    // keeps the elected board of the default entry.
    expect(boardOf(TRENTON)).toEqual([
      [
        'Trenton City School District Board of Education',
        'school-board',
        1,
        'tiger:unsd:3416290',
        false,
        null,
      ],
    ]);
  });

  it('a county college and a vocational school district get the unit placeholder', async () => {
    // Levels 04 and 05 match no government type of the fragment, so PIPE-expand step 3 gives each
    // one placeholder office titled with the unit's name, with no election.
    const saved = await loadPilotUnits(UNITS);
    const levels = new Map(
      saved.listing.map((row) => [`census:${row.pid6}`, row.school_level_description]),
    );
    expect(levels.get(MERCER_COLLEGE)).toBe('04 - POST-SECONDARY');
    expect(levels.get(MERCER_VOCATIONAL)).toBe('05 - SPECIAL OR VOCATIONAL EDUCATION');
    expect(boardOf(MERCER_COLLEGE)).toEqual([
      [
        'Mercer County Community College',
        'school-board',
        1,
        'parent_fallback:census:121358:all',
        true,
        null,
      ],
    ]);
    expect(boardOf(MERCER_VOCATIONAL)).toEqual([
      [
        'Mercer County Vocational Schools',
        'school-board',
        1,
        'parent_fallback:census:203429:all',
        true,
        null,
      ],
    ]);
    for (const key of [MERCER_COLLEGE, MERCER_VOCATIONAL]) {
      expect(dates(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // Hamilton holds its school election in November with the general election (19:60-1.1):
    // one nonpartisan general each year, no primary.
    expect(dates(HAMILTON)).toEqual([
      '2025-11-04 general',
      '2026-11-03 general',
      '2027-11-02 general',
      '2028-11-07 general',
      '2029-11-06 general',
    ]);
  });

  it('the 2027 petition is due on the last Monday in July for November school elections', () => {
    // N.J.S.A. 19:60-7: last Monday in July 2027 is July 26, at 4 p.m.; 25 signatures
    // (as amended by P.L.2025, c.20).
    const elections = electionsOf(run, officesOf(run, HAMILTON)[0]?.slug ?? '');
    const annual = elections.find((e) => e.election_date === '2027-11-02');
    expect(
      tracksOf(run, annual?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.signatures,
      ]),
    ).toEqual([['nonpartisan', null, '2027-07-26', 25]]);
  });
});

describe('New Jersey statute pass, school', () => {
  // The merged template (every family's fragment of data/templates/nj/) with the state's registered
  // module, expanded over the same saved units of counties 34005, 34021 and 34025.
  const MERGED = join(repoRoot(), 'data', 'templates', 'nj');
  const lis = (doc: string) =>
    `https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/15943/${doc}?f=templates$fn=document-frame.htm$3.0`;
  const POLICY =
    'Make, amend and repeal rules, not inconsistent with this title or with the rules of the state board, for its own government and the transaction of its business and for the government and management of the public schools and public school property of the district';
  const LEVY =
    'the board of education of each type II district having no board of school estimate shall fix and determine by a recorded roll call majority vote of its full membership the amount of money to be raised pursuant to section 5 of P.L.1996, c.138 (C.18A:7F-5) and any additional funds to be voted upon by the legal voters of the district at the April school election';
  const EMPLOY =
    'Each board of education, subject to the provisions of this title and of any other law, shall employ and may dismiss a secretary or a school business administrator to act as secretary and may employ and dismiss a superintendent of schools, a treasurer of school moneys, when and as provided by section 18A:13-14 or 18A:17-31, and such principals, teachers, janitors and other officers and employees, as it shall determine, and fix and alter their compensation and the length of their terms of employment.';
  const LEVY_URL = 'https://pub.njleg.state.nj.us/Bills/2012/PL13/280_.HTM';
  const TERM_URL = 'https://pub.njleg.state.nj.us/Bills/2022/PL23/289_.HTM';
  const ELECTED = [HAMILTON, HOWELL, FREEHOLD_REGIONAL, BASS_RIVER, TRENTON] as const;
  let merged: PilotRun;
  let board: OfficeEntry;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: njRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'nj'));
    const found = template.government_types
      .filter((g) => g.kind === 'school_district')
      .flatMap((g) => g.offices)
      .filter((o) => o.key === 'board-of-education');
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`${String(found.length)} board-of-education entries`);
    }
    board = found[0];
  }, 120_000);

  /** The one office of a saved unit. */
  function officeOf(unit: string) {
    const found = officesOf(merged, unit);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`${String(found.length)} offices on ${unit}`);
    }
    return office;
  }

  /** [power, relevance, quote, source_url] of an office's rows, by power id. */
  function rowsOf(unit: string) {
    const office = officeOf(unit);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    // The board makes the rules for the government and management of the district's schools
    // (18A:11-1(c)): relevance 3. It fixes the amount to be raised by tax, and the voters vote on
    // any additional funds (18A:22-32(a)): relevance 2. It employs its officers and employees and
    // fixes their compensation (18A:16-1): relevance 3. The type's default school-tax-abatements is
    // granted to a board by no section read, so it is not carried.
    expect(board.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation])).toEqual([
      ['school-governance', 3, lis('16751'), 'N.J.S.A. 18A:11-1(c)'],
      ['property-tax-levy', 2, LEVY_URL, 'N.J.S.A. 18A:22-32(a) (as amended by P.L.2013, c.280)'],
      ['public-employee-bargaining', 3, lis('16928'), 'N.J.S.A. 18A:16-1'],
    ]);
    expect(board.powers.map((p) => p.quote)).toEqual([POLICY, LEVY, EMPLOY]);
    // Every elected board takes the list with its quotes.
    for (const unit of ELECTED) {
      expect(rowsOf(unit), unit).toEqual([
        ['property-tax-levy', 2, LEVY, LEVY_URL],
        ['public-employee-bargaining', 3, EMPLOY, lis('16928')],
        ['school-governance', 3, POLICY, lis('16751')],
      ]);
    }
    // The template stage keeps the list with its quotes.
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'board-of-education');
    expect(normalised?.powers).toEqual(board.powers);
  });

  it('terms start as the law says', () => {
    // 18A:10-3: "In all Type II districts with a November school election, member terms shall
    // begin on January 1st and end on December 31st." The November election of 2026 seats its
    // members on January 1, 2027; that of 2027 on January 1, 2028.
    const rule = board.term_start;
    expect(rule?.source_url).toBe(TERM_URL);
    expect(rule?.citation).toBe('N.J.S.A. 18A:10-3 (as amended by P.L.2023, c.289)');
    expect(rule?.value).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-01');
    expect(rule === null ? null : termStartDate(rule.value, 2027)).toBe('2028-01-01');
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'board-of-education');
    expect(normalised?.term_start).toEqual(rule);
  });

  it('school and district pay and ceilings', () => {
    // 18A:12-4: "A member of a board of education shall receive no compensation for his services."
    // No statute read sets a maximum, so no office has one.
    const pay = board.pay;
    expect(
      pay !== null && 'kind' in pay
        ? [pay.kind, pay.amount_cents, pay.period, pay.source_url, pay.citation]
        : pay,
    ).toEqual(['none', 0, 'year', lis('16784'), 'N.J.S.A. 18A:12-4']);
    expect(board.pay_range).toBeNull();
    for (const unit of ELECTED) {
      const office = officeOf(unit);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        unit,
      ).toEqual(['none', 0, 'year', null, null]);
    }
    // The county college and the vocational district keep their unit placeholder, with no pay.
    for (const unit of [MERCER_COLLEGE, MERCER_VOCATIONAL]) {
      const office = officeOf(unit);
      expect([office.placeholder, office.pay_kind, office.pay_max_cents], unit).toEqual([
        true,
        null,
        null,
      ]);
    }
  });
});
