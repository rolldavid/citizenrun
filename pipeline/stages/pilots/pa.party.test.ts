// Pennsylvania's party family (D-950, D-951) checked as its own fragment, before the state's folder
// has state.yaml: the fragment checked alone, validated with the family's rules part and expanded
// over two saved counties (Beaver and Philadelphia). Every expected value is written by hand from
// data/templates/pa/party.yaml, the Election Code sections it cites, the saved units and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paRules } from '@citizenrun/rules/states/pa';
import { paPartyPart } from '@citizenrun/rules/states/pa/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'party');
const PARTY_JURISDICTIONS = [
  ['party:PA:42007:democratic', 'Beaver County Democratic Party'],
  ['party:PA:42007:republican', 'Beaver County Republican Party'],
  ['party:PA:42101:democratic', 'Philadelphia County Democratic Party'],
  ['party:PA:42101:republican', 'Philadelphia County Republican Party'],
] as const;
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'party.yaml');
const COUNTY_KEY = 'county-committee-member';
const STATE_KEY = 'state-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Pennsylvania part of this family exports: a stand-in part gives them no contest and no track, so
 * the merged fragment validates with the family's part.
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
  const own = (id: string) => id.startsWith('pa_party_');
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
    state: 'PA',
    holidays: (year) => ({ state: 'PA', year, holidays: federalHolidays(year) }),
    parts: [paPartyPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'pa-party-'));
  const templatePath = join(dir, 'pa.yaml');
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

describe('Pennsylvania party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'PA' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'PA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...paPartyPart.schedules, ...paPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('pa_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // Election Code § 807: county committee members elected at the spring primary, or appointed,
    // as the party's rules in the county provide; § 812: the members of each election district.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Election Code § 807, 25 P.S. § 2837');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('Election Code § 812, 25 P.S. § 2842');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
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
        null,
        'pa_party_county_committee',
        'pa_party_county_committee',
        true,
      ],
      [
        STATE_KEY,
        'party-committee',
        null,
        4,
        'pa_party_state_committee',
        'pa_party_state_committee',
        true,
      ],
    ]);
    // The family's § 802 row leads; the statute pass appends § 910's after it (D-942).
    expect(
      committee.offices.map((o) => o.eligibility.slice(0, 1).map((e) => [e.kind, e.citation])),
    ).toEqual([
      [['party_member', 'Election Code § 802, 25 P.S. § 2832']],
      [['party_member', 'Election Code § 802, 25 P.S. § 2832']],
    ]);
  });

  it('committee members per county and party', () => {
    // PIPE-expand step 6: one party jurisdiction per county and party of the block, named for the
    // county's TIGER district, each with the block's two offices on its county_approx district.
    expect(
      run.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j): [string, string] => [j.source_key, j.name])
        .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    ).toEqual(PARTY_JURISDICTIONS.map(([key, name]) => [key, name]));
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
          null,
          'primary_ballot',
          `county_approx:${key}`,
          true,
        ],
        [
          `${name} Member of State Committee`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${key}`,
          true,
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The State committee is elected at the general primary of the Governor's years (§ 810): in the
    // window from 2 November 2025 to 6 December 2029, on 19 May 2026 (the third Tuesday of May), in
    // the primary of the office's own party; 2030 is outside. The county committee's year is left
    // to each county party's rules (§ 807): no election.
    for (const [key] of PARTY_JURISDICTIONS) {
      const party = key.split(':')[3] ?? '';
      const [county, state] = officesOf(run, key);
      expect(electionsOf(run, county?.slug ?? ''), key).toEqual([]);
      const elections = electionsOf(run, state?.slug ?? '');
      expect(
        elections.map((e) => [e.election_date, e.kind, e.party]),
        key,
      ).toEqual([
        ['2026-05-19', 'primary', party],
        ['2030-05-21', 'primary', party],
      ]);
      // The 2026 track: petitions from the 13th to the 10th Tuesday before 19 May (17 February to
      // 10 March), 5 p.m., with the Secretary of the Commonwealth (§§ 908, 913).
      expect(
        tracksOf(run, elections[0]?.source_key ?? '').map((t) => [
          t.track,
          t.opens_on,
          t.closes_on,
          t.closes_time,
          t.where_to_file,
        ]),
        key,
      ).toEqual([
        ['party_primary', '2026-02-17', '2026-03-10', '17:00', 'the Secretary of the Commonwealth'],
      ]);
    }
  });
});

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'pa');
const ELECTION_CODE = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';

/** Each entry's eligibility after the pass, written by hand from the fragment: kind, value, citation. */
const PASS_ROWS = [
  [
    'party_member',
    'registered and enrolled as a member of the party',
    'Election Code § 802, 25 P.S. § 2832',
  ],
  [
    'other',
    'not a candidate for nomination for the same office of any other party',
    'Election Code § 910(f), 25 P.S. § 2870(f)',
  ],
  [
    'other',
    'not a candidate for an office already held whose term does not expire in the same year',
    'Election Code § 910(j), 25 P.S. § 2870(j)',
  ],
] as const;

describe('Pennsylvania statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Beaver and Philadelphia.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'pa') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: paRules,
      units: await loadPilotUnits(UNITS),
      today: '2026-12-07',
      now: new Date('2026-12-07T12:00:00.000Z'),
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    // Each entry: the § 802 row, then the two statements of the candidate's affidavit (§ 910(f),
    // (j)), each quoted from the Election Code's page.
    for (const office of mergedCommittee.offices) {
      expect(
        office.eligibility.map((e) => [e.kind, e.value, e.citation]),
        office.key,
      ).toEqual(PASS_ROWS);
      for (const row of office.eligibility) {
        expect(row.source_url).toBe(ELECTION_CODE);
      }
    }
    // O-D: the term, and so when it begins, is each party's rules (§§ 804, 807): no term start.
    expect(
      merged.template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual([
      [COUNTY_KEY, null],
      [STATE_KEY, null],
    ]);
    // Every party office of the saved counties carries the three rows in the expansion's kind order,
    // each with the fragment's quote and page; the harness grounds nothing, so each is low.
    const quotes = mergedCommittee.offices[0]?.eligibility.map((e) => e.quote) ?? [];
    expect(quotes).toHaveLength(3);
    const rows = PASS_ROWS.map(([kind, value], i) => ({
      kind,
      value,
      quote: quotes[i],
      source_url: ELECTION_CODE,
      confidence: 'low',
    }));
    for (const [key] of PARTY_JURISDICTIONS) {
      const offices = officesOf(merged, key);
      expect(
        offices.map((o) => o.office_type_id),
        key,
      ).toEqual(['party-precinct-committee', 'party-committee']);
      for (const office of offices) {
        expect(office.eligibility, `${key} ${office.title}`).toEqual(rows);
      }
    }
  });
});
