// Tennessee's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Carroll and Shelby counties with the family's rules part. Every expected value
// below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import { tnSchoolsPart } from '@citizenrun/rules/states/tn/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'tn');
const CODE_2025 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2025/TNCodeBill_Volume2_2025.pdf';
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'shelby-county-board-of-education',
  'board-of-education',
]);

const SHELBY = 'census:202587'; // 03, Shelby County School District (Memphis-Shelby County Schools)
const GERMANTOWN = 'census:245727'; // 03, Germantown Municipal School District (Shelby)
const LAKELAND = 'census:245730'; // 01, Lakeland School System District (Shelby)
const CARROLL = 'census:202580'; // 05, Carroll Co Sch Dist (Carroll)
const HUNTINGDON = 'census:182830'; // 03, Huntingdon Special School District (Carroll)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, own: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !own.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !own.trackSets.includes(id)),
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
  scratch = await mkdtemp(join(tmpdir(), 'tn-schools-'));
  const templatePath = join(scratch, 'tn.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'TN',
    holidays: (year) => ({ state: 'TN', year, holidays: [] }),
    parts: [tnSchoolsPart, stubbedSectionsPart(fragment.template, tnSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

describe('TN school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'TN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of tnSchoolsPart.schedules) {
      expect(text.includes(`schedule: '${id}'`), id).toBe(true);
    }
    for (const id of tnSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`), id).toBe(true);
    }
    const named = templateOfficeEntries(fragment.template)
      .filter(({ entry }) => OWN_KEYS.has(entry.key))
      .map(({ entry }) => [entry.key, entry.schedule, entry.track_set]);
    expect(named).toEqual([
      ['shelby-county-board-of-education', 'tn_school_board', 'tn_school_nonpartisan'],
      ['board-of-education', 'tn_school_board', 'tn_school_nonpartisan'],
    ]);
  });

  it('the school district type is elected, with no statewide entry of this family', () => {
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    const type = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(type?.elected.value).toBe(true);
    expect(type?.elected.citation).toBe('Tenn. Code Ann. 49-2-201(a)(1)');
    expect(type?.school_levels).toEqual([
      '01 - ELEMENTARY ONLY',
      '03 - ELEMENTARY AND SECONDARY',
      '05 - SPECIAL OR VOCATIONAL EDUCATION',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The Memphis-Shelby County Schools board: nine members, one per district (its board page).
    expect(own(SHELBY)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) =>
          [
            'school-board',
            `Shelby County Board of Education Member, District ${String(n)}`,
            1,
            false,
          ] as const,
      ),
    );
    // Every other board's size is not known: the board's placeholder entry, one seat, no proof.
    expect(own(GERMANTOWN)).toEqual([
      ['school-board', 'Germantown Municipal School District Board of Education', 1, true],
    ]);
    expect(own(LAKELAND)).toEqual([
      ['school-board', 'Lakeland School System District Board of Education', 1, true],
    ]);
    expect(own(CARROLL)).toEqual([
      ['school-board', 'Carroll Co Sch Dist Board of Education', 1, true],
    ]);
    expect(own(HUNTINGDON)).toEqual([
      ['school-board', 'Huntingdon Special School District Board of Education', 1, true],
    ]);
  });

  it('the Shelby districts sit on the school district', () => {
    const district3 = officeTitled('Shelby County Board of Education Member, District 3');
    expect(district3.district_key).toBe(`parent_fallback:${SHELBY}:district-3`);
    expect(district3.body_size).toBe(9);
  });

  it('a school board seat is nonpartisan', () => {
    // Nonpartisan by statutory default under Tenn. Code Ann. § 49-2-201(a)(1) unless a county party
    // executive committee elects to hold partisan primaries; the part gives the August general with
    // no party and the nonpartisan track only.
    const district1 = officeTitled('Shelby County Board of Education Member, District 1');
    expect(district1.partisan).toBe(false);
    const elections = electionsOf(run, district1.slug);
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2026-08-06', 'general', null],
    ]);
    const [election] = elections;
    if (election === undefined) {
      return;
    }
    // Tenn. Code Ann. 2-5-101(a)(3) as P.A. 2024 ch. 822 left it: noon on the second Tuesday in
    // March, 10 March 2026; petitions from 60 days before, Friday 9 January; 25 signatures and no
    // filing fee (the Hamilton County Election Commission's statement of 2-5-101(b)(1)).
    expect(
      tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.signatures,
        t.fee_cents,
      ]),
    ).toEqual([['nonpartisan', '2026-01-09', '2026-03-10', '12:00', 25, 0]]);
  });

  it('elections follow the schedules', () => {
    // Only the Shelby board has a cited year (2026); every placeholder board gets no contest (D-923).
    for (const title of [
      'Germantown Municipal School District Board of Education',
      'Lakeland School System District Board of Education',
      'Carroll Co Sch Dist Board of Education',
      'Huntingdon Special School District Board of Education',
    ]) {
      const office = officeTitled(title);
      expect(electionsOf(run, office.slug), title).toEqual([]);
      expect(office.term_years, title).toBeNull();
      expect(office.pay_annual_cents, title).toBeNull();
    }
  });
});

describe('Tennessee statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Carroll (47017) and Shelby (47157).
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: tnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'tn'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? [])
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function boardOffice(title: string) {
    const office = merged.expand.offices.find((o) => o.title === title);
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return office;
  }

  it('statute powers carry their quotes', () => {
    // Tenn. Code Ann. 49-2-203(a)(2) (manage and control the schools) and (a)(1) (elect the
    // teachers and fix their salaries), as the 2025 code volume reenacts the section, for every
    // local board of education: the county board by district and every board on the placeholder.
    const expected = [
      [
        'public-employee-bargaining',
        2,
        'Elect, upon the recommendation of the director of schools, teachers who have attained or are eligible for tenure and fix the salaries of and make written contracts with the teachers',
        CODE_2025,
      ],
      [
        'school-governance',
        3,
        'Manage and control all public schools established or that may be established under its jurisdiction',
        CODE_2025,
      ],
    ];
    expect(listed('shelby-county-board-of-education')).toEqual(expected);
    expect(listed('board-of-education')).toEqual(expected);
    expect(entries.get('board-of-education')?.powers.map((p) => p.citation)).toEqual([
      'Tenn. Code Ann. 49-2-203(a)(2)',
      'Tenn. Code Ann. 49-2-203(a)(1)',
    ]);
    for (const n of [1, 5, 9]) {
      const office = boardOffice(`Shelby County Board of Education Member, District ${String(n)}`);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
          .sort(byPower),
        office.title,
      ).toEqual(expected);
    }
    // The statute drops the type's levy and abatement defaults: no row for either.
    const district1 = boardOffice('Shelby County Board of Education Member, District 1');
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === district1.slug)
        .map((p) => p.power_id)
        .filter((id) => id === 'property-tax-levy' || id === 'school-tax-abatements'),
    ).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Tenn. Const. art. VII, sec. 5: the term of an officer elected in August "shall be computed
    // from the first day of September next succeeding his election".
    const shelby = merged.template.template.government_types
      .find((t) => t.key === 'school-district')
      ?.offices.find((o) => o.key === 'shelby-county-board-of-education');
    expect(shelby?.term_start?.value).toEqual({
      month: 9,
      day: 1,
      nth_weekday: null,
      year_offset: 0,
    });
    expect(shelby?.term_start?.citation).toBe('Tenn. Const. art. VII, sec. 5');
    if (shelby?.term_start) {
      expect(termStartDate(shelby.term_start.value, 2026)).toBe('2026-09-01');
    }
    // The placeholder covers city and special school district boards, whose private acts and
    // charters set their own cycles: no rule.
    expect(entries.get('board-of-education')?.term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    // 49-2-202(d): a county board's pay "shall not exceed the compensation fixed for members of
    // the county legislative body": set by the board's budget under a cap no statute states as a
    // figure, so pay is the board's own ({ local: true }) and no maximum is written.
    expect(entries.get('shelby-county-board-of-education')?.pay).toEqual({ local: true });
    const district1 = boardOffice('Shelby County Board of Education Member, District 1');
    expect([
      district1.pay_kind,
      district1.pay_amount_cents,
      district1.pay_period,
      district1.pay_max_cents,
      district1.pay_max_period,
    ]).toEqual([null, null, null, null, null]);
    // A placeholder board takes no pay.
    const germantown = boardOffice('Germantown Municipal School District Board of Education');
    expect([germantown.pay_kind, germantown.pay_max_cents]).toEqual([null, null]);
  });

  it('county board members carry the code qualifications', () => {
    // 49-2-202(a)(1), (a)(2) and (a)(4) and 49-2-201(a)(1), as the 2026 code volume reenacts them.
    expect(
      entries
        .get('shelby-county-board-of-education')
        ?.eligibility.map((e) => [e.kind, e.citation, e.source_url]),
    ).toEqual([
      ['registered_voter', 'Tenn. Code Ann. 49-2-202(a)(1)', CODE_2026],
      ['residency', 'Tenn. Code Ann. 49-2-202(a)(1)', CODE_2026],
      ['residency', 'Tenn. Code Ann. 49-2-201(a)(1)', CODE_2026],
      ['other', 'Tenn. Code Ann. 49-2-202(a)(4)', CODE_2026],
      ['other', 'Tenn. Code Ann. 49-2-202(a)(2)', CODE_2026],
    ]);
    expect(entries.get('board-of-education')?.eligibility).toEqual([]);
  });

  it('elected superintendents, regents and township officers', () => {
    // 49-2-301(a) converts the elected county superintendent into a director of schools the board
    // employs; the Board of Regents (49-8-201(a)), the state university boards (49-8-201(f)), the
    // University of Tennessee trustees (49-9-202(a)) and the State Board of Education (49-1-301(a))
    // are appointed: the merged template has no office of these types.
    expect(
      [...entries.values()]
        .filter((o) =>
          [
            'school-superintendent',
            'university-regent',
            'community-college-board',
            'state-education-board',
          ].includes(o.office_type),
        )
        .map((o) => o.key),
    ).toEqual([]);
  });
});
