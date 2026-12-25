// Oregon's party family (the precinct committeepersons of each party) checked as its own fragment,
// before the state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/or/party.yaml, ORS 248.015, 248.019, 249.037, 249.170 and 254.056 and the family's
// part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orRules } from '@citizenrun/rules/states/or';
import { orPartyPart } from '@citizenrun/rules/states/or/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'party');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'or');
const CHAPTER_248 = 'https://www.oregonlegislature.gov/bills_laws/ors/ors248.html';
const CHAPTER_249 = 'https://www.oregonlegislature.gov/bills_laws/ors/ors249.html';
const KEY = 'precinct-committeeperson';
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
// Malheur County (partly in the Mountain zone) and Multnomah County, the most populous.
const COUNTIES = [
  ['41045', 'Malheur County'],
  ['41051', 'Multnomah County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Oregon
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
  const own = (id: string) => id.startsWith('or_party_');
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
    state: 'OR',
    holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
    parts: [orPartyPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'or-party-'));
  const templatePath = join(tmp, 'or.yaml');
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

describe('Oregon party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'OR' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...orPartyPart.schedules, ...orPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('or_party_')).toBe(true);
    }
  });

  it('party committees follow the code: one or more seats per precinct', () => {
    // 248.015(1): a precinct committeeperson for every 250 electors registered in the precinct, and
    // not less than two, elected by each major party at the primary (D-318).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('ORS 248.015(1)');
    expect(committee.selection.source_url).toBe(CHAPTER_248);
    expect(committee.seats_rule.value).toMatch(/^one or more seats per precinct/);
    expect(committee.seats_rule.quote).toContain(
      'a precinct committeeperson for every 250 electors, or major fraction thereof',
    );
    expect(committee.seats_rule.quote).toContain('not less than two committeepersons');
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('ORS 248.015(6)');
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.arrangement,
        o.seats.count,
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
        '{jurisdiction} Precinct Committeeperson',
        'at_large',
        // The count needs each precinct's registration: never computed (D-318).
        null,
        2,
        'or_party_primary',
        'or_party_precinct_committee',
        true,
        null,
        true,
      ],
    ]);
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['party_member', 'ORS 248.015(2)'],
      ['registered_voter', 'ORS 248.015(2)'],
      // Added by the statute pass (D-942): the membership periods of 249.046(1) and 248.015(4).
      ['party_member', 'ORS 249.046(1)'],
      ['party_member', 'ORS 248.015(4)'],
      ['min_age', 'ORS 248.017(1)'],
      ['other', 'ORS 248.015(1)'],
      // Added by the statute pass (D-942): 248.017(2)'s new citizens.
      ['other', 'ORS 248.017(2)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per county and listed party (PIPE-expand step 6), each with one office
    // standing for the party's precinct committeepersons of the county, its seat count left to each
    // precinct's registration (the placeholder flag), chosen on the primary ballot.
    for (const [geoid, county] of COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:OR:${geoid}:${party}`;
        expect(
          officesOf(run, key).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.placeholder,
            o.term_years,
            o.party_selection,
            o.district_key,
          ]),
          key,
        ).toEqual([
          [
            `${county} ${name} Party Precinct Committeeperson`,
            'party-precinct-committee',
            1,
            true,
            2,
            'primary_ballot',
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    expect(
      run.expand.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(4);
  });

  it('precinct committee persons per county and party at the primary, with their filing tracks', () => {
    // The window runs from 2025-11-04 to 2029-12-08: the primaries of 19 May 2026 and 16 May 2028
    // (254.056(2)), each the office's own party's. The declaration from the 250th to 5 p.m. on the
    // 70th day before (249.037(3), 246.021(1)); the write-in declaration by 8 p.m. on election day
    // (248.019(1)).
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:OR:${geoid}:${party}`);
        if (office === undefined) {
          throw new Error(`no ${geoid} ${party} office`);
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
            party,
            ['party_primary', '2025-09-11', '2026-03-10', '17:00'],
            ['write_in', null, '2026-05-19', '20:00'],
          ],
          [
            '2028-05-16',
            'primary',
            party,
            ['party_primary', '2027-09-09', '2028-03-07', '17:00'],
            ['write_in', null, '2028-05-16', '20:00'],
          ],
        ]);
      }
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/or, expanded with the state's
// module over the family's saved Malheur and Multnomah counties. 248.015(6) starts a precinct
// committeeperson's term on the 35th day after the primary, which no term-start rule states, so no
// entry has one; the pass adds the membership periods of 249.046(1) and 248.015(4) and 248.017(2)'s
// rule for new citizens. The harness grounds nothing, so every template quote reaches an office as
// low (PIPE-templates step 5).
describe('Oregon statute pass, party', () => {
  const MEMBER = {
    kind: 'party_member',
    value:
      'a member of the major political party who meets the membership requirements of ORS 249.046',
    quote:
      'A member of a major political party who meets the party membership requirements set forth in ORS 249.046 may become a candidate for precinct committeeperson of the precinct in which the person is registered, of a precinct within the same county adjoining that precinct or of a precinct that is both in the same county and state Representative district as the precinct in which the person is registered, by filing a declaration of candidacy described in ORS 249.031, except as provided in subsection (3) of this section.',
    source_url: CHAPTER_248,
    confidence: 'low',
  };
  const MEMBER_180_DAYS = {
    kind: 'party_member',
    value:
      'a member of the major political party for at least 180 days before the deadline for filing the declaration of candidacy, except as ORS 249.046(2) provides',
    quote:
      'If a candidate has not been a member of the major political party for at least 180 days before the deadline for filing a nominating petition or declaration of candidacy, the candidate shall not be entitled to receive the nomination of that major political party.',
    source_url: CHAPTER_249,
    confidence: 'low',
  };
  const WRITE_IN_MEMBER = {
    kind: 'party_member',
    value:
      'elected by write-in votes: a member of the major political party for 180 days before the primary election',
    quote:
      'A member of the major political party who has been a member of that party for 180 days before the primary election may be elected by write-in votes as precinct committeeperson of the precinct in which the member is registered',
    source_url: CHAPTER_248,
    confidence: 'low',
  };
  const REGISTERED = {
    kind: 'registered_voter',
    value:
      'registered in the precinct, in an adjoining precinct of the same county, or in a precinct of the same county and state Representative district',
    quote: MEMBER.quote,
    source_url: CHAPTER_248,
    confidence: 'low',
  };
  const AGE = {
    kind: 'min_age',
    value: '18 on or before the date of the primary election',
    quote:
      'An otherwise qualified person who will attain the age of 18 years after the deadline for filing a declaration of candidacy for the office of precinct committeeperson and on or before the date of the primary election, and who is registered as a member of the major political party not later than 180 days before the date of the primary election, is eligible to file a declaration of candidacy for the office of precinct committeeperson, to be listed on the ballot and to be elected to the office, including by write-in votes',
    source_url: CHAPTER_248,
    confidence: 'low',
  };
  const ONE_PRECINCT = {
    kind: 'other',
    value: 'holds office as precinct committeeperson in no more than one precinct',
    quote: 'A person may not hold office as precinct committeeperson in more than one precinct.',
    source_url: CHAPTER_248,
    confidence: 'low',
  };
  const NEW_CITIZEN = {
    kind: 'other',
    value:
      'a person who becomes a United States citizen from 251 days before the primary to the filing deadline, and is registered as a member of the party by that deadline, may file and be elected',
    quote:
      'An otherwise qualified person who becomes a United States citizen during the period beginning 251 days before the date of the primary election and ending on the deadline for filing a declaration of candidacy for the office of precinct committeeperson, and who is registered as a member of the major political party on or before the deadline for filing a declaration of candidacy for the office of precinct committeeperson, is eligible to file a declaration of candidacy for the office of precinct committeeperson, to be listed on the ballot and to be elected to the office, including by write-in votes.',
    source_url: CHAPTER_248,
    confidence: 'low',
  };
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'or') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: orRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder holds the fragment's block unchanged.
    expect(asWritten(mergedCommittee)).toEqual(asWritten(committee));
    // ORS 248.015(6) starts the two-year term on the 35th day after the primary.
    const normalised = merged.template.template.party_committee;
    expect(
      normalised.offices.map((o) => [o.key, o.term_start, o.term_years?.value ?? null]),
    ).toEqual([
      [
        KEY,
        {
          value: { kind: 'days_after_election', days: 35, nth_weekday: null },
          source_url: CHAPTER_248,
          quote:
            'The term of office of a precinct committeeperson is from the 35th day after the date of the primary election until the 35th day after the date of the next following primary election.',
          citation: 'ORS 248.015(6)',
        },
        2,
      ],
    ]);
    expect(normalised.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['party_member', 'ORS 248.015(2)'],
      ['registered_voter', 'ORS 248.015(2)'],
      ['party_member', 'ORS 249.046(1)'],
      ['party_member', 'ORS 248.015(4)'],
      ['min_age', 'ORS 248.017(1)'],
      ['other', 'ORS 248.015(1)'],
      ['other', 'ORS 248.017(2)'],
    ]);

    // Each saved county's party offices carry the entry's rows in kind order; the entry sets an
    // `other` row, so the state's common one (Or. Const. art. II, section 10) is not added.
    let seen = 0;
    for (const [geoid, county] of COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:OR:${geoid}:${party}`;
        const offices = officesOf(merged, key);
        expect(
          offices.map((o) => o.title),
          key,
        ).toEqual([`${county} ${name} Party Precinct Committeeperson`]);
        for (const office of offices) {
          expect(office.eligibility, key).toEqual([
            AGE,
            REGISTERED,
            MEMBER,
            MEMBER_180_DAYS,
            WRITE_IN_MEMBER,
            ONE_PRECINCT,
            NEW_CITIZEN,
          ]);
          expect(office.term_years, key).toBe(2);
          expect(office.party_selection, key).toBe('primary_ballot');
          seen += 1;
        }
      }
    }
    expect(seen).toBe(4);
  });
});
