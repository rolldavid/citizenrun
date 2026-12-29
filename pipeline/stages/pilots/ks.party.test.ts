// Kansas's party family (each primary party's precinct committeemen and committeewomen) checked as
// its own fragment, before the state's folder has state.yaml, and expanded over two saved counties:
// Douglas (20045) and Saline (20169), the counties whose 2024 and 2026 candidate information the
// part's fixtures reproduce. The part is composed with Kansas's own holidays (K.S.A. 35-107). Every
// expected value below is written by hand from data/templates/ks/party.yaml, K.S.A. 25-203,
// 25-205(a), 25-206, 25-208 and 25-3801, and the family's part; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ksRules } from '@citizenrun/rules/states/ks';
import { ksHolidays } from '@citizenrun/rules/states/ks/holidays';
import { ksPartyPart } from '@citizenrun/rules/states/ks/party';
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

const TODAY = '2026-05-01';
const NOW = new Date('2026-05-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'party');

/** The two counties of the capture, in key order. */
const COUNTIES = [
  ['20045', 'Douglas County'],
  ['20169', 'Saline County'],
] as const;
/** The parties that nominate by primary (K.S.A. 25-202(b), 25-3809), in key order. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const KEY = 'precinct-committee-member';
const SECTION_3801 = 'https://www.ksrevisor.gov/statutes/chapters/ch25/025_038_0001.html';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Kansas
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
  const own = (id: string) => id.startsWith('ks_party_');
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
    state: 'KS',
    holidays: ksHolidays,
    parts: [ksPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ks-party-'));
  const templatePath = join(scratch, 'ks.yaml');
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

describe('Kansas party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'KS' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'KS',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...ksPartyPart.schedules, ...ksPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ks_party_')).toBe(true);
    }
  });

  it('the committees follow the code', () => {
    // K.S.A. 25-3801(a): one man and one woman of each party in each precinct, at each primary.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('K.S.A. 25-3801(a)');
    expect(committee.selection.source_url).toBe(SECTION_3801);
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('K.S.A. 25-3801(a)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count?.value ?? null,
        o.term_years,
        o.term_start,
        o.schedule,
        o.track_set,
        o.partisan?.value,
        o.placeholder ?? false,
        o.per_precinct ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        null,
        2,
        null,
        null,
        'ks_party_precinct',
        'ks_party_precinct',
        true,
        false,
        true,
      ],
      [
        'county-chair',
        'party-committee',
        null,
        1,
        null,
        null,
        'ks_party_county_chair',
        'ks_party_no_filing',
        true,
        false,
        false,
      ],
    ]);
    expect(
      committee.offices.flatMap((o) => o.eligibility.map((e) => [e.kind, e.citation])),
    ).toEqual([
      ['residency', 'K.S.A. 25-3801(a)'],
      ['registered_voter', 'K.S.A. 25-3801(a)'],
      ['party_member', 'K.S.A. 25-3801(a)'],
      // Added by the statute pass (D-942): a man as committeeman, a woman as committeewoman.
      ['other', 'K.S.A. 25-3801(a)'],
    ]);
  });

  it('precinct committees per county and party', () => {
    // One party jurisdiction per county and primary party, each with its one placeholder office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:KS:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:KS:${geoid}:${key}`;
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
            `${county} ${label} Party County Chair`,
            'party-committee',
            1,
            null,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            false,
          ],
          [
            `${county} ${label} Party Precinct Committeeman or Committeewoman`,
            'party-precinct-committee',
            2,
            null,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            false,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:KS:20169:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
  });

  it('elections follow the schedules', () => {
    // The window of 2026-05-01 holds the primaries of 4 August 2026 and 1 August 2028, the first
    // Tuesdays of August (25-203), one for each committee with the committee's party.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const view = officesOf(run, `party:KS:${geoid}:${party}`)
          .filter((o) => o.office_type_id === 'party-precinct-committee')
          .map((o) => electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party]));
        expect(view, `${geoid} ${party}`).toEqual([
          [
            ['2026-08-04', 'primary', party],
            ['2028-08-01', 'primary', party],
          ],
        ]);
      }
    }
  });

  it('each candidate files a declaration by noon on June 1, moved off a weekend', () => {
    const tracks = (jurisdiction: string, date: string) => {
      const office = officesOf(run, jurisdiction).find(
        (o) => o.office_type_id === 'party-precinct-committee',
      );
      return electionsOf(run, office?.slug ?? '')
        .filter((e) => e.election_date === date)
        .flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            t.track,
            t.opens_on,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
    };
    // 2026: Monday, June 1 (Saline County's 2026 information); 2028: Thursday, June 1. No fee and no
    // write-in filing for a party seat (25-206, 25-213(d)).
    expect(tracks('party:KS:20169:republican', '2026-08-04')).toEqual([
      ['party_primary', null, '2026-06-01', '12:00', 'the office of the county election officer'],
    ]);
    expect(tracks('party:KS:20045:democratic', '2028-08-01')).toEqual([
      ['party_primary', null, '2028-06-01', '12:00', 'the office of the county election officer'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder (every family's fragment) with the
// registered module, over the wave's saved units, Douglas and Saline. Every expected value is
// written by hand from K.S.A. 25-3801(a), 25-202(c) and 25-303(b) on the Revisor of Statutes' site.
describe('Kansas statute pass, party', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ks');
  const ELECT =
    'At each primary election, the members of the party residing in each precinct in each county of the state shall elect a man from such members as precinct committeeman and a woman from such members as precinct committeewoman.';
  const ELIGIBLE =
    'No person shall be eligible to file a declaration of intention to be a candidate for, to be a candidate for or hold the office of precinct committeeman or precinct committeewoman of a party in any precinct unless the person actually resides in such precinct, is a qualified elector and is a member of such party on the party affiliation list maintained in the office of the county election officer.';

  /** The entry's rows in kind order: [kind, value, source_url, quote, citation]. */
  const ROWS = [
    ['residency', 'actually resides in the precinct', SECTION_3801, ELIGIBLE, 'K.S.A. 25-3801(a)'],
    ['registered_voter', 'a qualified elector', SECTION_3801, ELIGIBLE, 'K.S.A. 25-3801(a)'],
    [
      'party_member',
      'a member of the party on the party affiliation list of the county election officer',
      SECTION_3801,
      ELIGIBLE,
      'K.S.A. 25-3801(a)',
    ],
    [
      'other',
      'the precinct committeeman a man and the precinct committeewoman a woman, each from the party members residing in the precinct',
      SECTION_3801,
      ELECT,
      'K.S.A. 25-3801(a)',
    ],
  ] as const;

  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'KS',
      officeTypeIds,
      powerIds,
      rules: ksRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ksRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(merged.party_committee).toEqual(fragment.template.party_committee);

    // Term start: members take up their duties "on the day after the primary election"
    // (25-3801(a)), a day no month-and-day or nth-weekday rule gives in every year, so none.
    expect(merged.party_committee.offices.map((o) => [o.key, o.term_start])).toEqual([
      [KEY, null],
      ['county-chair', null],
    ]);
    expect(mergedRun.template.template.party_committee.offices.map((o) => o.term_start)).toEqual([
      null,
      null,
    ]);

    // Eligibility: the three conditions of 25-3801(a)'s second sentence and the pass's row from
    // its first sentence (precinct seats); county chair has no statutory eligibility row.
    expect(
      merged.party_committee.offices.map((o) =>
        o.eligibility.map((row) => [row.kind, row.value, row.source_url, row.quote, row.citation]),
      ),
    ).toEqual([ROWS, []]);
    expect(merged.party_committee.offices.map((o) => o.job_restrictions)).toEqual([[], []]);

    // The state's common rows name national, state, county or township offices and independent
    // candidates (25-202(c), 25-303(b)); the entry sets both of their kinds, so neither reaches a
    // party office.
    expect(merged.eligibility_common.map((row) => [row.kind, row.citation])).toEqual([
      ['other', 'K.S.A. 25-202(c)'],
      ['registered_voter', 'K.S.A. 25-303(b)'],
    ]);
    const commonQuotes = new Set(merged.eligibility_common.map((row) => row.quote));

    // Each saved county's party offices carry the entry's rows in kind order. The harness grounds
    // nothing, so each row is low.
    const expected = ROWS.map(([kind, value, sourceUrl, quote]) => ({
      kind,
      value,
      quote,
      source_url: sourceUrl,
      confidence: 'low',
    }));
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const jurisdiction = `party:KS:${geoid}:${party}`;
        const offices = officesOf(mergedRun, jurisdiction).filter(
          (o) => o.office_type_id === 'party-precinct-committee',
        );
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years, o.placeholder]),
          jurisdiction,
        ).toEqual([
          [
            `${county} ${label} Party Precinct Committeeman or Committeewoman`,
            'party-precinct-committee',
            null,
            false,
          ],
        ]);
        for (const office of offices) {
          expect(office.eligibility, jurisdiction).toEqual(expected);
          expect(
            (office.eligibility ?? []).filter(
              (row) => row.quote !== null && commonQuotes.has(row.quote),
            ),
            jurisdiction,
          ).toEqual([]);
        }
      }
    }
  });
});
