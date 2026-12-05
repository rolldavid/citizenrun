// Utah's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Salt Lake and Daggett counties with the family's own rules part. Every expected
// value below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utSchoolsPart } from '@citizenrun/rules/states/ut/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'schools');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const SALT_LAKE_CITY = 'census:211088'; // 03, Salt Lake City School District (Salt Lake)
const DAGGETT = 'census:135925'; // 03, Daggett School District (Daggett)
const STATE = 'state:UT';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let rules: StateRules;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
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
  scratch = await mkdtemp(join(tmpdir(), 'ut-schools-'));
  const templatePath = join(scratch, 'ut.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'UT',
    holidays: (year) => ({ state: 'UT', year, holidays: federalHolidays(year) }),
    parts: [utSchoolsPart, stubbedSectionsPart(fragment.template, utSchoolsPart)],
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

describe('UT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'UT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment validates with the part, which exports each id it names', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(fragment.text, {
      state: 'UT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    const own = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      entry.schedule.startsWith('ut_school_'),
    );
    expect(new Set(own.map(({ entry }) => entry.schedule))).toEqual(
      new Set(utSchoolsPart.schedules),
    );
    expect(new Set(own.map(({ entry }) => entry.track_set))).toEqual(
      new Set(utSchoolsPart.trackSets),
    );
  });

  it('each saved unit expands to its offices', () => {
    // The board's size follows each district's student count (Utah Code 20A-14-202(1)) and no
    // official source gives it per district: the placeholder entry's office, one per district.
    for (const [key, title] of [
      [SALT_LAKE_CITY, 'Salt Lake City School District Board of Education'],
      [DAGGETT, 'Daggett School District Board of Education'],
    ] as const) {
      expect(
        officesOf(run, key).map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
      ).toEqual([['school-board', title, 1, true]]);
    }
    const board = officeTitled('Salt Lake City School District Board of Education');
    expect(board.partisan).toBe(false);
    expect(board.term_years).toBeNull();
    expect(board.district_key).toBe('tiger:unsd:4900870');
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
    expect([seven.seats, seven.body_size, seven.term_years, seven.partisan]).toEqual([
      1,
      15,
      4,
      true,
    ]);
    expect(seven.district_key).toBe('parent_fallback:state:UT:district-7');
  });

  it('elections follow the schedules', () => {
    // Each regular primary (fourth Tuesday in June) and general (first Tuesday after the first
    // Monday in November) of the even years in the window: 2026 and 2028.
    expect(elections('Salt Lake City School District Board of Education')).toEqual([
      ['2026-06-23', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-06-27', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // District 1 is in the 2022 group (Utah Code 20A-14-103(1)(a)(i)): 2026; District 3 in the
    // 2024 group: 2028. Each party's primary, then the general.
    expect(elections('State Board of Education, District 1')).toEqual([
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(elections('State Board of Education, District 3')).toEqual([
      ['2028-06-27', 'primary', 'democratic'],
      ['2028-06-27', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('the filing tracks are the part rules', () => {
    const board = electionsOf(
      run,
      officeTitled('Salt Lake City School District Board of Education').slug,
    );
    const primary2028 = board.find((e) => e.election_date === '2028-06-27');
    expect(primary2028).toBeDefined();
    // 2028: 1 January is a Saturday, so Monday the 3rd to Friday the 7th.
    expect(
      tracksOf(run, primary2028?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2028-01-03', '2028-01-07']]);
  });
});
