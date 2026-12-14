// New York's party family (D-950, D-951) checked as its own fragment, before the state's folder has
// state.yaml: the fragment checked alone, validated with the family's rules part and expanded over
// two saved counties, Erie (a county government in the listing) and New York County (one of the
// city's counties, which have none). Every expected value is written by hand from
// data/templates/ny/party.yaml, the Election Law sections it cites, the saved units and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nyRules } from '@citizenrun/rules/states/ny';
import { nyPartyPart } from '@citizenrun/rules/states/ny/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny', 'party');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'party.yaml');
const PARTIES = ['conservative', 'democratic', 'republican', 'working_families'] as const;
const PARTY_NAMES: Readonly<Record<(typeof PARTIES)[number], string>> = {
  conservative: 'Conservative',
  democratic: 'Democratic',
  republican: 'Republican',
  working_families: 'Working Families',
};
const COUNTIES = [
  ['36029', 'Erie County'],
  ['36061', 'New York County'],
] as const;
const PARTY_JURISDICTIONS = COUNTIES.flatMap(([geoid, county]) =>
  PARTIES.map((party): [string, string] => [
    `party:NY:${geoid}:${party}`,
    `${county} ${PARTY_NAMES[party]} Party`,
  ]),
);
const COUNTY_KEY = 'county-committee-member';
/** The state committee member, elected by assembly district (§ 2-102(1)): held, never written. */
const HELD_KEYS = ['state-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no New York
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates with the family's part.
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
  const own = (id: string) => id.startsWith('ny_party_');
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
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NY',
    holidays: (year) => ({ state: 'NY', year, holidays: federalHolidays(year) }),
    parts: [nyPartyPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'ny-party-'));
  const templatePath = join(dir, 'ny.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: '2026-12-07',
    now: new Date('2026-12-07T12:00:00.000Z'),
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('New York party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'NY' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'NY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...nyPartyPart.schedules, ...nyPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ny_party_')).toBe(true);
    }
  });

  it('party committees follow the Election Law', () => {
    // § 2-106(1): elected at the primary; § 2-104(1): at least two members in each election
    // district; § 2-106(3): biennially.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('N.Y. Election Law § 2-106(1)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('N.Y. Election Law § 2-104(1)');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('N.Y. Election Law § 2-106(3)');
    expect(committee.parties).toEqual([
      'democratic',
      'republican',
      'conservative',
      'working_families',
    ]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        COUNTY_KEY,
        'party-precinct-committee',
        null,
        2,
        'ny_party_county_committee',
        'ny_party_county_committee',
        true,
      ],
    ]);
    // The family's two § 2-104(1) rows lead; the statute pass appends § 6-122's after them (D-942).
    expect(
      committee.offices.map((o) => o.eligibility.slice(0, 2).map((e) => [e.kind, e.citation])),
    ).toEqual([
      [
        ['party_member', 'N.Y. Election Law § 2-104(1)'],
        ['residency', 'N.Y. Election Law § 2-104(1)'],
      ],
    ]);
  });

  it('committee members per county and party', () => {
    // PIPE-expand step 6: one party jurisdiction per county and party of the block, named for the
    // county's TIGER district, whether or not the county has a county government in the listing
    // (New York County has none), each with the block's one office on its county_approx district.
    expect(
      run.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j): [string, string] => [j.source_key, j.name])
        .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    ).toEqual(PARTY_JURISDICTIONS);
    for (const [key, name] of PARTY_JURISDICTIONS) {
      expect(
        officesOf(run, key).map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
          o.placeholder,
        ]),
        key,
      ).toEqual([
        [
          `${name} County Committee Member`,
          'party-precinct-committee',
          1,
          2,
          'primary_ballot',
          `county_approx:${key}`,
          true,
        ],
      ]);
    }
  });

  it('the state committee member is held and never written', () => {
    const keys = committee.offices.map((o) => o.key);
    for (const held of HELD_KEYS) {
      expect(keys).not.toContain(held);
      expect(fragmentText).not.toMatch(new RegExp(`key: '${held}'`));
    }
  });

  it('elections follow the schedules', () => {
    // § 2-106(3) leaves each committee's year to its rules: the saved units carry no result, so no
    // office has a derived cycle and none gets an election (D-330, D-923).
    for (const [key] of PARTY_JURISDICTIONS) {
      const offices = officesOf(run, key);
      expect(offices).toHaveLength(1);
      expect(electionsOf(run, offices[0]?.slug ?? ''), key).toEqual([]);
    }
  });
});

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ny');
const SECTION_2_104 = 'https://legislation.nysenate.gov/pdf/laws/ELN2-104/';
const SECTION_6_122 = 'https://legislation.nysenate.gov/pdf/laws/ELN6-122/';
const QUOTE_2_104 =
  'Each member of a county committee shall be an enrolled voter of the party residing in the county and the assembly district from which or in the assembly district containing the election district in which such member is elected';
const QUOTE_6_122 =
  'A person shall not be designated or nominated for a public office or party position who (1) is not a citizen of the state of New York';

/** The county committee member's rows after the pass, written by hand from the fragment. */
const PASS_ROWS = [
  {
    kind: 'party_member',
    value: 'an enrolled voter of the party',
    source_url: SECTION_2_104,
    quote: QUOTE_2_104,
    citation: 'N.Y. Election Law § 2-104(1)',
  },
  {
    kind: 'residency',
    value: 'resident of the county and of the assembly district containing the election district',
    source_url: SECTION_2_104,
    quote: QUOTE_2_104,
    citation: 'N.Y. Election Law § 2-104(1)',
  },
  {
    kind: 'other',
    value: 'a citizen of the state of New York',
    source_url: SECTION_6_122,
    quote: QUOTE_6_122,
    citation: 'N.Y. Election Law § 6-122(1)',
  },
] as const;

/** An expanded office's row of a template row; the harness grounds nothing, so each is low. */
function asExpanded(row: (typeof PASS_ROWS)[number]) {
  return {
    kind: row.kind,
    value: row.value,
    quote: row.quote,
    source_url: row.source_url,
    confidence: 'low',
  };
}

// The statute pass (D-941, D-942) on the merged folder data/templates/ny, expanded with the state's
// registered module over the family's saved Erie and New York counties. The Election Law fixes no
// day on which a county committee member's term begins: members hold office until the next
// election of the committee (§ 2-106(4)), and the new committee assumes its authority at the end of
// an organization meeting held from 17 September to 6 October (§ 2-112(1)(b)).
describe('New York statute pass, party', () => {
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'ny') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: nyRules,
      units: await loadPilotUnits(UNITS),
      today: '2026-12-07',
      now: new Date('2026-12-07T12:00:00.000Z'),
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    // The entry: the two § 2-104(1) rows, then § 6-122(1)'s citizenship, each quoted from the
    // Legislature's page of its section.
    expect(
      mergedCommittee.offices.map((o) =>
        o.eligibility.map((e) => ({
          kind: e.kind,
          value: e.value,
          source_url: e.source_url,
          quote: e.quote,
          citation: e.citation,
        })),
      ),
    ).toEqual([PASS_ROWS]);
    expect(mergedCommittee.offices.map((o) => o.job_restrictions)).toEqual([[]]);
    // O-D: no term start, and the block's two-year term (§ 2-106(3)) unchanged.
    expect(
      merged.template.template.party_committee.offices.map((o) => [
        o.key,
        o.term_start,
        o.term_years?.value ?? null,
      ]),
    ).toEqual([[COUNTY_KEY, null, 2]]);

    // Every party office of the saved counties carries the three Election Law rows (the pages
    // under ELN; the Public Officers Law common rows share the host) in the
    // expansion's kind order (residency, party_member, other), and the entry's own 'other' row
    // replaces any common row of that kind.
    const expected = [PASS_ROWS[1], PASS_ROWS[0], PASS_ROWS[2]].map(asExpanded);
    let seen = 0;
    for (const [key] of PARTY_JURISDICTIONS) {
      const offices = officesOf(merged, key);
      expect(
        offices.map((o) => [o.office_type_id, o.term_years]),
        key,
      ).toEqual([['party-precinct-committee', 2]]);
      for (const office of offices) {
        const rows = office.eligibility ?? [];
        expect(
          rows.filter((e) =>
            (e.source_url ?? '').startsWith('https://legislation.nysenate.gov/pdf/laws/ELN'),
          ),
          key,
        ).toEqual(expected);
        expect(
          rows.filter((e) => e.kind === 'other'),
          key,
        ).toEqual([asExpanded(PASS_ROWS[2])]);
        seen += 1;
      }
    }
    expect(seen).toBe(8);
  });
});
