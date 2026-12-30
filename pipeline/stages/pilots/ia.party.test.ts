// Iowa's party family (the precinct caucus offices) checked as its own fragment, before the state's
// folder has state.yaml. Every expected value below is written by hand from
// data/templates/ia/party.yaml, Iowa Code §§ 43.4, 43.90, 43.94 and 43.99 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import { iaPartyPart } from '@citizenrun/rules/states/ia/party';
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

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'party');
const CODE = 'https://www.legis.iowa.gov/docs/code/';

/** The two political parties of 2026 (Iowa Code § 43.2(1)(b)), as Johnson County's 2026 primary page names them. */
const PARTIES = ['democratic', 'republican'] as const;
/** Adams and Polk counties, the two counties of the saved capture, in key order. */
const COUNTIES = [
  ['19003', 'Adams County'],
  ['19153', 'Polk County'],
] as const;
const PARTY_KEYS = ['county-chair', 'county-convention-delegate', 'precinct-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Iowa part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('ia_party_');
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
    state: 'IA',
    holidays: (year) => ({ state: 'IA', year, holidays: federalHolidays(year) }),
    parts: [iaPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ia-party-'));
  const templatePath = join(scratch, 'ia.yaml');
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

describe('Iowa party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'IA' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'IA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...iaPartyPart.schedules, ...iaPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ia_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // § 43.4(1): committee members and county convention delegates are elected at the precinct
    // caucuses; § 43.99: two committee members from each precinct, for two-year terms; § 43.90: the
    // delegates' number follows the county central committee's ratio; § 43.94: two-year terms.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('Iowa Code § 43.4(1)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('Iowa Code § 43.99');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.seats.count?.citation ?? null,
        o.term_years?.value ?? null,
        o.term_years?.citation ?? null,
        o.placeholder,
      ]),
    ).toEqual([
      [
        'precinct-committee-member',
        'party-precinct-committee',
        2,
        'Iowa Code § 43.99',
        2,
        'Iowa Code § 43.99',
        undefined,
      ],
      [
        'county-convention-delegate',
        'party-precinct-committee',
        null,
        null,
        2,
        'Iowa Code § 43.94',
        true,
      ],
      ['county-chair', 'party-committee', 1, 'Iowa Code § 43.100(1)', null, null, undefined],
    ]);
    for (const office of committee.offices) {
      expect(office.schedule).toBe(
        office.key === 'county-chair' ? 'ia_party_county_chair' : 'ia_party_precinct_caucus',
      );
      expect(office.track_set).toBe('ia_party_no_filing');
      expect(office.partisan?.value).toBe(true);
    }
    expect(committee.offices[0]?.eligibility).toEqual([]);
    expect(committee.offices[1]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', 'Iowa Code § 43.90'],
      ['residency', 'Iowa Code § 43.90'],
    ]);
    const cited = [
      committee.selection,
      committee.seats_rule,
      ...(committee.term_years === null ? [] : [committee.term_years]),
    ];
    expect(cited.map((value) => value.source_url)).toEqual([
      `${CODE}43.4.pdf`,
      `${CODE}43.99.pdf`,
      `${CODE}43.99.pdf`,
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key.
    expect(parties).toEqual([
      ['party:IA:19003:democratic', 'Adams County Democratic Party'],
      ['party:IA:19003:republican', 'Adams County Republican Party'],
      ['party:IA:19153:democratic', 'Polk County Democratic Party'],
      ['party:IA:19153:republican', 'Polk County Republican Party'],
      ['party:IA:state:democratic', 'Iowa Democratic Party'],
      ['party:IA:state:republican', 'Iowa Republican Party'],
    ]);
    for (const [key, name] of parties.filter(([k]) => !(k ?? '').includes(':state:'))) {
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
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Chair`,
          'party-committee',
          1,
          null,
          'party_meeting',
          false,
          `county_approx:${key ?? ''}`,
        ],
        // The county convention delegates, whose number the county central committee's ratio
        // sets (§ 43.90): the entry states no count, so its office is a placeholder of one seat
        // (PIPE-expand step 2), keeping the two-year term of § 43.94.
        [
          `${name ?? ''} Delegate to the County Convention`,
          'party-precinct-committee',
          1,
          2,
          'caucus',
          true,
          `county_approx:${key ?? ''}`,
        ],
        // The two committee members of § 43.99, for two-year terms.
        [
          `${name ?? ''} Precinct Committee Member`,
          'party-precinct-committee',
          2,
          2,
          'caucus',
          false,
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:IA:19153:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's county-party offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter(
      (r) => r.jurisdiction_kind === 'party' && !r.jurisdiction_key.includes(':state:'),
    );
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
  });

  it('caucus seats have offices and no elections', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(run, `party:IA:${geoid}:${party}`);
        expect(offices).toHaveLength(3);
        for (const office of offices) {
          // The caucuses elect the committee and the delegates; the committee elects its chair.
          const chair = office.office_type_id === 'party-committee';
          expect(office.party_selection).toBe(chair ? 'party_meeting' : 'caucus');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            chair ? 'Iowa Code § 43.100(1)' : 'Iowa Code § 43.4(1)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('Iowa statute pass, party', () => {
  const SECTION_43_90 = `${CODE}43.90.pdf`;
  const DELEGATE_QUOTE =
    'Delegates shall be persons who are or will by the date of the next general election become eligible electors and who are residents of the precinct.';
  /** The delegates' rows of § 43.90, as the fragment writes them. */
  const DELEGATE_ROWS = [
    {
      kind: 'registered_voter',
      value: 'an eligible elector, or one by the date of the next general election',
      source_url: SECTION_43_90,
      quote: DELEGATE_QUOTE,
      citation: 'Iowa Code § 43.90',
    },
    {
      kind: 'residency',
      value: 'resident of the precinct',
      source_url: SECTION_43_90,
      quote: DELEGATE_QUOTE,
      citation: 'Iowa Code § 43.90',
    },
  ];
  let merged: PilotRun;
  let mergedScratch: string;

  beforeAll(async () => {
    mergedScratch = await mkdtemp(join(tmpdir(), 'ia-party-statute-'));
    const templatePath = join(mergedScratch, 'ia.yaml');
    await writeFile(
      templatePath,
      await readTemplateFile(join(repoRoot(), 'data', 'templates', 'ia')),
    );
    merged = await runPilotExpansion({
      templatePath,
      rules: iaRules,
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
      'precinct-committee-member',
      'county-convention-delegate',
      'county-chair',
    ]);
    // § 43.99 leaves a member's term start to party rules and states no qualification; § 43.94's
    // start is the day after a caucus the parties date (§ 43.4(1)), so neither entry has a term
    // start, and only the delegates carry § 43.90's rows.
    expect(
      offices.map((o) => [o.key, o.term_start, o.term_years?.value ?? null, o.eligibility]),
    ).toEqual([
      ['precinct-committee-member', null, 2, []],
      ['county-convention-delegate', null, 2, DELEGATE_ROWS],
      ['county-chair', null, null, []],
    ]);
    for (const office of offices) {
      expect(office.job_restrictions, office.key).toEqual([]);
    }
    // The merged template carries the fragment's block unchanged.
    expect(asWritten(merged.template.template.party_committee)).toEqual(
      asWritten(fragment.template.party_committee),
    );

    let seen = 0;
    for (const [geoid, county] of COUNTIES) {
      for (const party of PARTIES) {
        const key = `party:IA:${geoid}:${party}`;
        const byTitle = new Map(officesOf(merged, key).map((o) => [o.title, o]));
        const name = `${county} ${party === 'democratic' ? 'Democratic' : 'Republican'} Party`;
        const member = byTitle.get(`${name} Precinct Committee Member`);
        const delegate = byTitle.get(`${name} Delegate to the County Convention`);
        expect([member?.term_years, delegate?.term_years], key).toEqual([2, 2]);
        // The entry's own rows reach each office, in the expansion's kind order (residency first);
        // no § 43.90 row reaches a committee member.
        const own = (office: typeof member) =>
          (office?.eligibility ?? [])
            .filter((e) => e.source_url === SECTION_43_90)
            .map((e) => [e.kind, e.value, e.quote]);
        expect(own(member), key).toEqual([]);
        expect(own(delegate), key).toEqual([
          ['residency', 'resident of the precinct', DELEGATE_QUOTE],
          [
            'registered_voter',
            'an eligible elector, or one by the date of the next general election',
            DELEGATE_QUOTE,
          ],
        ]);
        seen += 2;
      }
    }
    expect(seen).toBe(8);
  });
});
