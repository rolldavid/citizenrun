// California's statewide family (D-950, D-951): its fragment checked alone, the entries it moved from
// the single file compared with that file, and the fragment expanded over the saved state unit and
// stage 2's office refs with the registered module composed with the family's part. Every expected
// value below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { caStatewidePart } from '@citizenrun/rules/states/ca/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:CA';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ca_state_primary'],
  trackSets: ['ca_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const holidays = (year: number) => caRules.holidays(year);
const rules: StateRules = composeStateRules({
  state: 'CA',
  holidays,
  parts: [caStatewidePart, stubSections],
  base: caBaseRules,
});

/** The keys this fragment added to the single file's statewide entries. */
const ADDED = [
  'insurance-commissioner',
  'board-of-equalization',
  'calpers-member-trustees',
  'calpers-state-member-trustee',
  'calpers-school-member-trustee',
  'calpers-public-agency-member-trustee',
  'calpers-retired-member-trustee',
  'calstrs-k12-member-trustees',
  'calstrs-community-college-member-trustee',
];

/** The values the statute pass (D-942) added to the chambers' eligibility lists. */
const PASS_ELIGIBILITY_VALUES: ReadonlySet<string> = new Set([
  'an elector',
  'service of the full term would not exceed the 12-year lifetime limit in the Legislature',
]);

/**
 * A moved entry or chamber with the statute pass's fields taken back out: its powers, its term
 * start, its job restrictions and the eligibility rows the pass added. The single file had none.
 */
function withoutStatutePass<
  T extends {
    readonly powers: readonly unknown[];
    readonly eligibility: readonly { readonly value: string }[];
    readonly job_restrictions: readonly unknown[];
  },
>(entry: T): T {
  const copy: Record<string, unknown> = {
    ...entry,
    powers: [],
    job_restrictions: [],
    eligibility: entry.eligibility.filter((item) => !PASS_ELIGIBILITY_VALUES.has(item.value)),
  };
  if (copy['key'] === 'governor' && 'roster_url' in copy) {
    copy['roster_url'] = null;
  }
  delete copy['term_start'];
  return copy as T; // the same shape with the pass's fields emptied
}

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ca-statewide-'));
  const templatePath = join(dir, 'ca.yaml');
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

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

describe('CA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'CA' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the composed module', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CA',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'ca.yaml')),
    );
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<
      string,
      unknown
    >;
    const statewide = asWritten(StateTemplateSchema.shape.statewide.parse(own['statewide']));
    // Every statewide entry of the single file, in its order, then the added offices. The statute
    // pass (D-942) later added fields to the moved entries; with those removed they are unchanged.
    expect(statewide.slice(0, single.statewide.length).map(withoutStatutePass)).toEqual(
      single.statewide,
    );
    expect(statewide.slice(single.statewide.length).map((entry) => entry.key)).toEqual(ADDED);
    const legislature = asWritten(
      StateTemplateSchema.shape.legislature.parse(own['legislature']),
    ).map(withoutStatutePass);
    // Cal. Const. art. IV, § 2(a)(4): 12-year lifetime limit (3 Senate / 6 Assembly terms).
    expect(
      legislature.map((entry) => [entry.office_type, entry.term_limit_terms?.value ?? null]),
    ).toEqual([
      ['state-senate', 3],
      ['state-house', 6],
    ]);
    // Cal. Const. art. IV, § 2(a)(2): odd Senate districts elect in presidential years (2024, 2028)
    // and even Senate districts elect in midterm years (2026, 2030), reversing the single-file typo.
    const senate = legislature.find((entry) => entry.office_type === 'state-senate');
    expect(senate?.district_groups).toEqual([
      { group: 'A', districts: 'odd', every: 4, first: 2024 },
      { group: 'B', districts: 'even', every: 4, first: 2026 },
    ]);
    expect(
      legislature.map((entry) => ({
        ...entry,
        term_limit_terms: null,
        ...(entry.office_type === 'state-senate'
          ? {
              district_groups: [
                { group: 'A', districts: 'odd', every: 4, first: 2026 },
                { group: 'B', districts: 'even', every: 4, first: 2024 },
              ],
            }
          : {}),
      })),
    ).toEqual(single.legislature);
    expect(own['federal']).toEqual(single.federal);
    expect(own['parties_with_primaries']).toEqual(single.parties_with_primaries);
    expect(own['calendar_pages']).toEqual(single.calendar_pages);
    expect(
      (own['eligibility_common'] as { kind: string; citation: string }[]).map((e) => [
        e.kind,
        e.citation,
      ]),
    ).toEqual([
      ['registered_voter', 'Cal. Elec. Code § 201'],
      ['min_age', 'Cal. Gov. Code § 1020(a)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const titles = new Set([
      'Governor',
      'Lieutenant Governor',
      'Attorney General',
      'Secretary of State',
      'Controller',
      'Treasurer',
      'Insurance Commissioner',
      ...[1, 2, 3, 4].map((n) => `Member, State Board of Equalization, District ${String(n)}`),
      "Public Employees' Retirement System Board of Administration, members elected by all members",
      "Public Employees' Retirement System Board of Administration, member elected by the active state members",
      "Public Employees' Retirement System Board of Administration, member elected by the active school members",
      "Public Employees' Retirement System Board of Administration, member elected by the active public agency members",
      "Public Employees' Retirement System Board of Administration, member elected by the retired members",
      "Teachers' Retirement Board, members elected by the active prekindergarten to grade 12 members",
      "Teachers' Retirement Board, member elected by the active community college members",
    ]);
    const own = officesOf(run, STATE).filter((o) => titles.has(o.title));
    expect(own).toHaveLength(titles.size);
    // The executive offices and the pension seats sit on the state's own district; the Board of
    // Equalization's four districts have no loaded layer, so each is a fallback on the state.
    expect(office('Insurance Commissioner').district_key).toBe('tiger:state:06');
    expect(office('Insurance Commissioner').office_type_id).toBe('insurance-commissioner');
    expect(office('Insurance Commissioner').seats).toBe(1);
    for (const n of [1, 2, 3, 4]) {
      const member = office(`Member, State Board of Equalization, District ${String(n)}`);
      expect([member.office_type_id, member.seats, member.district_key]).toEqual([
        'statewide-executive-other',
        1,
        `parent_fallback:${STATE}:district-${String(n)}`,
      ]);
    }
    const allMembers = office(
      "Public Employees' Retirement System Board of Administration, members elected by all members",
    );
    expect([allMembers.office_type_id, allMembers.seats, allMembers.district_key]).toEqual([
      'pension-board',
      2,
      'tiger:state:06',
    ]);
    expect(
      office(
        "Teachers' Retirement Board, members elected by the active prekindergarten to grade 12 members",
      ).seats,
    ).toBe(2);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. The Insurance Commissioner is elected with the
    // Governor (Ins. Code § 12900(a)); the Board's members at the gubernatorial elections (Cal.
    // Const. art. XIII, § 17): the top-two primary of 2 June 2026 and the general of 3 November.
    expect(dates('Insurance Commissioner')).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    for (const n of [1, 2, 3, 4]) {
      expect(dates(`Member, State Board of Equalization, District ${String(n)}`)).toEqual([
        '2026-06-02 primary',
        '2026-11-03 general',
        '2030-06-04 primary',
        '2030-11-05 general',
      ]);
    }
    // The retirement boards conduct their own elections: no state date (D-330).
    expect(
      dates(
        "Public Employees' Retirement System Board of Administration, member elected by the retired members",
      ),
    ).toEqual([]);
  });

  it('the Board of Equalization files on the voter-nominated tracks', () => {
    const member = office('Member, State Board of Equalization, District 3');
    const primary = electionsOf(run, member.slug).find((e) => e.kind === 'primary');
    const tracks = run.deadlines.tracks
      .filter((t) => t.election_key === primary?.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // The 2026 primary calendar: 2/9/26 to 3/6/26 (E-113 to E-88), 5:00 p.m.; write-ins 4/6/26 to 5/19/26.
    expect(tracks).toEqual([
      ['nonpartisan', '2026-02-09', '2026-03-06', '17:00'],
      ['write_in', '2026-04-06', '2026-05-19', null],
    ]);
  });
});

describe('California statute pass, statewide', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'ca');
  const LEGINFO = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=';
  let merged: PilotRun;

  beforeAll(async () => {
    // The merged template (every family's fragment) with the registered module.
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: caRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function entry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    // Each office's power ids and relevance, written by hand from the cited sections.
    const expected: readonly (readonly [string, string, readonly (readonly [string, number])[]])[] =
      [
        [
          'governor',
          'Governor',
          [
            ['state-legislation', 2],
            ['public-employee-bargaining', 2],
            ['utility-rates', 1],
            ['state-education-policy', 1],
          ],
        ],
        [
          'lieutenant-governor',
          'Lieutenant Governor',
          [
            ['state-legislation', 1],
            ['state-land-leasing', 2],
          ],
        ],
        [
          'attorney-general',
          'Attorney General',
          [
            ['charging-decisions', 2],
            ['labor-law-enforcement', 2],
          ],
        ],
        [
          'secretary-of-state',
          'Secretary of State',
          [
            ['election-administration', 2],
            ['election-rules-enforcement', 2],
          ],
        ],
        [
          'controller',
          'Controller',
          [
            ['public-fund-investment', 2],
            ['pension-investment', 2],
            ['state-land-leasing', 2],
          ],
        ],
        [
          'treasurer',
          'Treasurer',
          [
            ['public-fund-investment', 2],
            ['pension-investment', 2],
          ],
        ],
        ['insurance-commissioner', 'Insurance Commissioner', [['insurance-rate-review', 3]]],
        [
          'board-of-equalization',
          'Member, State Board of Equalization, District 2',
          [
            ['property-assessment', 3],
            ['assessment-appeals', 2],
          ],
        ],
        [
          'calpers-retired-member-trustee',
          "Public Employees' Retirement System Board of Administration, member elected by the retired members",
          [['pension-investment', 3]],
        ],
        [
          'calstrs-community-college-member-trustee',
          "Teachers' Retirement Board, member elected by the active community college members",
          [['pension-investment', 3]],
        ],
      ];
    for (const [key, title, powers] of expected) {
      const slug = mergedOffice(title).slug;
      const rows = merged.expand.officePowers.filter((p) => p.office_key === slug);
      // The statute's list replaces the type's defaults: exactly these rows (in source-key order),
      // each with the entry's quote and page.
      const byPower = (a: readonly [string, number], b: readonly [string, number]) =>
        a[0].localeCompare(b[0]);
      expect(
        rows.map((p): readonly [string, number] => [p.power_id, p.relevance]).sort(byPower),
        title,
      ).toEqual([...powers].sort(byPower));
      const written = new Map(entry(key).powers.map((p) => [p.power, p]));
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).toBe(written.get(row.power_id)?.quote);
        expect(row.source_url, `${title} ${row.power_id}`).toBe(
          written.get(row.power_id)?.source_url,
        );
        expect(row.source_url?.startsWith(LEGINFO), `${title} ${row.power_id}`).toBe(true);
      }
    }
    // One quote checked word for word against its section, Cal. Ins. Code § 1861.01(c).
    expect(entry('insurance-commissioner').powers[0]?.quote).toBe(
      'Commencing November 8, 1989, insurance rates subject to this chapter must be approved by the commissioner prior to their use.',
    );
  });

  it("legislators carry the constitution's qualifications", () => {
    const expected = [
      ['min_age', '18'],
      [
        'residency',
        'resident of the legislative district for one year and of California for 3 years',
      ],
      ['registered_voter', 'an elector'],
      [
        'outside_employment_ban',
        'may not hold any other office or employment under the State other than an elective office during the term',
      ],
      ['other', 'United States citizen'],
      [
        'other',
        'service of the full term would not exceed the 12-year lifetime limit in the Legislature',
      ],
    ];
    for (const chamber of ['state-senate', 'state-house']) {
      const items = chamberEligibility(merged.template, chamber, `state:CA|${chamber}`);
      expect(
        items?.map((e) => [e.kind, e.value]),
        chamber,
      ).toEqual(expected);
      // Cal. Gov. Code § 1020(a) plus Cal. Const. art. IV, §§ 2(c) and 13.
      expect(
        items?.map((e) => e.source_url),
        chamber,
      ).toEqual([
        `${LEGINFO}GOV&sectionNum=1020.`,
        `${LEGINFO}CONS&sectionNum=SEC.%202.&article=IV`,
        `${LEGINFO}CONS&sectionNum=SEC.%202.&article=IV`,
        `${LEGINFO}CONS&sectionNum=SEC.%2013.&article=IV`,
        `${LEGINFO}CONS&sectionNum=SEC.%202.&article=IV`,
        `${LEGINFO}CONS&sectionNum=SEC.%202.&article=IV`,
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Cal. Const. art. IV, § 2(a)(3): "the first Monday in December next following her or his
    // election", in the year of the election. 1 December 2026 is a Tuesday and 1 December 2028 a
    // Friday.
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 12,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 0,
      });
      expect(chamber.term_start?.citation, chamber.office_type).toBe(
        'Cal. Const. art. IV, § 2(a)(3)',
      );
      const rule = chamber.term_start?.value;
      if (rule === undefined) {
        throw new Error(`no term start for ${chamber.office_type}`);
      }
      expect([termStartDate(rule, 2026), termStartDate(rule, 2028)]).toEqual([
        '2026-12-07',
        '2028-12-04',
      ]);
    }
    // Cal. Const. art. V, §§ 2, 11: all statewide executive officers hold office from the Monday
    // after January 1 following the election (2027-01-04 for the 2026 cycle).
    const mondayAfterJan1 = {
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'mon',
      year_offset: 1,
    } as const;
    expect(entry('governor').term_start?.value).toEqual(mondayAfterJan1);
    expect(entry('governor').term_start?.citation).toBe('Cal. Const. art. V, § 2');
    expect(entry('governor').roster_url).toBe('https://www.gov.ca.gov/');
    for (const key of [
      'lieutenant-governor',
      'attorney-general',
      'secretary-of-state',
      'controller',
      'treasurer',
      'insurance-commissioner',
      'board-of-equalization',
    ]) {
      const ts = entry(key).term_start;
      expect(ts?.value, key).toEqual(mondayAfterJan1);
      expect(ts === null ? null : termStartDate(ts.value, 2026), key).toBe('2027-01-04');
    }
  });

  it('the Governor may not hold other public office', () => {
    expect(entry('governor').job_restrictions.map((r) => [r.kind, r.value, r.citation])).toEqual([
      ['outside_employment_ban', 'may not hold other public office', 'Cal. Const. art. V, § 2'],
    ]);
  });
});
