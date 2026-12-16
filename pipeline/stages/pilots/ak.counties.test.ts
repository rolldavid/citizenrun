// Alaska's counties family (D-950): its fragment checked alone, then expanded with the family's
// part over two captures of stage 1 rows: the Matanuska-Susitna Borough (02170: seven assembly
// districts and its own November election), the Fairbanks North Star Borough (02090: nine assembly
// seats at large, elected in part each October) and the Haines Borough (02100: no assembly size
// read, so the placeholder entry's office beside the borough mayor); then the unified
// municipalities the listing holds as city units, Anchorage (02020: twelve members from six
// districts and the April election) and Juneau (02110). Every expected value below is worked by
// hand from the fragment, the cited sections and the captures' listing rows, never computed by the
// code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akCountiesPart } from '@citizenrun/rules/states/ak/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'counties.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'counties');

const MATSU = 'census:122698'; // Matanuska-Susitna Borough, population 117,613
const FAIRBANKS = 'census:100208'; // Fairbanks North Star Borough, population 94,951
const HAINES = 'census:122697'; // Haines Borough, population 2,104
const ANCHORAGE = 'census:194463'; // Anchorage municipality, population 289,600
const JUNEAU = 'census:160762'; // Juneau city and borough, population 31,572

const federal = (year: number) => ({ state: 'AK', year, holidays: federalHolidays(year) });

/** The ids the merged template names that this family's part does not, answered with nothing. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !akCountiesPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !akCountiesPart.trackSets.includes(id)),
  };
}

function withStubs(fragment: FragmentTemplate): StateRules {
  const ids = stubbedIds(fragment);
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AK', holidays: federal, parts: [akCountiesPart, stubs] });
}

let fragmentText: string;
let fragment: FragmentTemplate;
let template: StateTemplate;
let rules: StateRules;
let runs: PilotRun[];
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  rules = withStubs(fragment);
  tmp = await mkdtemp(join(tmpdir(), 'ak-counties-'));
  const templatePath = join(tmp, 'ak.yaml');
  await writeFile(templatePath, fragment.text);
  runs = [];
  for (const folder of ['boroughs', 'unified']) {
    runs.push(
      await runPilotExpansion({
        templatePath,
        rules,
        units: await loadPilotUnits(join(FIXTURES, folder)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 120_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function runOf(key: string): PilotRun {
  const found = runs.find((run) => officesOf(run, key).length > 0);
  if (found === undefined) {
    throw new Error(`no run holds offices of ${key}`);
  }
  return found;
}

type Row = [string, string, number, boolean];

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(runOf(key), key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(runOf(key), key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): string[] {
  return electionsOf(runOf(key), officeByTitle(key, title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function districts(prefix: string, n: number, seats: number): Row[] {
  return Array.from({ length: n }, (_, i): Row => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    seats,
    false,
  ]);
}

// The window runs from 2025-11-09 (400 days back) to 2029-12-13. The first Tuesday of October
// (AS 29.26.040): 6 October 2026, 5 October 2027, 3 October 2028, 2 October 2029.
const OCTOBERS = [
  '2026-10-06 general',
  '2027-10-05 general',
  '2028-10-03 general',
  '2029-10-02 general',
];

describe('Alaska counties fragment', () => {
  it('the fragment checks alone', async () => {
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', reference, { state: 'AK' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'AK',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.key === 'county' || t.key === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => ['county-commission', 'county-executive'].includes(o.office_type));
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...akCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...akCountiesPart.trackSets].sort(),
    );
    // AS 29.20.620: each governing body sets the salaries of its elected officials.
    expect(template.county_pay).toBe('local');
    expect(akCountiesPart.countyPay).toBeUndefined();
    expect(offices.map((o) => o.pay)).toEqual(offices.map(() => ({ local: true })));
    expect(template.county_sets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(MATSU)).toEqual([
      ...districts('Matanuska-Susitna Borough Assembly Member', 7, 1),
      ['Matanuska-Susitna Borough Mayor', 'county-executive', 1, false],
    ]);
    expect(unitOffices(FAIRBANKS)).toEqual([
      ['Fairbanks North Star Borough Assembly', 'county-commission', 9, false],
      ['Fairbanks North Star Borough Mayor', 'county-executive', 1, false],
    ]);
    // Charter § 4.01: six districts, each electing two members.
    expect(unitOffices(ANCHORAGE)).toEqual([
      ...districts('Anchorage Assembly Member', 6, 2),
      ['Mayor of Anchorage', 'county-executive', 1, false],
    ]);
    expect(unitOffices(JUNEAU)).toEqual([
      ['Juneau Assembly', 'county-commission', 8, false],
      ['Mayor of Juneau', 'county-executive', 1, false],
    ]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    expect(unitOffices(HAINES)).toEqual([
      ['Haines Borough Assembly', 'county-commission', 1, true],
      ['Haines Borough Mayor', 'county-executive', 1, false],
    ]);
    const assembly = officeByTitle(HAINES, 'Haines Borough Assembly');
    expect([
      assembly.placeholder,
      assembly.office_type_id,
      assembly.seats,
      assembly.seats_up_next,
      assembly.partisan,
      assembly.pay_annual_cents,
    ]).toEqual([true, 'county-commission', 1, null, null, null]);
    const run = runOf(HAINES);
    expect(run.expand.officePowers.filter((p) => p.office_key === assembly.slug)).toEqual([]);
    // PIPE-expand steps 2 and 8: the placeholder's office takes every regular election of its
    // schedule, the first Tuesday of October (AS 29.26.040), with its seats up not known.
    expect(electionDates(HAINES, 'Haines Borough Assembly')).toEqual(OCTOBERS);
    // No step 3 placeholder beside the mayor.
    expect(officesOf(run, HAINES).filter((o) => o.title === 'Haines Borough')).toEqual([]);
    // A cited assembly keeps its count and gets no placeholder office.
    expect(officesOf(runOf(MATSU), MATSU).filter((o) => o.placeholder)).toEqual([]);
    expect(officesOf(runOf(FAIRBANKS), FAIRBANKS).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Fairbanks and Juneau elect part of their assemblies at every regular election.
    expect(electionDates(FAIRBANKS, 'Fairbanks North Star Borough Assembly')).toEqual(OCTOBERS);
    expect(electionDates(JUNEAU, 'Juneau Assembly')).toEqual(OCTOBERS);
    // Juneau's mayor was elected in 2024 for three years: 2027.
    expect(electionDates(JUNEAU, 'Mayor of Juneau')).toEqual(['2027-10-05 general']);
    // Anchorage's mayor was elected in 2024 for three years: the first Tuesday of April 2027.
    expect(electionDates(ANCHORAGE, 'Mayor of Anchorage')).toEqual(['2027-04-06 general']);
    // A borough mayor with no cited year, and an assembly elected by district, wait for a cycle a
    // source anchors (D-923): no election is guessed.
    expect(electionDates(MATSU, 'Matanuska-Susitna Borough Mayor')).toEqual([]);
    expect(electionDates(FAIRBANKS, 'Fairbanks North Star Borough Mayor')).toEqual([]);
    expect(electionDates(HAINES, 'Haines Borough Mayor')).toEqual([]);
    expect(electionDates(MATSU, 'Matanuska-Susitna Borough Assembly Member, District 1')).toEqual(
      [],
    );
    expect(electionDates(ANCHORAGE, 'Anchorage Assembly Member, District 1')).toEqual([]);
  });

  it("Anchorage's mayor files between the 81st and the 67th day before the election", () => {
    const run = runOf(ANCHORAGE);
    const mayor = officeByTitle(ANCHORAGE, 'Mayor of Anchorage');
    const [election] = electionsOf(run, mayor.slug);
    // The 2027 calendar: filing opens Friday, January 15 and closes Friday, January 29 at 5:00 p.m.
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-01-15', '2027-01-29', '17:00']]);
    // A borough whose filing ordinance was not read has no track.
    const fairbanks = runOf(FAIRBANKS);
    const assembly = officeByTitle(FAIRBANKS, 'Fairbanks North Star Borough Assembly');
    for (const e of electionsOf(fairbanks, assembly.slug)) {
      expect(tracksOf(fairbanks, e.source_key)).toEqual([]);
    }
  });

  it('every borough of the listing has its offices', () => {
    // The full-state check for this family's kind: the borough mayor applies to every county unit
    // but the Matanuska-Susitna Borough, which has its own; the assembly placeholder entry gives an
    // assembly to every county unit no cited entry covers. None of the 15 county units of the base
    // load is left uncovered.
    const county = template.government_types.find((t) => t.key === 'county');
    expect(
      (county?.offices ?? []).map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        'matanuska-susitna-borough-assembly',
        'county-commission',
        '^Matanuska-Susitna Borough$',
        false,
      ],
      ['matanuska-susitna-borough-mayor', 'county-executive', '^Matanuska-Susitna Borough$', false],
      [
        'fairbanks-north-star-borough-assembly',
        'county-commission',
        '^Fairbanks North Star Borough$',
        false,
      ],
      ['borough-mayor', 'county-executive', '^(?!Matanuska-Susitna Borough$).*$', false],
      ['borough-assembly', 'county-commission', null, true],
    ]);
  });
});
