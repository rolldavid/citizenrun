// North Dakota's party family (the legislative district parties' precinct committeemen) checked as its
// own fragment, before the state's folder has state.yaml, over the saved Burleigh (38015) and Slope
// (38087) counties. Every expected value below is written by hand from data/templates/nd/party.yaml,
// N.D.C.C. 16.1-03-01 to 16.1-03-03 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ndRules } from '@citizenrun/rules/states/nd';
import { ndPartyPart } from '@citizenrun/rules/states/nd/party';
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

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'party');
const CHAPTER = 'https://ndlegis.gov/cencode/t16-1c03.pdf';
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nd');
/** Chapter 16.1-01, whose section 16.1-01-04 defines the qualified elector. */
const ELECTORS = 'https://ndlegis.gov/cencode/t16-1c01.pdf';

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
        ['min_age', 'N.D.C.C. § 16.1-01-04(1)(b)'],
        ['other', 'N.D.C.C. § 16.1-01-04(1)(a)'],
        ['residency', 'N.D.C.C. § 16.1-01-04(1)(c)'],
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

describe('North Dakota statute pass, party', () => {
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'ND',
      officeTypeIds,
      powerIds,
      rules: ndRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ndRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template carries the fragment's block as written.
    expect(merged.party_committee).toEqual(fragment.template.party_committee);
    const [entry] = merged.party_committee.offices;
    expect(entry?.key).toBe('precinct-committeeman');
    // Chapter 16.1-03 gives a two-year term (16.1-03-03) and fixes no day on which it begins.
    expect(entry?.term_start).toBeNull();
    expect(entry?.term_years?.value).toBe(2);
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();
    // The wave's three rows from chapter 16.1-03, then the qualified elector of 16.1-03-02(1) as
    // 16.1-01-04(1) defines one: eighteen, a citizen, thirty days in the precinct.
    expect(
      entry?.eligibility.map((row) => [row.kind, row.value, row.source_url, row.citation]),
    ).toEqual([
      [
        'residency',
        'an elector of the precinct in which the committeeman resides',
        CHAPTER,
        'N.D.C.C. § 16.1-03-03',
      ],
      [
        'other',
        'a qualified elector, to be elected at the party caucus',
        CHAPTER,
        'N.D.C.C. § 16.1-03-02(1)',
      ],
      [
        'other',
        'takes part in no more than one caucus in a year',
        CHAPTER,
        'N.D.C.C. § 16.1-03-02(3)',
      ],
      ['min_age', '18', ELECTORS, 'N.D.C.C. § 16.1-01-04(1)(b)'],
      ['other', 'a citizen of the United States', ELECTORS, 'N.D.C.C. § 16.1-01-04(1)(a)'],
      [
        'residency',
        'a North Dakota resident who has resided in the precinct at least thirty days immediately preceding any election',
        ELECTORS,
        'N.D.C.C. § 16.1-01-04(1)(c)',
      ],
    ]);
    expect(entry?.eligibility.slice(3).map((row) => row.quote)).toEqual([
      'Eighteen years or older; and',
      'To qualify as an elector of this state, an individual must be: a. A citizen of the United States;',
      'A resident of this state who has resided in the precinct at least thirty days immediately preceding any election.',
    ]);
    expect(entry?.job_restrictions).toEqual([]);

    // The state's common rows are all `other`, so the entry's own `other` rows replace them.
    const commonKinds = new Set(merged.eligibility_common.map((row) => row.kind));
    expect([...commonKinds]).toEqual(['other']);
    const commonUrls = new Set(merged.eligibility_common.map((row) => row.source_url));
    const byKind = (kind: string) => (entry?.eligibility ?? []).filter((row) => row.kind === kind);
    // The expansion orders rows by kind, the entry's order holding within a kind.
    const expected = ['min_age', 'residency', 'other'].flatMap(byKind);
    expect(expected).toHaveLength(6);
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(mergedRun, `party:ND:${geoid}:${party}`);
        expect(offices.map((o) => o.office_type_id)).toEqual(['party-precinct-committee']);
        const [office] = offices;
        // The harness grounds nothing, so each row is one ungrounded source: low.
        expect(office?.eligibility).toEqual(
          expected.map((row) => ({
            kind: row.kind,
            value: row.value,
            quote: row.quote,
            source_url: row.source_url,
            confidence: 'low',
          })),
        );
        expect(
          (office?.eligibility ?? []).some((row) => commonUrls.has(row.source_url ?? '')),
        ).toBe(false);
        expect(office?.term_years).toBe(2);
        expect(office?.party_selection).toBe('caucus');
        expect(electionsOf(mergedRun, office?.slug ?? '')).toEqual([]);
      }
    }
  });
});
