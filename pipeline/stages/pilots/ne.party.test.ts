// Nebraska's party family (the county convention delegates) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/ne/party.yaml, Neb. Rev. Stat. 32-401 and 32-707 and the family's rules part. The
// statute pass's block reads the merged folder with the registered module (D-942, D-950).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neRules } from '@citizenrun/rules/states/ne';
import { nePartyPart } from '@citizenrun/rules/states/ne/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ne');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'party');

/** The six parties of the Secretary of State's ballot order of 26 August 2026, in that order. */
const PARTIES = [
  ['republican', 'Republican'],
  ['democratic', 'Democratic'],
  ['libertarian', 'Libertarian'],
  ['legal_marijuana_now', 'Legal Marijuana Now'],
  ['nebraska_working_people', 'Nebraska Working People'],
  ['america_first', 'America First'],
] as const;
/** Douglas County and Scotts Bluff County, the two counties of the saved capture. */
const COUNTIES = [
  ['31055', 'Douglas County'],
  ['31157', 'Scotts Bluff County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Nebraska part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const t = fragment.template;
  const entries = [
    ...t.legislature,
    t.federal.us_house,
    t.federal.us_senate,
    ...t.statewide,
    ...t.government_types.flatMap((g) => g.offices),
    ...t.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('ne_party_');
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
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NE',
    holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
    parts: [nePartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ne-party-'));
  const templatePath = join(scratch, 'ne.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('Nebraska party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'NE' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'NE',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...nePartyPart.schedules, ...nePartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ne_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 32-707: the parties hold county conventions and set their delegates' quota themselves.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('Neb. Rev. Stat. 32-707(1)');
    expect(committee.unit).toBe('county');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(committee.offices.map((o) => [o.key, o.office_type, o.placeholder])).toEqual([
      ['county-convention-delegate', 'party-precinct-committee', true],
    ]);
    const [entry] = committee.offices;
    expect(entry?.seats.count).toBeNull();
    expect(entry?.schedule).toBe('ne_party_no_public_election');
    expect(entry?.track_set).toBe('ne_party_no_filing');
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // The output is in key order: one jurisdiction per county of the capture and party.
    const expected = COUNTIES.flatMap(([geoid, county]) =>
      PARTIES.map(([key, label]) => [`party:NE:${geoid}:${key}`, `${county} ${label} Party`]),
    ).sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
    expect(parties).toEqual(expected);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]);
      // One delegate office per county party; its quota is the party's (32-707(2)), so one seat.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Delegate to the County Convention`,
          'party-precinct-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:NE:31055:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
  });

  it('a party meeting office has no election and no filing track', () => {
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const office = officesOf(run, `party:NE:${geoid}:${key}`)[0];
        expect(office?.party_selection).toBe('party_meeting');
        expect(office?.field_meta['party_selection']?.rule_citation).toBe(
          'Neb. Rev. Stat. 32-707(1)',
        );
        expect(electionsOf(run, office?.slug ?? '')).toEqual([]);
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

/** Neb. Rev. Stat. 32-707(2), the only qualification the Election Act states for a delegate. */
const URL_32_707 = 'https://nebraskalegislature.gov/laws/statutes.php?statute=32-707';
const QUOTE_32_707_2 =
  'If there is not a full quota of delegates for the county convention as established by the political party, the delegates at the county convention may select delegates to fill the quota from the registered voters affiliated with the political party in the county.';
/** The candidate filing form's oath (32-607), the state's common registered_voter rule. */
const URL_32_607 = 'https://nebraskalegislature.gov/laws/statutes.php?statute=32-607';

describe('Nebraska statute pass, party', () => {
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'NE',
      officeTypeIds,
      powerIds,
      rules: neRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: neRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    const [entry] = merged.party_committee.offices;
    // The Election Act gives a delegate no term, so no term start (32-707, 32-710).
    expect(entry?.term_start).toBeNull();
    expect(entry?.term_years).toBeNull();
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();
    expect(
      entry?.eligibility.map((row) => [row.kind, row.value, row.source_url, row.citation]),
    ).toEqual([
      [
        'registered_voter',
        'a registered voter in the county, for a delegate the convention selects to fill the quota',
        URL_32_707,
        'Neb. Rev. Stat. 32-707(2)',
      ],
      [
        'party_member',
        'a registered voter affiliated with the party in the county, for a delegate the convention selects to fill the quota',
        URL_32_707,
        'Neb. Rev. Stat. 32-707(2)',
      ],
    ]);
    for (const row of entry?.eligibility ?? []) {
      expect(row.quote).toBe(QUOTE_32_707_2);
    }

    // The state's common rules name the filing-form oath as registered_voter; the delegate's own
    // row of that kind takes its place.
    expect(merged.eligibility_common.map((row) => [row.kind, row.source_url])).toContainEqual([
      'registered_voter',
      URL_32_607,
    ]);
    const expected = (entry?.eligibility ?? []).map((row) => ({
      kind: row.kind,
      value: row.value,
      quote: row.quote,
      source_url: row.source_url,
      // The harness grounds nothing, so one ungrounded source is low.
      confidence: 'low',
    }));
    expect(expected).toHaveLength(2);
    // Every county party of the saved counties carries the fragment's rows, in kind order.
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const offices = officesOf(mergedRun, `party:NE:${geoid}:${key}`);
        expect(offices.map((o) => o.office_type_id)).toEqual(['party-precinct-committee']);
        const [office] = offices;
        expect(office?.eligibility).toEqual(expected);
        expect(office?.eligibility?.some((row) => row.source_url === URL_32_607)).toBe(false);
        expect(office?.party_selection).toBe('party_meeting');
        expect(electionsOf(mergedRun, office?.slug ?? '')).toEqual([]);
      }
    }
  });
});
