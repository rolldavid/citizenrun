// North Dakota's party family (the legislative district parties' precinct committeemen) checked as its
// own fragment, before the state's folder has state.yaml, over the saved Burleigh (38015) and Slope
// (38087) counties. Every expected value below is written by hand from data/templates/nd/party.yaml,
// N.D.C.C. 16.1-03-01 to 16.1-03-03 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ndPartyPart } from '@citizenrun/rules/states/nd/party';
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
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'party');
const CHAPTER = 'https://ndlegis.gov/cencode/t16-1c03.pdf';

/** The two established parties of the Secretary of State's "Political Parties" page. */
const PARTIES = ['democratic_nonpartisan_league', 'republican'] as const;
/** Burleigh County and Slope County, the two counties of the saved capture. */
const COUNTIES = [
  ['38015', 'Burleigh County'],
  ['38087', 'Slope County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no North
 * Dakota part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('nd_party_');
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
    state: 'ND',
    holidays: (year) => ({ state: 'ND', year, holidays: federalHolidays(year) }),
    parts: [ndPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'nd-party-'));
  const templatePath = join(scratch, 'nd.yaml');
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

describe('North Dakota party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'ND' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'ND',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...ndPartyPart.schedules, ...ndPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('nd_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 16.1-03-01(2): a caucus of every legislative district party; 16.1-03-03: where the party
    // organizes by precinct, one committeeman per 250 of its votes in the precinct, for two years.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('N.D.C.C. § 16.1-03-01(2)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.value.startsWith('one or more seats per precinct')).toBe(true);
    expect(committee.seats_rule.citation).toBe('N.D.C.C. § 16.1-03-03');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('N.D.C.C. § 16.1-03-03');
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count,
        o.term_years?.value,
        o.placeholder,
      ]),
    ).toEqual([['precinct-committeeman', 'party-precinct-committee', null, 2, true]]);
    for (const office of committee.offices) {
      expect(office.schedule).toBe('nd_party_caucus');
      expect(office.track_set).toBe('nd_party_no_filing');
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['residency', 'N.D.C.C. § 16.1-03-03'],
        ['other', 'N.D.C.C. § 16.1-03-02(1)'],
        ['other', 'N.D.C.C. § 16.1-03-02(3)'],
      ]);
    }
    // Every value is cited to chapter 16.1-03 on the Legislative Assembly's own site.
    for (const cited of [committee.selection, committee.seats_rule, committee.term_years]) {
      expect(cited?.source_url).toBe(CHAPTER);
    }
  });

  it('no eligibility says registered voter', () => {
    // North Dakota has no voter registration: the code's word is the qualified elector.
    expect(fragmentText).not.toContain('registered_voter');
    for (const office of committee.offices) {
      expect(office.eligibility.some((e) => e.kind === 'registered_voter')).toBe(false);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key's words.
    expect(parties).toEqual([
      [
        'party:ND:38015:democratic_nonpartisan_league',
        'Burleigh County Democratic Nonpartisan League Party',
      ],
      ['party:ND:38015:republican', 'Burleigh County Republican Party'],
      [
        'party:ND:38087:democratic_nonpartisan_league',
        'Slope County Democratic Nonpartisan League Party',
      ],
      ['party:ND:38087:republican', 'Slope County Republican Party'],
    ]);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.placeholder,
        o.party_selection,
        o.district_key,
      ]);
      // The committeemen, whose number follows the party's vote in each precinct, as one seat on the
      // county polygon (D-318); a two-year term (16.1-03-03).
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Precinct Committeeman`,
          'party-precinct-committee',
          1,
          2,
          true,
          'caucus',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:ND:38015:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))]).toEqual([
      'precinct-committeeman',
    ]);
    expect(partyOffices).toHaveLength(4);
  });

  it('party seats are caucus seats with no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(run, `party:ND:${geoid}:${party}`);
        expect(offices).toHaveLength(1);
        for (const office of offices) {
          expect(office.party_selection).toBe('caucus');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            'N.D.C.C. § 16.1-03-01(2)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});
