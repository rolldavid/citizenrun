// South Carolina's party family (the county chairmen and state committee members) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/sc/party.yaml, S.C. Code §§ 7-1-20, 7-9-80 and 7-9-90 and the family's rules
// part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import { scPartyPart } from '@citizenrun/rules/states/sc/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'party');

/** The certified parties of the State Election Commission's list, as the fragment keys them. */
const PARTIES = [
  ['alliance', 'Alliance'],
  ['constitution', 'Constitution'],
  ['democratic', 'Democratic'],
  ['forward', 'Forward'],
  ['green', 'Green'],
  ['libertarian', 'Libertarian'],
  ['republican', 'Republican'],
  ['united_citizens', 'United Citizens'],
  ['workers', 'Workers'],
] as const;
/** Allendale County and Greenville County, the two counties of the saved capture, in key order. */
const COUNTIES = [
  ['45005', 'Allendale County'],
  ['45045', 'Greenville County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no South
 * Carolina part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
 */
function stubPart(template: StateTemplate): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.statewide,
    ...template.government_types.flatMap((g) => g.offices),
    ...template.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('sc_party_');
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
    state: 'SC',
    holidays: (year) => ({ state: 'SC', year, holidays: federalHolidays(year) }),
    parts: [scPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'sc-party-'));
  const templatePath = join(scratch, 'sc.yaml');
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

describe('South Carolina party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'SC' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'SC',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...scPartyPart.schedules, ...scPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('sc_party_')).toBe(true);
    }
  });

  it('party committees per county and party', () => {
    // § 7-9-80: each county convention elects the county chairman, the county vice-chairman and a
    // member of the state committee from the county; § 7-9-90: the state committee members serve
    // two years.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('S.C. Code § 7-9-80');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('S.C. Code § 7-9-80');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.seats.count?.citation ?? null,
        o.term_years?.value ?? null,
        o.term_years?.citation ?? null,
        o.partisan?.citation ?? null,
        o.placeholder ?? false,
        o.schedule,
        o.track_set,
      ]),
    ).toEqual([
      [
        'county-chairman',
        'party-committee',
        1,
        'S.C. Code § 7-9-80',
        null,
        null,
        'S.C. Code § 7-1-20(11)',
        false,
        'sc_party_county_convention',
        'sc_party_no_filing',
      ],
      [
        'state-committee-member',
        'party-committee',
        1,
        'S.C. Code § 7-9-90',
        2,
        'S.C. Code § 7-9-90',
        'S.C. Code § 7-1-20(8)',
        false,
        'sc_party_county_convention',
        'sc_party_no_filing',
      ],
    ]);
    for (const cited of [
      committee.selection,
      committee.seats_rule,
      ...committee.offices.flatMap((o) => [o.seats.count, o.term_years, o.partisan]),
    ]) {
      if (cited !== null) {
        expect(new URL(cited.source_url).hostname).toBe('www.scstatehouse.gov');
      }
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order.
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:SC:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    expect(parties).toHaveLength(18);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
        o.placeholder,
      ]);
      // The chairman and the state committee member, one seat each, on the county stand-in district.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Chairman`,
          'party-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
          false,
        ],
        [
          `${name ?? ''} State Committee Member`,
          'party-committee',
          1,
          2,
          'party_meeting',
          `county_approx:${key ?? ''}`,
          false,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:SC:45045:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    expect(district?.name).toBe('Greenville County Republican Party');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual([
      'county-chairman',
      'state-committee-member',
    ]);
    expect(partyOffices).toHaveLength(36);
  });

  it('party-meeting committees get no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:SC:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('S.C. Code § 7-9-80');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

// The statute pass (D-942): S.C. Code Title 7, Chapter 9 (§§ 7-9-10 to 7-9-110) fixes no day on
// which a county chairman's or a state committee member's term begins (§ 7-9-90 counts the state
// committee member's two years "from the time of their election", at a county convention whose
// date the party's committees set under §§ 7-9-70 and 7-9-100), and states no qualification for
// either office (§ 7-9-20 qualifies party members and primary voters only). The pass wrote no
// term_start and no eligibility row, so the merged template carries the fragment's empty values
// and each saved county's party offices carry only the state's common rows.
describe('South Carolina statute pass, party', () => {
  /** The state's common rows (S.C. Const. art. II, § 4 and art. VI, § 1). */
  const COMMON = [
    ['min_age', '18', 'https://www.scstatehouse.gov/scconstitution/A02.pdf'],
    [
      'registered_voter',
      'qualified elector (a registered voter)',
      'https://www.scstatehouse.gov/scconstitution/A06.pdf',
    ],
    [
      'other',
      'citizen of the United States and of South Carolina',
      'https://www.scstatehouse.gov/scconstitution/A02.pdf',
    ],
  ] as const;
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const folder = join(repoRoot(), 'data', 'templates', 'sc');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(folder), {
      state: 'SC',
      officeTypeIds,
      powerIds,
      rules: scRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: folder,
      rules: scRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template's party block is the fragment's, with the schema's defaults.
    expect(merged.party_committee).toEqual(PartyCommitteeSchema.parse(committee));
    expect(
      merged.party_committee.offices.map((o) => [
        o.key,
        o.term_start,
        o.term_years?.value ?? null,
        o.eligibility,
        o.job_restrictions,
      ]),
    ).toEqual([
      ['county-chairman', null, null, [], []],
      ['state-committee-member', null, 2, [], []],
    ]);
    expect(
      mergedRun.template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual([
      ['county-chairman', null],
      ['state-committee-member', null],
    ]);
    expect(merged.eligibility_common.map((row) => [row.kind, row.value, row.source_url])).toEqual(
      COMMON,
    );

    // Each saved county's party offices: the chairman and the state committee member, with no row
    // of the fragment's own and the common rows only (the harness grounds nothing: low).
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const key = `party:SC:${geoid}:${party}`;
        const offices = officesOf(mergedRun, key);
        expect(
          offices.map((o) => [o.office_type_id, o.term_years]),
          key,
        ).toEqual([
          ['party-committee', null],
          ['party-committee', 2],
        ]);
        for (const office of offices) {
          expect(
            (office.eligibility ?? []).map((row) => [
              row.kind,
              row.value,
              row.source_url,
              row.confidence,
            ]),
            office.title,
          ).toEqual(COMMON.map(([kind, value, url]) => [kind, value, url, 'low']));
          expect(office.party_selection).toBe('party_meeting');
          expect(electionsOf(mergedRun, office.slug)).toEqual([]);
        }
      }
    }
  });
});
