// Tennessee's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Carroll and Shelby counties with the family's rules part. Every expected value
// below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { tnSchoolsPart } from '@citizenrun/rules/states/tn/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'schools');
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
    // Partisan is left null: a county party may choose a primary (a local exception, D-330); the
    // part gives the August general with no party and the nonpartisan track only.
    const district1 = officeTitled('Shelby County Board of Education Member, District 1');
    expect(district1.partisan).toBeNull();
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
