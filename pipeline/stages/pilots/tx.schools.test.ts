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
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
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
    expect(new Set(own.map(({ entry }) => entry.track_set))).toEqual(
      new Set(txSchoolsPart.trackSets),
    );
  });

  it('each saved unit expands to its offices', () => {
    // An independent school district's board keeps the size it had on 1 September 1995 (Educ. Code
    // § 11.051(b)) and its terms and date are its own (§§ 11.059, 11.0581): the type has no entry,
    // so the unit gets its placeholder (PIPE-expand step 3), with no election.
    expect(
      officesOf(run, AUSTIN_ISD).map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
    ).toEqual([['school-board', 'Austin Independent School District', 1, true]]);
    // A junior college district: the milestone 2 placeholder entry's office (D-321).
    expect(
      officesOf(run, AUSTIN_CC).map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
    ).toEqual([['community-college-board', 'Austin Community College Trustee', 1, true]]);
    expect(elections('Austin Independent School District')).toEqual([]);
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
