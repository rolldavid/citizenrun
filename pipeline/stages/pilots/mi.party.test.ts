// Michigan's party family (each party's precinct delegates) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/mi/party.yaml, the Michigan Election Law (MCL 168.534, 168.623a, 168.624,
// 168.624a, 168.737a) and the family's part. The statute pass block reads the merged folder with the
// registered module.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import { miPartyPart } from '@citizenrun/rules/states/mi/party';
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

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mi');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'party');

/** Menominee County (Central time) and Wayne County (Eastern time), the two counties of the capture. */
const COUNTIES = [
  ['26109', 'Menominee County'],
  ['26163', 'Wayne County'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const KEY = 'precinct-delegate';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Michigan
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
  const own = (id: string) => id.startsWith('mi_party_');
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
    state: 'MI',
    holidays: (year) => ({ state: 'MI', year, holidays: federalHolidays(year) }),
    parts: [miPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'mi-party-'));
  const templatePath = join(scratch, 'mi.yaml');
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

describe('Michigan party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MI' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...miPartyPart.schedules, ...miPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('mi_party_')).toBe(true);
    }
  });

  it('precinct delegates follow the code', () => {
    // Each party's precinct delegates are elected on its August primary ballot (MCL 168.623a(5)),
    // one or more per precinct as the county committee certifies (MCL 168.623a(1), (3)); no section
    // read states their term in years.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('MCL 168.623a(5)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.value.startsWith('one or more seats per precinct')).toBe(true);
    expect(committee.seats_rule.quote).toContain('each precinct shall have at least 1 delegate');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        null,
        null,
        'mi_party_precinct_delegate',
        'mi_party_precinct_delegate',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['min_age', 'MCL 168.612'],
        ['residency', 'MCL 168.624(2)'],
        ['registered_voter', 'MCL 168.624(2)'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Precinct delegates per county and party: one party jurisdiction per county and party, each
    // with the one entry's office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:MI:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:MI:${geoid}:${key}`;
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
            `${county} ${label} Party Precinct Delegate`,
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
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:MI:26109:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.party, r.template_key]);
    expect(refs).toEqual([
      ['democratic', KEY],
      ['republican', KEY],
      ['democratic', KEY],
      ['republican', KEY],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-14 reaches back into 2025 and forward into 2029: the primaries of
    // 4 August 2026 and 8 August 2028 (MCL 168.534: 7 August 2028 is the first Monday), each on
    // the party's own ballot. Odd years elect no delegates.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:MI:${geoid}:${party}`);
        expect(
          electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
          `${geoid} ${party}`,
        ).toEqual([
          ['2026-08-04', 'primary', party],
          ['2028-08-08', 'primary', party],
        ]);
      }
    }
  });

  it('precinct delegates file an affidavit of identity by 4 p.m. on the thirteenth Tuesday', () => {
    const tracks = (jurisdiction: string) => {
      const [office] = officesOf(run, jurisdiction);
      return electionsOf(run, office?.slug ?? '').flatMap((e) =>
        tracksOf(run, e.source_key).map((t) => [
          e.election_date,
          t.track,
          t.closes_on,
          t.closes_time,
          t.fee_cents,
          t.signatures,
          t.where_to_file,
        ]),
      );
    };
    // 2026: the affidavit by 5 May with no fee and no petition, the write-in declaration by 31 July
    // (the 2026 calendar); 2028 worked by hand: 91 days before 8 August is 9 May and the Friday
    // before is 4 August. Menominee County on Central time gets the same local dates as Wayne
    // County on Eastern time.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        expect(tracks(`party:MI:${geoid}:${party}`), `${geoid} ${party}`).toEqual([
          [
            '2026-08-04',
            'party_primary',
            '2026-05-05',
            '16:00',
            0,
            0,
            'the county clerk of the county in which the candidate resides',
          ],
          [
            '2026-08-04',
            'write_in',
            '2026-07-31',
            '16:00',
            null,
            0,
            'the county clerk of the county in which the precinct is located',
          ],
          [
            '2028-08-08',
            'party_primary',
            '2028-05-09',
            '16:00',
            0,
            0,
            'the county clerk of the county in which the candidate resides',
          ],
          [
            '2028-08-08',
            'write_in',
            '2028-08-04',
            '16:00',
            null,
            0,
            'the county clerk of the county in which the precinct is located',
          ],
        ]);
      }
    }
  });
});

describe('Michigan statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Menominee and Wayne counties.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  const MCL = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-';
  /** MCL 168.612: the precinct delegate's age. */
  const AGE_QUOTE =
    'Any person of the age of 18 years or older shall be eligible to be a candidate for election as a precinct delegate or be selected as a delegate to the state or national convention of any political party.';
  /** MCL 168.624(2): the candidate's residence and registration. */
  const ELECTOR_QUOTE =
    'A candidate for delegate to the county or district conventions of a political party shall be a qualified and registered elector residing within, as well as having his or her actual bona fide residence within, the election precinct for which he or she desires to become a candidate on the filing deadline.';
  const ENTRY_ROWS = [
    ['min_age', '18', `${MCL}612`, AGE_QUOTE],
    [
      'residency',
      'actual bona fide residence within the precinct on the filing deadline',
      `${MCL}624`,
      ELECTOR_QUOTE,
    ],
    [
      'registered_voter',
      'qualified and registered elector of the precinct',
      `${MCL}624`,
      ELECTOR_QUOTE,
    ],
  ];

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'MI',
      officeTypeIds,
      powerIds,
      rules: miRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: miRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([KEY]);

    // Written explicitly: no section of the Election Law fixes the day a precinct delegate's term
    // begins (the delegates are seated at the county convention, MCL 168.624(2), on a day the party
    // sets, MCL 168.592 and 168.622), and none states a term in years.
    const [written] = committee.offices;
    expect(written !== undefined && 'term_start' in written).toBe(true);
    expect(written?.term_start).toBeNull();
    const [entry] = merged.party_committee.offices;
    expect(entry?.term_start).toBeNull();
    expect(entry?.term_years).toBeNull();
    expect(mergedRun.template.template.party_committee.offices.map((o) => o.term_start)).toEqual([
      null,
    ]);

    // The Election Law's qualifications, as the fragment writes them; the Law states no
    // incompatible office (MCL 168.624(1) lets a public officer run), so no job restriction.
    expect(entry?.eligibility.map((e) => [e.kind, e.value, e.source_url, e.quote])).toEqual(
      ENTRY_ROWS,
    );
    expect(entry?.job_restrictions).toEqual([]);

    // The state's one common row (the statewide family's art. XI, sec. 8 ineligibility) is of a
    // kind the entry does not set, so each office carries it after the entry's rows (PIPE-expand
    // step 2); the harness grounds nothing, so every row is low.
    expect(merged.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['other', 'Mich. Const. 1963, art. XI, § 8'],
    ]);
    const [common] = merged.eligibility_common;
    const expected = [
      ...ENTRY_ROWS,
      [common?.kind, common?.value, common?.source_url, common?.quote],
    ].map(([kind, value, sourceUrl, quote]) => ({
      kind,
      value,
      quote,
      source_url: sourceUrl,
      confidence: 'low',
    }));

    // A saved county's party offices: the rows reach each office, and the elections are the
    // registered module's even-year August primaries.
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const jurisdiction = `party:MI:${geoid}:${party}`;
        const offices = officesOf(mergedRun, jurisdiction);
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years, o.party_selection]),
          jurisdiction,
        ).toEqual([
          [
            `${county} ${label} Party Precinct Delegate`,
            'party-precinct-committee',
            null,
            'primary_ballot',
          ],
        ]);
        const [office] = offices;
        expect(office?.eligibility, jurisdiction).toEqual(expected);
        expect(
          electionsOf(mergedRun, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
          jurisdiction,
        ).toEqual([
          ['2026-08-04', 'primary', party],
          ['2028-08-08', 'primary', party],
        ]);
      }
    }
  });
});
