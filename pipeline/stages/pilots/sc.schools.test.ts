// South Carolina's school and education boards fragment (D-950, D-951): checked alone and expanded
// over saved units of Berkeley, Charleston and Greenville counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scSchoolsPart } from '@citizenrun/rules/states/sc/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'charleston-board-of-trustees',
  'berkeley-board-of-education',
  'berkeley-board-of-education-at-large',
  'state-superintendent-of-education',
]);

const STATE = 'state:SC';
const CHARLESTON = 'census:118585'; // Charleston County School District (Charleston)
const BERKELEY = 'census:182728'; // Berkeley County School District (Berkeley)
const GREENVILLE = 'census:210917'; // Greenville County School District (Greenville): no entry

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let rules: StateRules;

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

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'sc-schools-'));
  const templatePath = join(scratch, 'sc.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'SC',
    holidays: (year) => ({ state: 'SC', year, holidays: federalHolidays(year) }),
    parts: [scSchoolsPart, stubbedSectionsPart(fragment.template, scSchoolsPart)],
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

function boards(jurisdiction: string, body: string, count: number) {
  return Array.from(
    { length: count },
    (_, i) =>
      ['school-board', `${jurisdiction} ${body}, District ${String(i + 1)}`, 1, false] as const,
  );
}

describe('SC school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'SC' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...scSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...scSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels]),
    ).toEqual([['school-district', true, ['03 - ELEMENTARY AND SECONDARY']]]);
  });

  it('a school district with a read act: Charleston', () => {
    // Nine members, one from each of nine single-member election districts (Act 182 of 2020).
    expect(own(CHARLESTON)).toEqual(
      boards('Charleston County School District', 'Board of Trustees', 9),
    );
    const district1 = officeTitled(
      'Charleston County School District Board of Trustees, District 1',
    );
    expect(district1.term_years).toBe(4);
    expect(district1.body_size).toBe(9);
    expect(district1.partisan).toBe(false);
    expect(district1.pay_annual_cents).toBeNull();
  });

  it('a school district with a read act: Berkeley', () => {
    // Eight members from single-member districts and one at large (Act 251 of 2022).
    expect(own(BERKELEY)).toEqual(
      [
        ...boards('Berkeley County School District', 'Board of Education', 8),
        ['school-board', 'Berkeley County School District Board of Education, At Large', 1, false],
      ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    );
    const atLarge = officeTitled('Berkeley County School District Board of Education, At Large');
    expect(atLarge.term_years).toBe(4);
    expect(atLarge.partisan).toBe(false);
  });

  it('a school district without a read act gets its unit placeholder', () => {
    // Greenville's districts are numbered 17 to 28 (Act 257 of 2022), which no label pattern
    // writes: no entry, so PIPE-expand step 3's placeholder, with no election.
    expect(own(GREENVILLE)).toEqual([
      ['school-board', 'Greenville County School District', 1, true],
    ]);
    const office = officeTitled('Greenville County School District');
    expect(office.partisan).toBeNull();
    expect(electionsOf(run, office.slug)).toEqual([]);
  });

  it('the superintendent is a statewide office', () => {
    expect(own(STATE)).toEqual([
      ['state-education-board', 'State Superintendent of Education', 1, false],
    ]);
    const office = officeTitled('State Superintendent of Education');
    expect(office.term_years).toBe(4);
    expect(office.partisan).toBe(true);
  });

  it('elections follow the schedules', () => {
    // The superintendent: group A of 2026 and every four years (S.C. Const. art. VI, § 7), with the
    // June primaries of both parties, their runoffs two weeks later and the November general.
    const superintendent = officeTitled('State Superintendent of Education');
    expect(
      electionsOf(run, superintendent.slug).map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([
      ['2026-06-09', 'primary', 'democratic'],
      ['2026-06-09', 'primary', 'republican'],
      ['2026-06-23', 'primary_runoff', 'democratic'],
      ['2026-06-23', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // Berkeley's at-large member: 2024 and every four years, so 7 November 2028.
    const atLarge = officeTitled('Berkeley County School District Board of Education, At Large');
    expect(electionsOf(run, atLarge.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2028-11-07', 'general', null],
    ]);
    // Members by district: the act gives each district's years, which no by-district entry can
    // carry, so no year is written (D-923).
    for (const title of [
      'Charleston County School District Board of Trustees, District 1',
      'Charleston County School District Board of Trustees, District 2',
      'Berkeley County School District Board of Education, District 1',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });

  it('the 2028 at-large statement is due by noon on 15 August', () => {
    const atLarge = officeTitled('Berkeley County School District Board of Education, At Large');
    const [general] = electionsOf(run, atLarge.slug);
    expect(general).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === general?.source_key);
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file]),
    ).toEqual([
      [
        'nonpartisan',
        null,
        '2028-08-15',
        '12:00',
        'the authority responsible by law for conducting the election',
      ],
    ]);
  });

  it('no judge, regent or community college board office', () => {
    const types = new Set(run.expand.offices.map((o) => o.office_type_id));
    for (const type of ['university-regent', 'community-college-board', 'school-superintendent']) {
      expect(types.has(type), type).toBe(false);
    }
  });
});
