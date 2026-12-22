// Alaska's party family (precinct party committees and party district committees) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/ak/party.yaml, AS 15.10.170(a), 15.25.010, 15.80.008(a)(2) and 15.80.010(25)
// and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akRules } from '@citizenrun/rules/states/ak';
import { akPartyPart } from '@citizenrun/rules/states/ak/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ak');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'party');

/** The three recognized parties the Division of Elections' Political Parties page lists, as keyed. */
const PARTIES = ['democratic', 'libertarian', 'republican'] as const;
/**
 * The Municipality of Anchorage (a unified municipality, a county-kind unit) and the Bethel Census
 * Area (a county-equivalent of the unorganized borough with no government), the capture's counties.
 */
const COUNTIES = [
  ['02020', 'Anchorage Municipality'],
  ['02050', 'Bethel Census Area'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Alaska
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates and expands with the family's part.
 */
function stubPart(template: StateTemplate): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.statewide,
    ...template.government_types.flatMap((g) => g.offices),
    ...template.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('ak_party_');
  return {
    family: 'fixture-sections',
    schedules: [...new Set(entries.map((e) => e.schedule).filter((id) => !own(id)))],
    trackSets: [...new Set(entries.map((e) => e.track_set).filter((id) => !own(id)))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragmentText: string;
let committee: PartyCommittee;
let fragment: FragmentTemplate;
let rules: StateRules;
let units: PilotUnits;
let run: PilotRun;
/** The same fragment with its selection set to `party_meeting`, to show the counties are there. */
let meetingRun: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AK',
    holidays: (year) => ({ state: 'AK', year, holidays: federalHolidays(year) }),
    parts: [akPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ak-party-'));
  const templatePath = join(scratch, 'ak.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units,
    today: TODAY,
    now: NOW,
  });
  const meetingText = fragment.text.replace(
    /(selection:\s*\n\s*value:\s*)['"]?none['"]?/,
    "$1'party_meeting'",
  );
  expect(meetingText).not.toBe(fragment.text);
  const meetingPath = join(scratch, 'ak-meeting.yaml');
  await writeFile(meetingPath, meetingText);
  meetingRun = await runPilotExpansion({
    templatePath: meetingPath,
    rules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('Alaska party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'AK' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'AK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...akPartyPart.schedules, ...akPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ak_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // AS 15.10.170(a): a precinct committee acts only where the party has organized one; no section
    // says how committee members are chosen or puts a party office on a public ballot.
    expect(committee.selection.value).toBe('none');
    expect(committee.selection.citation).toBe('AS 15.10.170(a)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('AS 15.80.008(a)(2)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.term_years,
        o.placeholder ?? false,
        o.schedule,
        o.track_set,
        o.partisan?.citation,
      ]),
    ).toEqual([
      [
        'precinct-party-committee-member',
        'party-precinct-committee',
        null,
        null,
        true,
        'ak_party_committee',
        'ak_party_no_filing',
        'AS 15.10.170(a)',
      ],
      [
        'party-district-committee-member',
        'party-committee',
        null,
        null,
        true,
        'ak_party_committee',
        'ak_party_no_filing',
        'AS 15.80.010(25)',
      ],
    ]);
    // The code states no qualification of its own for a committee member.
    for (const office of committee.offices) {
      expect(office.eligibility).toEqual([]);
      expect(office.job_restrictions).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Both counties of the capture are in the county layer the party step reads.
    expect(
      units.districts
        .filter((d) => d.source_key.startsWith('tiger:county:'))
        .map((d) => [d.source_key, d.name])
        .sort(),
    ).toEqual(COUNTIES.map(([geoid, name]) => [`tiger:county:${geoid}`, name]));
    // party committees follow the selection: with `none`, no party jurisdiction, district or office.
    expect(run.expand.jurisdictions.filter((j) => j.kind === 'party')).toEqual([]);
    expect(
      run.expand.districts.filter((d) => d.source_key.startsWith('county_approx:party:')),
    ).toEqual([]);
    expect(run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party')).toEqual([]);
    expect(
      run.expand.offices.filter(
        (o) =>
          o.office_type_id === 'party-precinct-committee' || o.office_type_id === 'party-committee',
      ),
    ).toEqual([]);
    expect(run.deadlines.tracks).toEqual([]);
  });

  it('the selection alone keeps the offices out', () => {
    // The same fragment with `party_meeting` would make one party jurisdiction per county and party,
    // each with the two committee entries: `none` is what leaves them out (PIPE-expand step 6).
    expect(
      meetingRun.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual(
      COUNTIES.flatMap(([geoid]) => PARTIES.map((party) => `party:AK:${geoid}:${party}`)).sort(),
    );
    expect(
      meetingRun.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party'),
    ).toHaveLength(COUNTIES.length * PARTIES.length * 2);
  });
});

describe('Alaska statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, the Municipality of Anchorage and the Bethel Census Area.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'AK',
      officeTypeIds,
      powerIds,
      rules: akRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: akRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.selection.value).toBe('none');
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([
      'precinct-party-committee-member',
      'party-district-committee-member',
    ]);

    // Written explicitly on both entries: no section of Title 15 fixes when a committee member's
    // term begins or states a term, and neither Title 15 nor the Constitution states a
    // qualification for a committee member.
    for (const [index, written] of committee.offices.entries()) {
      expect('term_start' in written, written.key).toBe(true);
      expect(written.term_start, written.key).toBeNull();
      const entry = merged.party_committee.offices[index];
      expect(entry?.term_start, written.key).toBeNull();
      expect(entry?.term_years, written.key).toBeNull();
      expect(mergedRun.template.template.party_committee.offices[index]?.term_start).toBeNull();
      expect(entry?.eligibility, written.key).toEqual([]);
      expect(entry?.job_restrictions, written.key).toEqual([]);
    }

    // With the selection `none`, neither saved county gets a party unit, office or election under
    // the merged module, so no party office carries a term start or an eligibility row.
    expect(mergedRun.expand.jurisdictions.filter((j) => j.kind === 'party')).toEqual([]);
    expect(mergedRun.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party')).toEqual([]);
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        expect(officesOf(mergedRun, `party:AK:${geoid}:${party}`)).toEqual([]);
      }
    }
    expect(
      mergedRun.expand.offices.filter(
        (o) =>
          o.office_type_id === 'party-precinct-committee' || o.office_type_id === 'party-committee',
      ),
    ).toEqual([]);
  });
});
