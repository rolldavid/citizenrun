// Idaho's party family (the precinct committeeman of each party) checked as its own fragment, and
// its statute fields on the merged state template. Every expected value below is written by hand
// from data/templates/id/party.yaml, Idaho Code 34-601, 34-624, 34-702A, 34-704 and 34-717,
// Idaho Const. art. VI, section 3 and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { idRules } from '@citizenrun/rules/states/id';
import { idPartyPart } from '@citizenrun/rules/states/id/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'party');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'id');
const SECTION_624 = 'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH6/SECT34-624/';
const KEY = 'precinct-committeeman';
const PARTIES = [
  ['constitution', 'Constitution'],
  ['democratic', 'Democratic'],
  ['libertarian', 'Libertarian'],
  ['republican', 'Republican'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Idaho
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
  const own = (id: string) => id.startsWith('id_party_');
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
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'ID',
    holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
    parts: [idPartyPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'id-party-'));
  const templatePath = join(tmp, 'id.yaml');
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
  await rm(tmp, { recursive: true, force: true });
});

describe('Idaho party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'ID' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'ID',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...idPartyPart.schedules, ...idPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('id_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 34-624(1): a precinct committeeman for each party in every voting precinct, at each primary.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Idaho Code § 34-624(1)');
    expect(committee.selection.source_url).toBe(SECTION_624);
    expect(committee.seats_rule.quote).toContain(
      'a precinct committeeman for each political party shall be elected in every voting precinct',
    );
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.quote).toContain(
      'until the eighth day following the next succeeding primary election',
    );
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.arrangement,
        o.seats.count?.value ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.value ?? null,
        o.pay,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committeeman',
        'at_large',
        1,
        2,
        'id_party_primary',
        'id_party_precinct_committee',
        true,
        { local: true },
        false,
      ],
      [
        'county-chair',
        'party-committee',
        '{jurisdiction} County Chair',
        'at_large',
        1,
        null,
        'id_party_county_chair',
        'id_party_no_filing',
        true,
        { local: true },
        false,
      ],
    ]);
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['min_age', '18', 'Idaho Code § 34-624(2)'],
      [
        'registered_voter',
        'registered elector of the voting precinct for the six months before the election',
        'Idaho Code § 34-624(2)',
      ],
      ['other', 'citizen of the United States', 'Idaho Code § 34-624(2)'],
      ['party_member', 'affiliated with the party at the time of filing', 'Idaho Code § 34-704(1)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per county and listed party (PIPE-expand step 6), each with one
    // precinct committeeman's office (34-624(1)), chosen on the primary ballot. Ada County is in
    // the Mountain zone and Lewis County in the Pacific zone; both have county governments.
    for (const [geoid, county] of [
      ['16001', 'Ada County'],
      ['16061', 'Lewis County'],
    ] as const) {
      for (const [party, name] of PARTIES) {
        const key = `party:ID:${geoid}:${party}`;
        expect(
          officesOf(run, key).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.placeholder,
            o.party_selection,
            o.district_key,
          ]),
        ).toEqual([
          [
            `${county} ${name} Party County Chair`,
            'party-committee',
            1,
            false,
            'primary_ballot',
            `county_approx:${key}`,
          ],
          [
            `${county} ${name} Party Precinct Committeeman`,
            'party-precinct-committee',
            1,
            false,
            'primary_ballot',
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    expect(
      run.expand.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(8);
  });

  it('precinct committees per county and party at the primary, with their filing tracks', () => {
    // The window runs from 2025-11-02 to 2029-12-06: the primaries of 19 May 2026 and 16 May 2028
    // (34-601(1)), each the office's own party's. The declaration from the twelfth Monday to 5 p.m.
    // on the tenth Friday before (34-704(3)); the write-in declaration of intent by 5 p.m. on the
    // ninth Friday before (34-702A(3)).
    const office = officesOf(run, 'party:ID:16061:constitution').find(
      (o) => o.office_type_id === 'party-precinct-committee',
    );
    const chair = officesOf(run, 'party:ID:16061:constitution').find(
      (o) => o.office_type_id === 'party-committee',
    );
    expect(electionsOf(run, chair?.slug ?? '')).toEqual([]);
    if (office === undefined) {
      throw new Error('no Lewis County constitution office');
    }
    expect(
      electionsOf(run, office.slug).map((e) => [
        e.election_date,
        e.kind,
        e.party,
        ...tracksOf(run, e.source_key).map((t) => [
          t.track,
          t.opens_on,
          t.closes_on,
          t.closes_time,
        ]),
      ]),
    ).toEqual([
      [
        '2026-05-19',
        'primary',
        'constitution',
        ['party_primary', '2026-03-02', '2026-03-13', '17:00'],
        ['write_in', null, '2026-03-20', '17:00'],
      ],
      [
        '2028-05-16',
        'primary',
        'constitution',
        ['party_primary', '2028-02-28', '2028-03-10', '17:00'],
        ['write_in', null, '2028-03-17', '17:00'],
      ],
    ]);
  });
});

describe('Idaho statute pass, party', () => {
  const SECTION_704 =
    'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH7/SECT34-704/';
  const ART_VI_3 = 'https://legislature.idaho.gov/statutesrules/idconst/ArtVI/Sect3/';
  const QUALIFICATIONS =
    'No person shall be elected to the office of precinct committeeman unless he has attained the age of eighteen (18) years at the time of his election, is a citizen of the United States, and is a registered elector of the voting precinct for a period of six (6) months next preceding his election.';
  const AFFILIATED =
    'All political party candidates shall declare their party affiliation in their declaration of candidacy and shall be affiliated with a party at the time of filing.';
  /** The entry's rows, by hand from 34-624(2) and 34-704(1), in the fragment's order. */
  const ROWS = [
    ['min_age', '18', QUALIFICATIONS, SECTION_624, 'Idaho Code § 34-624(2)'],
    [
      'registered_voter',
      'registered elector of the voting precinct for the six months before the election',
      QUALIFICATIONS,
      SECTION_624,
      'Idaho Code § 34-624(2)',
    ],
    [
      'other',
      'citizen of the United States',
      QUALIFICATIONS,
      SECTION_624,
      'Idaho Code § 34-624(2)',
    ],
    [
      'party_member',
      'affiliated with the party at the time of filing',
      AFFILIATED,
      SECTION_704,
      'Idaho Code § 34-704(1)',
    ],
  ] as const;

  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'ID',
      officeTypeIds,
      powerIds,
      rules: idRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: idRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    const offices = merged.party_committee.offices;
    expect(offices.map((o) => o.key)).toEqual([KEY, 'county-chair']);
    const entry = offices[0];
    // 34-624(1) starts the term on the eighth day after the primary, which no term-start rule (a
    // month with a fixed day or an nth weekday) states in every year: none is written.
    expect(entry?.term_start).toBeNull();
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();
    expect(entry?.term_years?.value).toBe(2);
    expect(
      entry?.eligibility.map((row) => [
        row.kind,
        row.value,
        row.quote,
        row.source_url,
        row.citation,
      ]),
    ).toEqual(ROWS.map((row) => [...row]));
    expect(entry?.job_restrictions).toEqual([]);

    // The state's common rows include art. VI, section 3, of kind other; the entry's own row of
    // that kind takes its place on the precinct committeeman's office. A common row of a kind the
    // entry does not set would stay.
    expect(merged.eligibility_common.map((row) => [row.kind, row.source_url])).toContainEqual([
      'other',
      ART_VI_3,
    ]);
    const entryKinds = new Set<string>(ROWS.map(([kind]) => kind));
    const carriedCommon = merged.eligibility_common
      .filter((row) => !entryKinds.has(row.kind))
      .map((row) => [row.kind, row.value, row.source_url]);

    // Every county party of the saved counties carries the fragment's four rows, in kind order.
    const byKind = [ROWS[0], ROWS[1], ROWS[3], ROWS[2]];
    for (const geoid of ['16001', '16061']) {
      for (const [party] of PARTIES) {
        const countyOffices = officesOf(mergedRun, `party:ID:${geoid}:${party}`);
        expect(
          countyOffices.map((o) => [o.office_type_id, o.party_selection, o.term_years]),
        ).toEqual([
          ['party-committee', 'primary_ballot', null],
          ['party-precinct-committee', 'primary_ballot', 2],
        ]);
        const precinctOffice = countyOffices.find(
          (o) => o.office_type_id === 'party-precinct-committee',
        );
        const rows = precinctOffice?.eligibility ?? [];
        const own = rows.filter(
          (row) => row.source_url === SECTION_624 || row.source_url === SECTION_704,
        );
        expect(own).toEqual(
          byKind.map(([kind, value, quote, sourceUrl]) => ({
            kind,
            value,
            quote,
            source_url: sourceUrl,
            // The harness grounds nothing, so one ungrounded source is low.
            confidence: 'low',
          })),
        );
        expect(
          rows
            .filter((row) => !own.includes(row))
            .map((row) => [row.kind, row.value, row.source_url]),
        ).toEqual(carriedCommon);
        expect(precinctOffice?.eligibility?.some((row) => row.source_url === ART_VI_3)).toBe(false);
      }
    }
  });
});
