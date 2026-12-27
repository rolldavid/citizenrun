// Florida's party family (each major party's executive committee members and the Republican state
// committeemen and committeewomen) checked as its own fragment, before the state's folder has
// state.yaml, and then on the merged folder. Every expected value below is written by hand from
// data/templates/fl/party.yaml, the Florida Election Code (ss. 99.012, 99.021, 100.031, 100.061,
// 103.091) and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flRules } from '@citizenrun/rules/states/fl';
import { flHolidays } from '@citizenrun/rules/states/fl/holidays';
import { flPartyPart } from '@citizenrun/rules/states/fl/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'party');

/** Liberty County and Miami-Dade County, the two counties of the capture, in key order. */
const COUNTIES = [
  ['12077', 'Liberty County'],
  ['12086', 'Miami-Dade County'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const PRECINCT = 'precinct-committee-member';
const STATE_COMMITTEE = 'state-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Florida
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('fl_party_');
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
    state: 'FL',
    holidays: flHolidays,
    parts: [flPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'fl-party-'));
  const templatePath = join(scratch, 'fl.yaml');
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

describe('Florida party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'FL' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...flPartyPart.schedules, ...flPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('fl_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // A major party may have its state and county executive committees elected for four-year
    // terms at the primary of each presidential election year (s. 103.091(4)); a county committee
    // holds at least a committeeman and a committeewoman per precinct (s. 103.091(1)).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('s. 103.091(4), F.S.');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.value.startsWith('one or more seats per precinct')).toBe(true);
    expect(committee.seats_rule.quote).toContain('at least two members, a man and a woman');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.seats.count,
        o.term_years?.value,
        o.term_start?.value,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        PRECINCT,
        'party-precinct-committee',
        null,
        null,
        4,
        { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
        'fl_party_executive_committee',
        'fl_party_executive_committee',
        true,
      ],
      [
        STATE_COMMITTEE,
        'party-committee',
        '^.* Republican Party$',
        null,
        4,
        { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
        'fl_party_executive_committee',
        'fl_party_executive_committee',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['residency', 's. 103.091(1), F.S.'],
        // Added by the statute pass (D-942): the candidate oath s. 99.021(2) applies.
        ['registered_voter', 's. 99.021(1)(a)1., (2), F.S.'],
        ['party_member', 's. 99.021(1)(b)2., (2), F.S.'],
        ['other', 's. 99.021(1)(b)4., (2), F.S.'],
        ['other', 's. 99.021(2), F.S.'],
      ],
      [
        ['party_member', 's. 103.091(1), F.S.'],
        // Added by the statute pass (D-942): the candidate oath s. 99.021(2) applies.
        ['registered_voter', 's. 99.021(1)(a)1., (2), F.S.'],
        ['party_member', 's. 99.021(1)(b)2., (2), F.S.'],
        ['other', 's. 99.021(1)(b)4., (2), F.S.'],
        ['other', 's. 99.021(2), F.S.'],
      ],
    ]);
  });

  it('resign-to-run is a cited restriction', () => {
    // The brief's case for this family: s. 99.012(7)(a) exempts "Political party offices", so no
    // party office carries a resign_to_run entry.
    for (const office of committee.offices) {
      expect(office.job_restrictions, office.key).toEqual([]);
    }
  });

  it('party committees per county and party', () => {
    // One party jurisdiction per county and party; every one has the executive committee office,
    // and only a Republican one has the state committee office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:FL:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:FL:${geoid}:${key}`;
        const name = `${county} ${label} Party`;
        const precinctOffice = [
          `${name} Precinct Committeeman and Committeewoman`,
          'party-precinct-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${jurisdiction}`,
          true,
        ];
        const stateOffice = [
          `${name} State Committeeman and Committeewoman`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${jurisdiction}`,
          true,
        ];
        expect(
          officesOf(run, jurisdiction).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.district_key,
            o.placeholder,
          ]),
          jurisdiction,
        ).toEqual(key === 'republican' ? [precinctOffice, stateOffice] : [precinctOffice]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:FL:12086:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.party, r.template_key]);
    expect(refs).toEqual([
      ['democratic', PRECINCT],
      ['republican', PRECINCT],
      ['republican', STATE_COMMITTEE],
      ['democratic', PRECINCT],
      ['republican', PRECINCT],
      ['republican', STATE_COMMITTEE],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-14 reaches back into 2025 and forward into 2029: the only presidential
    // year in it is 2028, whose primary is 22 August (s. 100.061: eleven weeks before the general
    // of 7 November 2028), each on the party's own ballot. 2026 elects no committee member.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:FL:${geoid}:${party}`)) {
          expect(
            electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
            office.slug,
          ).toEqual([['2028-08-22', 'primary', party]]);
        }
      }
    }
  });

  it('qualifying runs from noon of the 71st to noon of the 67th day before the primary', () => {
    // 2028 worked by hand: 71 days before 22 August is Monday 12 June and 67 days before is
    // Friday 16 June, at noon, with the officers s. 103.091(4) names; no fee or petition is stated
    // for a party office, so both are null ("not known yet").
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:FL:${geoid}:${party}`)) {
          expect(
            electionsOf(run, office.slug).flatMap((e) =>
              tracksOf(run, e.source_key).map((t) => [
                e.election_date,
                t.track,
                t.opens_on,
                t.closes_on,
                t.closes_time,
                t.fee_cents,
                t.signatures,
                t.where_to_file,
              ]),
            ),
            office.slug,
          ).toEqual([
            [
              '2028-08-22',
              'party_primary',
              '2028-06-12',
              '2028-06-16',
              '12:00',
              0,
              0,
              'the supervisor of elections or the Department of State',
            ],
          ]);
        }
      }
    }
  });
});

describe('Florida statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Liberty and Miami-Dade.
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'fl');
  const S_103_091 = 'https://www.flsenate.gov/Laws/Statutes/2025/103.091';
  const S_99_021 = 'https://www.flsenate.gov/Laws/Statutes/2026/99.021';
  const TERMS_COMMENCE =
    'The terms commence on the first day of the month following each presidential general election; but the names of candidates for political party offices may not be placed on the ballot at any other election.';
  const RESIDENT =
    'Each county committeeman or committeewoman shall be a resident of the precinct from which he or she is elected.';
  const GOOD_STANDING =
    'Each state committeeman or committeewoman must be a member in good standing of the county executive committee for the county in which the state committeeman or committeewoman is a registered voter.';
  const ELECTOR = 'that he or she is a qualified elector of County, Florida;';
  const MEMBER_365 =
    '2. That the person has been a registered member of the political party for which he or she is seeking nomination as a candidate for at least 365 consecutive days preceding the beginning of qualifying before the general election for which the person seeks to qualify.';
  const NAME_CHANGE_365 =
    '4. That the person has not legally changed his or her name through a petition pursuant to s. 68.07 during the 365-day period preceding the beginning of qualifying. This subparagraph does not apply to any change of name in proceedings for dissolution of marriage or adoption of children or based on a change of name conducted with a marriage certificate.';
  const OATH_APPLIES =
    'The provisions of subsection (1) relating to the oath required of candidates, and the form of oath prescribed, shall apply with equal force and effect to, and shall be the oath required of, a candidate for election to a political party executive committee office, as provided by law.';

  // The rows of s. 99.021 the pass wrote on both entries: s. 99.021(2) makes the candidate oath of
  // subsection (1) the oath of a party executive committee candidate.
  const OATH_ROWS = {
    elector: [
      'registered_voter',
      'a qualified elector of the county',
      S_99_021,
      ELECTOR,
      's. 99.021(1)(a)1., (2), F.S.',
    ],
    member: [
      'party_member',
      'a registered member of the party for at least the 365 consecutive days before qualifying begins',
      S_99_021,
      MEMBER_365,
      's. 99.021(1)(b)2., (2), F.S.',
    ],
    nameChange: [
      'other',
      'have not legally changed your name by court petition in the 365 days before qualifying begins (marriage, divorce, and adoption do not count)',
      S_99_021,
      NAME_CHANGE_365,
      's. 99.021(1)(b)4., (2), F.S.',
    ],
    oath: [
      'other',
      'takes the candidate oath of s. 99.021(1): qualified under the Constitution and laws of Florida to hold the office',
      S_99_021,
      OATH_APPLIES,
      's. 99.021(2), F.S.',
    ],
  } as const;
  const RESIDENCY_ROW = [
    'residency',
    'resident of the precinct from which elected',
    S_103_091,
    RESIDENT,
    's. 103.091(1), F.S.',
  ] as const;
  const GOOD_STANDING_ROW = [
    'party_member',
    'member in good standing of the county executive committee of the county where registered to vote',
    S_103_091,
    GOOD_STANDING,
    's. 103.091(1), F.S.',
  ] as const;

  /** An office's eligibility as the expansion writes it: kind order, entry rows, ungrounded (low). */
  function expanded(row: readonly [string, string, string, string, string]) {
    const [kind, value, sourceUrl, quote] = row;
    return { kind, value, quote, source_url: sourceUrl, confidence: 'low' };
  }

  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules: flRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: flRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(merged.party_committee).toEqual(fragment.template.party_committee);

    // Term start (s. 103.091(4)): the first day of the month after the presidential general, so
    // 1 December of the election year; the members elected at the 2028 primary take office on
    // 1 December 2028, the month after the general of 7 November 2028.
    const termStart = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    expect(
      merged.party_committee.offices.map((o) => [
        o.key,
        o.term_start?.value,
        o.term_start?.source_url,
        o.term_start?.quote,
        o.term_start?.citation,
      ]),
    ).toEqual(
      [PRECINCT, STATE_COMMITTEE].map((key) => [
        key,
        termStart,
        S_103_091,
        TERMS_COMMENCE,
        's. 103.091(4), F.S.',
      ]),
    );
    expect(
      mergedRun.template.template.party_committee.offices.map((o) => o.term_start?.value),
    ).toEqual([termStart, termStart]);
    expect(termStartDate(termStart, 2028)).toBe('2028-12-01');

    // Eligibility: the precinct member's residence (s. 103.091(1)) and the state member's standing
    // on the county committee (s. 103.091(1)), each with the three rows of the candidate oath.
    const precinctRows = [
      RESIDENCY_ROW,
      OATH_ROWS.elector,
      OATH_ROWS.member,
      OATH_ROWS.nameChange,
      OATH_ROWS.oath,
    ];
    const stateRows = [
      GOOD_STANDING_ROW,
      OATH_ROWS.elector,
      OATH_ROWS.member,
      OATH_ROWS.nameChange,
      OATH_ROWS.oath,
    ];
    expect(
      merged.party_committee.offices.map((o) =>
        o.eligibility.map((row) => [row.kind, row.value, row.source_url, row.quote, row.citation]),
      ),
    ).toEqual([precinctRows, stateRows]);
    // Political party offices are exempt from resign-to-run (s. 99.012(7)(a)).
    expect(merged.party_committee.offices.map((o) => o.job_restrictions)).toEqual([[], []]);

    // The partisan-only s. 99.021(1)(b)2. and (1)(c) rows live on partisan office entries rather
    // than eligibility_common, so neither is carried to a party office. Each saved county's party
    // offices carry the entry's rows, which replace every common row of their kinds. The harness
    // grounds nothing, so each row is low.
    expect(
      merged.eligibility_common.some((row) => row.citation.startsWith('s. 99.021(1)(c)')),
    ).toBe(false);
    const precinctExpected = [
      RESIDENCY_ROW,
      OATH_ROWS.elector,
      OATH_ROWS.member,
      OATH_ROWS.nameChange,
      OATH_ROWS.oath,
    ];
    const stateExpected = [
      OATH_ROWS.elector,
      GOOD_STANDING_ROW,
      OATH_ROWS.member,
      OATH_ROWS.nameChange,
      OATH_ROWS.oath,
    ];
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const jurisdiction = `party:FL:${geoid}:${party}`;
        const offices = officesOf(mergedRun, jurisdiction);
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years]),
          jurisdiction,
        ).toEqual(
          [
            [
              `${county} ${label} Party Precinct Committeeman and Committeewoman`,
              'party-precinct-committee',
              4,
            ],
            [
              `${county} ${label} Party State Committeeman and Committeewoman`,
              'party-committee',
              4,
            ],
          ].slice(0, party === 'republican' ? 2 : 1),
        );
        const [precinct, state] = offices;
        expect(precinct?.eligibility, jurisdiction).toEqual(precinctExpected.map(expanded));
        if (party === 'republican') {
          expect(state?.eligibility, jurisdiction).toEqual(stateExpected.map(expanded));
        }
        for (const office of offices) {
          expect(
            (office.eligibility ?? []).some((row) =>
              row.value.includes('with no party affiliation'),
            ),
            office.title,
          ).toBe(false);
        }
      }
    }
  });
});
