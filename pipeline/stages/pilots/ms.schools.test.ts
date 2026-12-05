// Mississippi's school and education boards fragment (D-950, D-951): checked alone and expanded
// over saved units of Hinds, Holmes, Leflore and Washington counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msSchoolsPart } from '@citizenrun/rules/states/ms/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms', 'schools');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'county-board-of-education',
  'holmes-county-board-of-education',
  'greenwood-leflore-board-of-education',
  'consolidated-board-of-trustees',
]);

const HINDS_SCHOOLS = 'census:117118'; // Hinds County School District (Hinds), a county school district
const JACKSON_PUBLIC = 'census:210488'; // Jackson Public School District (Hinds), a municipal separate district
const HINDS_CC = 'census:180295'; // Hinds Community College (Hinds), level 04
const HINDS_CAREER = 'census:245455'; // Hinds County Career and Technical Center (Hinds), level 02
const HOLMES_CONSOLIDATED = 'census:249529'; // Holmes County Consolidated School District (Holmes)
const LELAND = 'census:117142'; // Leland School District (Washington), listed LELAND CONS SCH DIST
const WESTERN_LINE = 'census:117143'; // Western Line School District (Washington), a line consolidated district
const GREENWOOD_LEFLORE = 'census:180308'; // Greenwood-Leflore Consolidated School District (Leflore)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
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

let rules: StateRules;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'ms-schools-'));
  const templatePath = join(scratch, 'ms.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'MS',
    holidays: (year) => ({ state: 'MS', year, holidays: federalHolidays(year) }),
    parts: [msSchoolsPart, stubbedSectionsPart(fragment.template, msSchoolsPart)],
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

const BOARD_DISTRICTS = [1, 2, 3, 4, 5];

function boards(jurisdiction: string, body: string, seats = 1) {
  return BOARD_DISTRICTS.map(
    (n) =>
      ['school-board', `${jurisdiction} ${body}, District ${String(n)}`, seats, false] as const,
  );
}

describe('MS school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MS' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const own = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(own.map((entry) => entry.schedule))]).toEqual(msSchoolsPart.schedules);
    expect([...new Set(own.map((entry) => entry.track_set))].sort()).toEqual(
      [...msSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels]),
    ).toEqual([
      ['school-district', true, ['03 - ELEMENTARY AND SECONDARY']],
      ['community-college-district', false, ['04 - POST-SECONDARY']],
    ]);
  });

  it('county boards of education by district', () => {
    // Five members, one from each of five board of education districts (§ 37-5-1).
    expect(own(HINDS_SCHOOLS)).toEqual(
      boards('Hinds County School District', 'Board of Education'),
    );
    const district1 = officeTitled('Hinds County School District Board of Education, District 1');
    expect(district1.term_years).toBe(6);
    expect(district1.body_size).toBe(5);
    expect(district1.partisan).toBe(false);
    expect(district1.pay_annual_cents).toBeNull();
  });

  it('a district of each entry gets its board', () => {
    // Holmes County's consolidated district elects its county board of education by district
    // (§ 37-5-7(4)); Greenwood-Leflore's members serve four years (§ 37-5-7(3)(b)); consolidated and
    // line consolidated districts elect five trustees from five trustee districts (§ 37-7-207).
    expect(own(HOLMES_CONSOLIDATED)).toEqual(
      boards('Holmes County Consolidated School District', 'Board of Education'),
    );
    expect(own(GREENWOOD_LEFLORE)).toEqual(
      boards('Greenwood-Leflore Consolidated School District', 'Board of Education'),
    );
    expect(own(LELAND)).toEqual(boards('Leland School District', 'Board of Trustees'));
    expect(own(WESTERN_LINE)).toEqual(boards('Western Line School District', 'Board of Trustees'));
    expect(
      officeTitled('Holmes County Consolidated School District Board of Education, District 3')
        .term_years,
    ).toBe(4);
    expect(
      officeTitled('Greenwood-Leflore Consolidated School District Board of Education, District 3')
        .term_years,
    ).toBe(4);
    expect(officeTitled('Leland School District Board of Trustees, District 3').term_years).toBe(5);
  });

  it('an appointed or unsized board gets the unit placeholder', () => {
    // A municipal separate district's trustees are chosen by the city's governing authorities, with
    // only added-territory members elected (§ 37-7-203(1)): no entry, so PIPE-expand step 3's
    // placeholder with every act-on field null and no election.
    expect(own(JACKSON_PUBLIC)).toEqual([
      ['school-board', 'Jackson Public School District', 1, true],
    ]);
    // A level-02 county unit (a career and technical center) has no government type: placeholder.
    expect(own(HINDS_CAREER)).toEqual([
      ['school-board', 'Hinds County Career and Technical Center', 1, true],
    ]);
    for (const title of [
      'Jackson Public School District',
      'Hinds County Career and Technical Center',
    ]) {
      const office = officeTitled(title);
      expect(office.partisan).toBeNull();
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });

  it('a community college board gets no office', () => {
    // Trustees are chosen by the boards of supervisors (§ 37-29-65(6)).
    expect(officesOf(run, HINDS_CC)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Holmes County: the first Tuesday after the first Monday in November 2027 (§ 37-5-7(4): 2023
    // and every four years), and the runoff four weeks later on 30 November (Laws 2024, S.B. 2144).
    for (const n of BOARD_DISTRICTS) {
      const office = officeTitled(
        `Holmes County Consolidated School District Board of Education, District ${String(n)}`,
      );
      expect(electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
        ['2027-11-02', 'general', null],
        ['2027-11-30', 'general_runoff', null],
      ]);
    }
    // The others are elected at the general of each year in which a member's term ends, which no
    // source read gives per district: no election year is guessed (D-923).
    for (const title of [
      'Hinds County School District Board of Education, District 1',
      'Greenwood-Leflore Consolidated School District Board of Education, District 1',
      'Leland School District Board of Trustees, District 1',
      'Western Line School District Board of Trustees, District 5',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });

  it('the 2027 Holmes County window comes from the part', () => {
    // 105 days before 2 November 2027 is 20 July; 75 days before is 19 August, by 5:00 p.m.,
    // with the county election commissioners (§ 37-5-9 as Laws 2025, S.B. 2659 left it).
    const office = officeTitled(
      'Holmes County Consolidated School District Board of Education, District 1',
    );
    const [general] = electionsOf(run, office.slug);
    expect(general).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === general?.source_key);
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file]),
    ).toEqual([
      ['nonpartisan', '2027-07-20', '2027-08-19', '17:00', 'the county election commissioners'],
    ]);
  });
});
