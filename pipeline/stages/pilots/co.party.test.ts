// Colorado's party family (the precinct caucus offices) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/co/party.yaml, C.R.S. 1-3-102 and 1-3-103 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coRules } from '@citizenrun/rules/states/co';
import { coPartyPart } from '@citizenrun/rules/states/co/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'party');
const STATUTES = 'https://olls.info/crs/crs2026-title-01.htm';

/** The two parties the Secretary of State's 2026 election calendar names as holding caucuses. */
const PARTIES = ['democratic', 'republican'] as const;
/** Denver and Hinsdale counties, the two counties of the saved capture. */
const COUNTIES = [
  ['08031', 'Denver County'],
  ['08053', 'Hinsdale County'],
] as const;
const PARTY_KEYS = ['county-assembly-delegate', 'precinct-committeeperson'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Colorado part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('co_party_');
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
    state: 'CO',
    holidays: (year) => ({ state: 'CO', year, holidays: federalHolidays(year) }),
    parts: [coPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'co-party-'));
  const templatePath = join(scratch, 'co.yaml');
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

describe('Colorado party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'CO' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...coPartyPart.schedules, ...coPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('co_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 1-3-102: precinct committeepersons and county assembly delegates are elected at the party's
    // precinct caucuses, two committeepersons in each precinct; 1-3-103(1)(a): two-year terms.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('C.R.S. 1-3-102(1)(a)(I)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('C.R.S. 1-3-103(1)(a)');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.seats.count?.citation ?? null,
        o.term_years?.value ?? null,
        o.placeholder,
      ]),
    ).toEqual([
      [
        'precinct-committeeperson',
        'party-precinct-committee',
        2,
        'C.R.S. 1-3-102(2)(a)',
        2,
        undefined,
      ],
      ['county-assembly-delegate', 'party-precinct-committee', null, null, null, true],
    ]);
    for (const office of committee.offices) {
      expect(office.schedule).toBe('co_party_caucus');
      expect(office.track_set).toBe('co_party_no_filing');
      expect(office.partisan?.value).toBe(true);
    }
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['min_age', 'C.R.S. 1-3-102(2)(a)'],
      ['residency', 'C.R.S. 1-3-102(2)(a)'],
      ['party_member', 'C.R.S. 1-3-102(2)(a)'],
    ]);
    const cited = [
      committee.selection,
      committee.seats_rule,
      ...(committee.term_years === null ? [] : [committee.term_years]),
    ];
    for (const value of cited) {
      expect(value.source_url).toBe(STATUTES);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key.
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map((party) => [
          `party:CO:${geoid}:${party}`,
          `${county} ${party === 'democratic' ? 'Democratic' : 'Republican'} Party`,
        ]),
      ),
    );
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.placeholder,
          o.district_key,
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(
        offices.map((o) => o[0]),
        key,
      ).toEqual([
        `${name ?? ''} Delegate to the County Assembly`,
        `${name ?? ''} Precinct Committeeperson`,
      ]);
      // The county assembly delegates, whose number the party's rules set (1-3-103(9)(a)): the
      // entry states no count, so its office is a placeholder of one seat (PIPE-expand step 2).
      const [delegate, committeeperson] = offices;
      expect(delegate, `${key ?? ''} delegate`).toEqual([
        `${name ?? ''} Delegate to the County Assembly`,
        'party-precinct-committee',
        1,
        null,
        'caucus',
        true,
        `county_approx:${key ?? ''}`,
      ]);
      // The two precinct committeepersons (1-3-102(2)(a)) for two-year terms (1-3-103(1)(a)).
      expect(committeeperson, `${key ?? ''} committeeperson`).toEqual([
        `${name ?? ''} Precinct Committeeperson`,
        'party-precinct-committee',
        2,
        2,
        'caucus',
        false,
        `county_approx:${key ?? ''}`,
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:CO:08031:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
  });

  it('caucus party seats have no elections', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        for (const office of officesOf(run, `party:CO:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('caucus');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            'C.R.S. 1-3-102(1)(a)(I)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/co, expanded with the state's
// module over the family's saved Denver and Hinsdale counties. A committeeperson takes office
// immediately after the caucus (1-3-102(2)(d)), on a day each county central committee fixes
// (1-3-102(1)(a)(I)), so no entry has a term-start rule; who may be a county assembly delegate is
// 1-4-602(5)'s definition. The harness counts every quote as unchecked, so each row is low.
describe('Colorado statute pass, party', () => {
  const COMMITTEEPERSON_QUOTE =
    'Any person eighteen years of age or older, or a person sixteen years of age or older who is preregistered to vote, may be a candidate for the office of precinct committeeperson if he or she has been a resident of the precinct for twenty-two days and has been affiliated with the political party holding the precinct caucus for a period of at least twenty-two days preceding the date of the precinct caucus;';
  const DELEGATE_QUOTE =
    'As used in this section, "delegate" means a person who is a registered elector, has been a resident of the precinct for twenty-two days prior to the caucus, and has been affiliated with the political party holding the caucus for at least twenty-two days, as shown in the statewide voter registration system;';
  const COMMITTEEPERSON_ROWS = [
    ['min_age', '18, or 16 when preregistered to vote'],
    ['residency', 'resident of the precinct for twenty-two days'],
    [
      'party_member',
      'affiliated with the party holding the caucus for at least twenty-two days before the caucus',
    ],
  ].map(([kind, value]) => ({
    kind,
    value,
    source_url: STATUTES,
    quote: COMMITTEEPERSON_QUOTE,
    citation: 'C.R.S. 1-3-102(2)(a)',
  }));
  const DELEGATE_ROWS = [
    ['residency', 'resident of the precinct for twenty-two days before the caucus'],
    ['registered_voter', 'registered elector'],
    ['party_member', 'affiliated with the party holding the caucus for at least twenty-two days'],
  ].map(([kind, value]) => ({
    kind,
    value,
    source_url: STATUTES,
    quote: DELEGATE_QUOTE,
    citation: 'C.R.S. 1-4-602(5)',
  }));
  /** An entry's rows as the expansion writes them onto an office. */
  const onOffice = (rows: typeof DELEGATE_ROWS) =>
    rows.map((row) => ({
      kind: row.kind,
      value: row.value,
      quote: row.quote,
      source_url: row.source_url,
      confidence: 'low',
    }));
  let merged: PilotRun;
  let mergedScratch: string;

  beforeAll(async () => {
    mergedScratch = await mkdtemp(join(tmpdir(), 'co-party-statute-'));
    const templatePath = join(mergedScratch, 'co.yaml');
    await writeFile(
      templatePath,
      await readTemplateFile(join(repoRoot(), 'data', 'templates', 'co')),
    );
    merged = await runPilotExpansion({
      templatePath,
      rules: coRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  afterAll(async () => {
    await rm(mergedScratch, { recursive: true, force: true });
  });

  it('party offices carry their statute fields', () => {
    const offices = merged.template.template.party_committee.offices;
    expect(offices.map((o) => o.key)).toEqual([
      'precinct-committeeperson',
      'county-assembly-delegate',
    ]);
    const [committeeperson, delegate] = offices;
    expect(committeeperson?.eligibility).toEqual(COMMITTEEPERSON_ROWS);
    expect(delegate?.eligibility).toEqual(DELEGATE_ROWS);
    for (const office of offices) {
      expect(office.term_start, office.key).toBeNull();
      expect(office.job_restrictions, office.key).toEqual([]);
    }
    // The merged template carries the fragment's block unchanged.
    expect(asWritten(merged.template.template.party_committee)).toEqual(
      asWritten(fragment.template.party_committee),
    );

    let seen = 0;
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const key = `party:CO:${geoid}:${party}`;
        const partyOffices = [...officesOf(merged, key)].sort((a, b) =>
          a.title.localeCompare(b.title),
        );
        expect(
          partyOffices.map((o) => o.office_type_id),
          key,
        ).toEqual(['party-precinct-committee', 'party-precinct-committee']);
        const [delegateOffice, committeepersonOffice] = partyOffices;
        // Each entry's own rows reach its offices, in the entry's order (the expansion's kind order); the statewide fragment's
        // common rows (C.R.S. 1-4-501(1)) cite another URL and are not this family's.
        expect(
          (delegateOffice?.eligibility ?? []).filter((e) => e.source_url === STATUTES),
          `${key} delegate`,
        ).toEqual(onOffice(DELEGATE_ROWS));
        expect(
          (committeepersonOffice?.eligibility ?? []).filter((e) => e.source_url === STATUTES),
          `${key} committeeperson`,
        ).toEqual(onOffice(COMMITTEEPERSON_ROWS));
        expect(committeepersonOffice?.term_years, key).toBe(2);
        expect(delegateOffice?.term_years, key).toBeNull();
        seen += partyOffices.length;
      }
    }
    expect(seen).toBe(8);
  });
});
