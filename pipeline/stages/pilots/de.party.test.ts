// Delaware's party family (the county committees) checked as its own fragment, before the state's
// folder has state.yaml. Every expected value below is written by hand from
// data/templates/de/party.yaml, 15 Del. C. §§ 101(9), 3113 and 3301(d) and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dePartyPart } from '@citizenrun/rules/states/de/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'party');

/** The major parties, "the Democratic and Republican Parties" (the Department's ballot page). */
const PARTIES = ['democratic', 'republican'] as const;
/** Delaware's three counties, every county of stage 1's county layer. */
const COUNTIES = [
  ['10001', 'Kent County'],
  ['10003', 'New Castle County'],
  ['10005', 'Sussex County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Delaware part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('de_party_');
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
/** The same fragment with its selection set to `none`, to show the selection makes the offices. */
let noneRun: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DE',
    holidays: (year) => ({ state: 'DE', year, holidays: federalHolidays(year) }),
    parts: [dePartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'de-party-'));
  const templatePath = join(scratch, 'de.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
  const noneText = fragment.text.replace(
    /(selection:\s*\n\s*value:\s*)['"]?party_meeting['"]?/,
    "$1'none'",
  );
  expect(noneText).not.toBe(fragment.text);
  const nonePath = join(scratch, 'de-none.yaml');
  await writeFile(nonePath, noneText);
  noneRun = await runPilotExpansion({
    templatePath: nonePath,
    rules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('Delaware party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'DE' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'DE',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...dePartyPart.schedules, ...dePartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('de_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // § 3113: offices within a party may be chosen by convention; § 101(9): the county committee is
    // the body the party itself organizes and constitutes. No section puts a seat on a ballot.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('15 Del. C. § 3113');
    expect(committee.selection.source_url).toBe(
      'https://delcode.delaware.gov/title15/c031/sc01/index.html',
    );
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('15 Del. C. § 101(9)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count,
        o.term_years,
        o.term_start,
        o.placeholder,
        o.schedule,
        o.track_set,
        o.partisan?.value,
        o.partisan?.citation,
      ]),
    ).toEqual([
      [
        'county-committee-member',
        'party-committee',
        null,
        null,
        null,
        true,
        'de_party_county_committee',
        'de_party_no_filing',
        true,
        '15 Del. C. § 3301(d)',
      ],
    ]);
    // The code states no qualification of its own for a committee member.
    const [office] = committee.offices;
    expect(office?.eligibility).toEqual([]);
    expect(office?.job_restrictions).toEqual([]);
    expect(office?.wikidata_position).toBeNull();
    expect(office?.roster_url).toBeNull();
  });

  it('each saved unit expands to its offices', () => {
    // Every county of the state is in the county layer the party step reads.
    expect(
      units.districts
        .filter((d) => d.source_key.startsWith('tiger:county:'))
        .map((d) => [d.source_key, d.name])
        .sort(),
    ).toEqual(COUNTIES.map(([geoid, name]) => [`tiger:county:${geoid}`, name]));
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county and party, in key order.
    expect(parties).toEqual([
      ['party:DE:10001:democratic', 'Kent County Democratic Party'],
      ['party:DE:10001:republican', 'Kent County Republican Party'],
      ['party:DE:10003:democratic', 'New Castle County Democratic Party'],
      ['party:DE:10003:republican', 'New Castle County Republican Party'],
      ['party:DE:10005:democratic', 'Sussex County Democratic Party'],
      ['party:DE:10005:republican', 'Sussex County Republican Party'],
    ]);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]);
      // The committee, whose number of members the party sets, as one seat.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Committee Member`,
          'party-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:DE:10003:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))]).toEqual([
      'county-committee-member',
    ]);
  });

  it('party-meeting committees get no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(run, `party:DE:${geoid}:${party}`);
        expect(offices).toHaveLength(1);
        for (const office of offices) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('15 Del. C. § 3113');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });

  it('every party jurisdiction gets an office', () => {
    // The family's share of the full-state check: each of the 3 counties' 2 party jurisdictions
    // holds the committee office, so 0 are uncovered.
    const keys = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key);
    expect(keys).toHaveLength(COUNTIES.length * PARTIES.length);
    expect(keys.filter((key) => officesOf(run, key).length === 0)).toEqual([]);
  });

  it('the selection alone makes the offices', () => {
    // The same fragment with `none` makes no party jurisdiction, district or office
    // (PIPE-expand step 6): `party_meeting` is what puts the county committees in.
    expect(noneRun.expand.jurisdictions.filter((j) => j.kind === 'party')).toEqual([]);
    expect(
      noneRun.expand.districts.filter((d) => d.source_key.startsWith('county_approx:party:')),
    ).toEqual([]);
    expect(noneRun.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party')).toEqual([]);
  });
});
