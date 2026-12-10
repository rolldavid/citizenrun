// Montana's party family (the male and female precinct committee representatives) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/mt/party.yaml, MCA 13-1-107, 13-10-201, 13-38-201 and 13-38-202 and the
// family's part. The statute pass's block reads the merged folder with the registered module
// (D-942, D-950).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtRules } from '@citizenrun/rules/states/mt';
import { mtPartyPart } from '@citizenrun/rules/states/mt/party';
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

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt', 'party');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mt');
const SOURCE = 'https://mca.legmt.gov/bills/mca/title_0130/chapter_0380/part_0020/';
const MALE_KEY = 'precinct-committee-male';
const FEMALE_KEY = 'precinct-committee-female';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Montana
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
  const own = (id: string) => id.startsWith('mt_party_');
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
    state: 'MT',
    holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
    parts: [mtPartyPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'mt-party-'));
  const templatePath = join(tmp, 'mt.yaml');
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

describe('Montana party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MT' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...mtPartyPart.schedules, ...mtPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('mt_party_')).toBe(true);
    }
  });

  it('party committees follow the code, with the skip rule in seats_rule', () => {
    // 13-38-201(3)(b): a party that elects its representatives may elect them in the primary.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('MCA 13-38-201(3)(b)');
    // 13-38-201(4)(a): the seat's election may not be held where the candidates do not exceed the
    // positions; the contest still comes from the schedule (D-318).
    expect(committee.seats_rule.quote).toContain(
      'is less than or equal to the number of positions to be elected, the election administrator may give notice',
    );
    expect(committee.seats_rule.quote).toContain('may not be held in that precinct');
    expect(committee.seats_rule.source_url).toBe(`${SOURCE}section_0010/0130-0380-0020-0010.html`);
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('MCA 13-38-202(4)');
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.count?.value ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.citation ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        MALE_KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committee Representative (Male)',
        1,
        2,
        'mt_party_primary',
        'mt_party_precinct_committee',
        'MCA 13-38-201(4)(a)(i)',
        false,
      ],
      [
        FEMALE_KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committee Representative (Female)',
        1,
        2,
        'mt_party_primary',
        'mt_party_precinct_committee',
        'MCA 13-38-201(4)(a)(ii)',
        false,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['residency', 'MCA 13-38-201(1)'],
        ['registered_voter', 'MCA 13-38-201(1)'],
        ['other', 'MCA 13-38-201(1)'],
        ['other', 'MCA 13-38-201(1)'],
      ],
      [
        ['residency', 'MCA 13-38-201(1)'],
        ['registered_voter', 'MCA 13-38-201(1)'],
        ['other', 'MCA 13-38-201(1)'],
        ['other', 'MCA 13-38-201(1)'],
      ],
    ]);
  });
  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per county and listed party (PIPE-expand step 6), each with a male
    // and a female representative's office (13-38-201(1)), chosen on the primary ballot.
    for (const [geoid, county] of [
      ['30029', 'Flathead County'],
      ['30053', 'Lincoln County'],
    ] as const) {
      for (const [party, name] of [
        ['democratic', 'Democratic'],
        ['republican', 'Republican'],
      ] as const) {
        const key = `party:MT:${geoid}:${party}`;
        expect(
          officesOf(run, key).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.placeholder,
            o.party_selection,
            o.district_key,
          ]),
        ).toEqual(
          ['Female', 'Male'].map((sex) => [
            `${county} ${name} Party Precinct Committee Representative (${sex})`,
            'party-precinct-committee',
            1,
            false,
            'primary_ballot',
            `county_approx:${key}`,
          ]),
        );
      }
    }
    expect(
      run.expand.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(8);
  });

  it('the seats are elected at each primary in the window, with their filing tracks', () => {
    // The window runs from 2025-11-02 to 2029-12-06: the primaries of 2 June 2026 and 6 June 2028
    // (13-1-107(1)), each the office's own party's. From Ch. 643, L. 2025, the declaration 105 to
    // 90 days before the primary at 5 p.m. (13-10-201(7)) and the write-in by 5 p.m. on the 90th
    // day (13-10-211(1)); the skip rule cancels the ballot line, never the contest.
    const [office] = officesOf(run, 'party:MT:30053:republican');
    if (office === undefined) {
      throw new Error('no Lincoln County republican office');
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
        '2026-06-02',
        'primary',
        'republican',
        ['party_primary', '2026-02-17', '2026-03-04', '17:00'],
        ['write_in', null, '2026-03-04', '17:00'],
      ],
      [
        '2028-06-06',
        'primary',
        'republican',
        ['party_primary', '2028-02-22', '2028-03-08', '17:00'],
        ['write_in', null, '2028-03-08', '17:00'],
      ],
    ]);
  });
});

describe('Montana statute pass, party', () => {
  const URL_201 = `${SOURCE}section_0010/0130-0380-0020-0010.html`;
  const URL_ART_IV_4 =
    'https://mca.legmt.gov/bills/mca/title_0000/article_0040/part_0010/section_0040/0000-0040-0010-0040.html';
  const RESIDENTS =
    'The committee representatives must be residents and registered voters of the precinct.';
  const EACH_SEX =
    'Each political party shall appoint or elect at each primary election one person of each sex, as defined in 1-1-209, to serve as committee representatives for each election precinct.';
  const ONE_PARTY =
    'An individual may not be appointed or elected to serve as a committee representative for more than one political party during the same 2-year term.';
  /** Each entry's rows, by hand from 13-38-201(1), in the fragment's order. */
  const rowsOf = (sex: 'male' | 'female') => [
    ['residency', 'resident of the precinct', RESIDENTS],
    ['registered_voter', 'registered voter of the precinct', RESIDENTS],
    [
      'other',
      `${sex}, as defined in MCA 1-1-209: each party has one committee representative of each sex per precinct`,
      EACH_SEX,
    ],
    [
      'other',
      'not a committee representative of another political party in the same 2-year term',
      ONE_PARTY,
    ],
  ];

  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules: mtRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: mtRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    const offices = merged.party_committee.offices;
    expect(offices.map((o) => o.key)).toEqual([MALE_KEY, FEMALE_KEY]);
    for (const [index, sex] of [
      [0, 'male'],
      [1, 'female'],
    ] as const) {
      const entry = offices[index];
      // 13-38-202(4) runs the term from the date of election or appointment, which no term-start
      // rule (a month with a fixed day or an nth weekday) states: none is written.
      expect(entry?.term_start).toBeNull();
      expect(mergedRun.template.template.party_committee.offices[index]?.term_start).toBeNull();
      expect(entry?.term_years?.value).toBe(2);
      expect(entry?.eligibility.map((row) => [row.kind, row.value, row.quote])).toEqual(
        rowsOf(sex),
      );
      for (const row of entry?.eligibility ?? []) {
        expect([row.source_url, row.citation]).toEqual([URL_201, 'MCA 13-38-201(1)']);
      }
      expect(entry?.job_restrictions).toEqual([]);
    }

    // The state's common row (art. IV, section 4) is registered_voter; each entry's own row of
    // that kind takes its place.
    expect(merged.eligibility_common.map((row) => [row.kind, row.source_url])).toEqual([
      ['registered_voter', URL_ART_IV_4],
    ]);

    // Every county party of the saved counties carries the fragment's four rows, in kind order.
    for (const geoid of ['30029', '30053']) {
      for (const party of ['democratic', 'republican']) {
        const countyOffices = officesOf(mergedRun, `party:MT:${geoid}:${party}`);
        expect(
          countyOffices.map((o) => [o.office_type_id, o.party_selection, o.term_years]),
        ).toEqual([
          ['party-precinct-committee', 'primary_ballot', 2],
          ['party-precinct-committee', 'primary_ballot', 2],
        ]);
        for (const [sex, label] of [
          ['male', 'Male'],
          ['female', 'Female'],
        ] as const) {
          const office = countyOffices.find((o) => o.title.endsWith(`(${label})`));
          expect(office?.eligibility).toEqual(
            rowsOf(sex).map(([kind, value, quote]) => ({
              kind,
              value,
              quote,
              source_url: URL_201,
              // The harness grounds nothing, so one ungrounded source is low.
              confidence: 'low',
            })),
          );
          expect(office?.eligibility?.some((row) => row.source_url === URL_ART_IV_4)).toBe(false);
        }
      }
    }
  });
});
