// Connecticut's party family (each party's town committee members) checked as its own fragment,
// before the state's folder has state.yaml, over the captured tiger:county districts of the Capitol
// Planning Region (09110) and the South Central Connecticut Planning Region (09170): Connecticut has
// no county government, and its planning regions are the county-equivalents the party jurisdictions
// stand on (PIPE-expand step 6). The party part is composed alone on Connecticut's legal holidays.
// Every expected value is written by hand from data/templates/ct/party.yaml, Conn. Gen. Stat.
// §§ 9-390, 9-392, 9-405, 9-406, 9-417 and 9-425 and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { ctPartyPart } from '@citizenrun/rules/states/ct/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ct');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'party');
const CHAPTER_153 = 'https://www.cga.ct.gov/current/pub/chap_153.htm';
const CHAPTER_143 = 'https://www.cga.ct.gov/current/pub/chap_143.htm';

/** The two planning regions of the capture, with stage 1's names. */
const REGIONS = [
  ['09110', 'Capitol Planning Region'],
  ['09170', 'South Central Connecticut Planning Region'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const KEY = 'town-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Connecticut part of this family exports: a stand-in part gives them no contest and no track, so
 * the merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('ct_party_');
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
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ct-party-'));
  const templatePath = join(scratch, 'ct.yaml');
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

describe('Connecticut party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'CT' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'CT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...ctPartyPart.schedules, ...ctPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ct_party_')).toBe(true);
    }
  });

  it('town committees follow chapter 153', () => {
    // A primary on the first Tuesday in March of the even years (§ 9-425), held only on a challenge
    // by a quarter of the seats (§ 9-417(a)); each town's number of members is the party's own, so
    // the entry carries no count; no section states a term in years (§ 9-392).
    expect(committee.selection).toMatchObject({
      value: 'primary_ballot',
      source_url: CHAPTER_153,
      citation: 'Conn. Gen. Stat. § 9-425',
    });
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('Conn. Gen. Stat. § 9-417(a)');
    expect(committee.seats_rule.quote).toContain(
      'numbering at least twenty-five per cent of the number of town committee members to be elected',
    );
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count,
        o.term_years,
        o.term_start,
        o.schedule,
        o.track_set,
        o.partisan?.citation ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        null,
        null,
        null,
        null,
        'ct_party_town_committee',
        'ct_party_town_committee',
        'Conn. Gen. Stat. § 9-392',
        true,
      ],
    ]);
    // The statute pass appended the § 9-54 elector row after the wave's § 9-406 row.
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['party_member', 'Conn. Gen. Stat. § 9-406'],
        ['registered_voter', 'Conn. Gen. Stat. § 9-54'],
      ],
    ]);
    // The state central committee, the town chairman and the convention delegates are chosen under
    // the parties' rules, never on a ballot: no party-committee entry.
    expect(committee.offices.some((o) => o.office_type === 'party-committee')).toBe(false);
    // The town committee dates are on the statewide fragment's calendar page.
    expect(fragmentText).not.toMatch(/^calendar_pages:/m);
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per planning region and party, each with one town committee office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      ...REGIONS.flatMap(([geoid, region]) =>
        PARTIES.map(([key, label]) => [`party:CT:${geoid}:${key}`, `${region} ${label} Party`]),
      ),
      ...PARTIES.map(([key, label]) => [`party:CT:state:${key}`, `Connecticut ${label} Party`]),
    ]);
    for (const [geoid, region] of REGIONS) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:CT:${geoid}:${key}`;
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
        ).toEqual([
          [
            `${region} ${label} Party Town Committee Member`,
            'party-precinct-committee',
            1,
            null,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            true,
          ],
        ]);
      }
    }
    // The family's planning-region party offices only, one per planning-region party jurisdiction.
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party' && !r.jurisdiction_key.includes(':state:'))
      .map((r) => [r.party, r.template_key]);
    expect(refs).toEqual([
      ['democratic', KEY],
      ['republican', KEY],
      ['democratic', KEY],
      ['republican', KEY],
    ]);
  });

  it('party seats where no county government exists', () => {
    // The saved units hold no county jurisdiction (Conn. Gen. Stat. § 6-2a abolished county
    // government); stage 1's planning region districts still carry one party jurisdiction per party,
    // whose district stands in through the region.
    expect(run.expand.jurisdictions.some((j) => j.kind === 'county')).toBe(false);
    for (const [key] of PARTIES) {
      const jurisdiction = `party:CT:09170:${key}`;
      const district = run.expand.districts.find(
        (d) => d.source_key === `county_approx:${jurisdiction}`,
      );
      expect([district?.jurisdiction_key, district?.level, district?.geometry_quality]).toEqual([
        jurisdiction,
        'special',
        'county_approx',
      ]);
      const fallback = run.expand.districtFallbacks.find(
        (f) => f.district_key === `county_approx:${jurisdiction}`,
      );
      expect(fallback?.via_district_key).toBe('tiger:county:09170');
      expect(officesOf(run, jurisdiction).map((o) => o.title)).toEqual([
        `South Central Connecticut Planning Region ${key === 'democratic' ? 'Democratic' : 'Republican'} Party Town Committee Member`,
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-15 reaches the town committee primary of 3 March 2026 and that of
    // 7 March 2028 (§ 9-425: 1 March 2028 is a Wednesday, so the first Tuesday is 7 March), each in
    // the primary of the office's own party.
    for (const [geoid] of REGIONS) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:CT:${geoid}:${party}`);
        expect(
          electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
          `${geoid} ${party}`,
        ).toEqual([
          ['2026-03-03', 'primary', party],
          ['2028-03-07', 'primary', party],
        ]);
      }
    }
  });

  it('primary petitions go to the registrars', () => {
    // Thirty-four days before the primary at 4:00 p.m. (§ 9-405(a)(1)): Wednesday 28 January 2026
    // (the 2026 calendar's date) and Wednesday 2 February 2028 (2028 is a leap year). No other track.
    for (const [geoid] of REGIONS) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:CT:${geoid}:${party}`);
        const rows = electionsOf(run, office?.slug ?? '').flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            e.election_date,
            t.track,
            t.opens_on,
            t.petition_due,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
        expect(rows, `${geoid} ${party}`).toEqual([
          [
            '2026-03-03',
            'party_primary',
            null,
            '2026-01-28',
            '2026-01-28',
            '16:00',
            'The registrars of voters of the town',
          ],
          [
            '2028-03-07',
            'party_primary',
            null,
            '2028-02-02',
            '2028-02-02',
            '16:00',
            'The registrars of voters of the town',
          ],
        ]);
      }
    }
  });
});

describe('Connecticut statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, the Capitol and South Central Connecticut Planning Regions. Every
  // expected value is written by hand from Conn. Gen. Stat. §§ 9-54, 9-392, 9-406 and 9-425 on the
  // General Assembly's site and the state's common rows in data/templates/ct/statewide.yaml.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  const ENROLLED =
    'A candidacy for nomination by a political party to a municipal office or a candidacy for election as a member of a town committee may be filed by or on behalf of any person whose name appears upon the last-completed enrollment list of such party within the senatorial district within which a person is to be nominated in the case of the municipal office of state senator, or the assembly district within which a person is to be nominated in the case of the municipal office of state representative, or the municipality or political subdivision within which a person is to be nominated in the case of a town committee member or for any other municipal office.';
  const ELECTORS =
    'The registrars of voters shall compile separate lists of all qualified electors making application for enrollment according to the declared political preference of such electors.';
  const CONSTITUTION = 'https://www.cga.ct.gov/asp/Content/constitutions/Constitution_State_CT.pdf';
  const AGE =
    'Every elector who has attained the age of eighteen years shall be eligible to any office in the state, but no person who has not attained the age of eighteen shall be eligible therefor, except in cases provided for in this constitution.';

  /** The entry's rows in the fragment's order: [kind, value, source_url, quote, citation]. */
  const ROWS = [
    [
      'party_member',
      'on the last-completed enrollment list of the party in the town or the political subdivision the member is elected from',
      CHAPTER_153,
      ENROLLED,
      'Conn. Gen. Stat. § 9-406',
    ],
    [
      'registered_voter',
      'a qualified elector of the town or political subdivision: the party enrollment list a candidacy requires (§ 9-406) lists qualified electors only',
      CHAPTER_143,
      ELECTORS,
      'Conn. Gen. Stat. § 9-54',
    ],
  ] as const;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'CT',
      officeTypeIds,
      powerIds,
      rules: ctRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ctRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([KEY]);

    // O-D, written explicitly null: § 9-392 starts the terms on the first Monday after the
    // first-Tuesday-in-March primary (§ 9-425) unless the party rules provide otherwise, the first
    // Monday of March when 1 March is a Tuesday (2022) and the second Monday otherwise (2026), so no
    // month-and-day rule states it.
    const [written] = committee.offices;
    expect(written !== undefined && 'term_start' in written).toBe(true);
    expect(written?.term_start).toBeNull();
    expect(merged.party_committee.offices[0]?.term_start).toBeNull();
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();

    // The code's qualifications as the fragment writes them; no incompatible office.
    const [entry] = merged.party_committee.offices;
    expect(
      entry?.eligibility.map((e) => [e.kind, e.value, e.source_url, e.quote, e.citation]),
    ).toEqual(ROWS);
    expect(entry?.job_restrictions).toEqual([]);

    // The state's common rows: the constitution's age and elector rows. The entry's registered-voter
    // row takes the place of the common one, so a saved region's party offices carry the common age
    // row, the entry's elector row and the entry's party row, in kind order; the harness grounds
    // nothing, so every row is low.
    expect(merged.eligibility_common.map((e) => [e.kind, e.source_url, e.quote])).toEqual([
      ['min_age', CONSTITUTION, AGE],
      ['registered_voter', CONSTITUTION, AGE],
    ]);
    const expected = [
      { kind: 'min_age', value: '18', quote: AGE, source_url: CONSTITUTION, confidence: 'low' },
      {
        kind: 'registered_voter',
        value: ROWS[1][1],
        quote: ELECTORS,
        source_url: CHAPTER_143,
        confidence: 'low',
      },
      {
        kind: 'party_member',
        value: ROWS[0][1],
        quote: ENROLLED,
        source_url: CHAPTER_153,
        confidence: 'low',
      },
    ];
    for (const [geoid, region] of REGIONS) {
      for (const [party, label] of PARTIES) {
        const jurisdiction = `party:CT:${geoid}:${party}`;
        const offices = officesOf(mergedRun, jurisdiction);
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years, o.party_selection]),
          jurisdiction,
        ).toEqual([
          [
            `${region} ${label} Party Town Committee Member`,
            'party-precinct-committee',
            null,
            'primary_ballot',
          ],
        ]);
        expect(offices[0]?.eligibility, jurisdiction).toEqual(expected);
        // The registered module gives the merged template the part's town committee primaries.
        expect(
          electionsOf(mergedRun, offices[0]?.slug ?? '').map((e) => [e.election_date, e.kind]),
          jurisdiction,
        ).toEqual([
          ['2026-03-03', 'primary'],
          ['2028-03-07', 'primary'],
        ]);
      }
    }
  });
});
