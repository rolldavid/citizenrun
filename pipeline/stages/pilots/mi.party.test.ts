// Michigan's party family (each party's precinct delegates) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/mi/party.yaml, the Michigan Election Law (MCL 168.534, 168.623a, 168.624,
// 168.624a, 168.737a) and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miPartyPart } from '@citizenrun/rules/states/mi/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'party.yaml');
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
